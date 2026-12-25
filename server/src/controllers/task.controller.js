import prisma from "../config/db.js";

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

/* =========================
   GET TASKS (USER)
========================= */
const requireUserId = (req, res) => {
  if (!Number.isInteger(req.user?.id) || req.user.id <= 0) {
    res.status(401).json({ message: "Token inválido" });
    return null;
  }
  return req.user.id;
};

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

    return res.json({ tasks });
  } catch (error) {
    console.error("Error al obtener tareas:", error);
    return res.status(500).json({
      message: "Error interno del servidor",
    });
  }
};

/* =========================
   CREATE TASK
========================= */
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

    const task = await prisma.task.create({
      data: {
        title,
        userId,
      },
    });

    return res.status(201).json({ task });
  } catch (error) {
    console.error("Error al crear tarea:", error);
    return res.status(500).json({
      message: "Error interno del servidor",
    });
  }
};

/* =========================
   UPDATE TASK
========================= */
export const updateTask = async (req, res) => {
  try {
    const userId = requireUserId(req, res);
    if (userId === null) {
      return;
    }

    const taskId = parseTaskId(req.params.id);
    const { completed, title } = req.body;
    const hasTitle = title !== undefined;
    const hasCompleted = completed !== undefined;

    if (taskId === null) {
      return res.status(400).json({ message: "ID inválido" });
    }

    if (!hasTitle && !hasCompleted) {
      return res.status(400).json({ message: "Nada para actualizar" });
    }

    const normalizedTitle = hasTitle ? parseTitle(title) : null;

    if (hasTitle && !normalizedTitle) {
      return res.status(400).json({ message: "Título inválido" });
    }

    if (hasCompleted && typeof completed !== "boolean") {
      return res.status(400).json({ message: "Completed inválido" });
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

    const updatedTask = await prisma.task.update({
      where: { id: task.id },
      data: {
        ...(hasTitle && { title: normalizedTitle }),
        ...(hasCompleted && { completed }),
      },
    });

    return res.json({ task: updatedTask });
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

/* =========================
   DELETE TASK
========================= */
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
