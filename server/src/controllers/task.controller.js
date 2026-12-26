import prisma from "../config/db.js";
import {
  claimIdempotency,
  completeIdempotency,
  hashRequest,
  readIdempotencyKey,
  releaseIdempotency,
  requestPath,
} from "../tasks/idempotency.js";
import { serializeTask } from "../tasks/serialize.js";
import {
  allowedTargets,
  canTransition,
  resolveTargetStatus,
  timestampsForTransition,
  toApiStatus,
  toDbStatus,
} from "../tasks/state-machine.js";

const parseTaskId = (rawId) => {
  if (typeof rawId !== "string" || !/^[1-9]\d*$/.test(rawId)) {
    return null;
  }

  const taskId = Number(rawId);
  return Number.isSafeInteger(taskId) ? taskId : null;
};

const parseTitle = (title) => {
  if (typeof title !== "string") {
    return null;
  }

  const trimmed = title.trim();
  return trimmed === "" ? null : trimmed;
};

const parseDueAt = (value) => {
  if (value === undefined) {
    return { dueAt: undefined };
  }
  if (value === null) {
    return { dueAt: null };
  }
  if (typeof value !== "string") {
    return { error: true };
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return { error: true };
  }
  return { dueAt: parsed };
};

const requireUserId = (req, res) => {
  if (!Number.isInteger(req.user?.id) || req.user.id <= 0) {
    res.status(401).json({ message: "Token inválido" });
    return null;
  }
  return req.user.id;
};

const sendStructuredError = (res, status, message, error) =>
  res.status(status).json({ message, error });

async function withIdempotency(req, res, userId, payload, execute) {
  const keyResult = readIdempotencyKey(req);
  if (keyResult.error) {
    sendStructuredError(res, 400, "Idempotency-Key inválida", {
      code: "INVALID_IDEMPOTENCY_KEY",
    });
    return;
  }

  if (!keyResult.key) {
    const result = await execute();
    return res.status(result.statusCode).json(result.body);
  }

  const method = req.method.toUpperCase();
  const path = requestPath(req);
  const requestHash = hashRequest({ method, path, payload });
  const claim = await claimIdempotency({
    userId,
    key: keyResult.key,
    requestHash,
    method,
    path,
  });

  switch (claim.kind) {
    case "replay":
      return res.status(claim.statusCode).json(claim.body);
    case "conflict":
      return sendStructuredError(
        res,
        409,
        "La clave de idempotencia ya se usó con otro payload",
        { code: "IDEMPOTENCY_CONFLICT" }
      );
    case "in_progress":
      return sendStructuredError(
        res,
        409,
        "La clave de idempotencia sigue en curso",
        { code: "IDEMPOTENCY_IN_PROGRESS" }
      );
    case "claimed":
      break;
    default: {
      const exhaustive = claim.kind;
      throw new Error(`Estado de idempotencia no soportado: ${exhaustive}`);
    }
  }

  try {
    const result = await execute();
    await completeIdempotency(claim.record.id, result.statusCode, result.body);
    return res.status(result.statusCode).json(result.body);
  } catch (error) {
    await releaseIdempotency(claim.record.id);
    throw error;
  }
}

export const getTasks = async (req, res) => {
  try {
    const userId = requireUserId(req, res);
    if (userId === null) {
      return;
    }

    const tasks = await prisma.task.findMany({
      where: {
        userId,
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    return res.json({ tasks: tasks.map(serializeTask) });
  } catch (error) {
    console.error("Error al obtener tareas:", error);
    return res.status(500).json({
      message: "Error interno del servidor",
    });
  }
};

export const createTask = async (req, res) => {
  try {
    const userId = requireUserId(req, res);
    if (userId === null) {
      return;
    }

    const title = parseTitle(req.body?.title);

    if (!title) {
      return res.status(400).json({
        message: "El título es requerido",
      });
    }

    const dueAtResult = parseDueAt(req.body?.dueAt);
    if (dueAtResult.error) {
      return sendStructuredError(res, 400, "dueAt inválido", { code: "INVALID_DUE_AT" });
    }

    const payload = {
      title,
      dueAt: dueAtResult.dueAt ? dueAtResult.dueAt.toISOString() : null,
    };

    await withIdempotency(req, res, userId, payload, async () => {
      const task = await prisma.$transaction(async (tx) => {
        const created = await tx.task.create({
          data: {
            title,
            userId,
            dueAt: dueAtResult.dueAt ?? null,
            status: "OPEN",
            completed: false,
          },
        });

        await tx.taskTransition.create({
          data: {
            taskId: created.id,
            userId,
            fromStatus: null,
            toStatus: "OPEN",
            action: "create",
          },
        });

        return created;
      });

      return {
        statusCode: 201,
        body: { task: serializeTask(task) },
      };
    });
  } catch (error) {
    console.error("Error al crear tarea:", error);
    return res.status(500).json({
      message: "Error interno del servidor",
    });
  }
};

export const updateTask = async (req, res) => {
  try {
    const userId = requireUserId(req, res);
    if (userId === null) {
      return;
    }

    const taskId = parseTaskId(req.params.id);
    const { completed, title, status, dueAt } = req.body ?? {};
    const hasTitle = title !== undefined;
    const hasCompleted = completed !== undefined;
    const hasStatus = status !== undefined;
    const hasDueAt = dueAt !== undefined;

    if (taskId === null) {
      return res.status(400).json({ message: "ID inválido" });
    }

    if (!hasTitle && !hasCompleted && !hasStatus && !hasDueAt) {
      return res.status(400).json({ message: "Nada para actualizar" });
    }

    const normalizedTitle = hasTitle ? parseTitle(title) : null;

    if (hasTitle && !normalizedTitle) {
      return res.status(400).json({ message: "Título inválido" });
    }

    if (hasCompleted && typeof completed !== "boolean") {
      return res.status(400).json({ message: "Completed inválido" });
    }

    const target = resolveTargetStatus({
      status: hasStatus ? status : undefined,
      completed: hasCompleted ? completed : undefined,
    });

    if (target.error === "INVALID_STATUS") {
      return sendStructuredError(res, 400, "Estado inválido", { code: "INVALID_STATUS" });
    }
    if (target.error === "STATUS_COMPLETED_MISMATCH") {
      return sendStructuredError(res, 400, "status y completed no coinciden", {
        code: "STATUS_COMPLETED_MISMATCH",
      });
    }
    if (target.error === "INVALID_COMPLETED") {
      return res.status(400).json({ message: "Completed inválido" });
    }

    const dueAtResult = parseDueAt(dueAt);
    if (dueAtResult.error) {
      return sendStructuredError(res, 400, "dueAt inválido", { code: "INVALID_DUE_AT" });
    }

    const payload = {
      ...(hasTitle ? { title: normalizedTitle } : {}),
      ...(hasCompleted ? { completed } : {}),
      ...(hasStatus ? { status } : {}),
      ...(hasDueAt ? { dueAt: dueAtResult.dueAt ? dueAtResult.dueAt.toISOString() : null } : {}),
    };

    await withIdempotency(req, res, userId, payload, async () => {
      const result = await prisma.$transaction(async (tx) => {
        const task = await tx.task.findFirst({
          where: {
            id: taskId,
            userId,
          },
        });

        if (!task) {
          return { statusCode: 404, body: { message: "Tarea no encontrada" } };
        }

        const currentStatus = toApiStatus(task.status) ?? (task.completed ? "done" : "open");
        const nextStatus = target.status;
        const data = {};

        if (hasTitle) {
          data.title = normalizedTitle;
        }
        if (hasDueAt) {
          data.dueAt = dueAtResult.dueAt;
        }

        if (nextStatus) {
          if (!canTransition(currentStatus, nextStatus)) {
            return {
              statusCode: 409,
              body: {
                message: "Transición de estado inválida",
                error: {
                  code: "INVALID_TRANSITION",
                  from: currentStatus,
                  to: nextStatus,
                  allowed: allowedTargets(currentStatus),
                },
              },
            };
          }

          const stamps = timestampsForTransition(currentStatus, nextStatus, new Date(), {
            startedAt: task.startedAt,
            completedAt: task.completedAt,
          });

          data.status = toDbStatus(nextStatus);
          data.completed = stamps.completed;
          data.startedAt = stamps.startedAt;
          data.completedAt = stamps.completedAt;
        }

        const updatedTask = await tx.task.update({
          where: { id: task.id },
          data,
        });

        if (nextStatus) {
          await tx.taskTransition.create({
            data: {
              taskId: task.id,
              userId,
              fromStatus: toDbStatus(currentStatus),
              toStatus: toDbStatus(nextStatus),
              action: "transition",
            },
          });
        }

        return {
          statusCode: 200,
          body: { task: serializeTask(updatedTask) },
        };
      });

      return result;
    });
  } catch (error) {
    if (error?.code === "P2025") {
      return res.status(404).json({ message: "Tarea no encontrada" });
    }
    console.error("Error al actualizar tarea:", error);
    return res.status(500).json({
      message: "Error interno del servidor",
    });
  }
};

export const deleteTask = async (req, res) => {
  try {
    const userId = requireUserId(req, res);
    if (userId === null) {
      return;
    }

    const taskId = parseTaskId(req.params.id);

    if (taskId === null) {
      return res.status(400).json({ message: "ID inválido" });
    }

    const task = await prisma.task.findFirst({
      where: {
        id: taskId,
        userId,
      },
    });

    if (!task) {
      return res.status(404).json({
        message: "Tarea no encontrada",
      });
    }

    await prisma.task.delete({
      where: { id: task.id },
    });

    return res.status(204).send();
  } catch (error) {
    if (error?.code === "P2025") {
      return res.status(404).json({ message: "Tarea no encontrada" });
    }
    console.error("Error al eliminar tarea:", error);
    return res.status(500).json({
      message: "Error interno del servidor",
    });
  }
};
