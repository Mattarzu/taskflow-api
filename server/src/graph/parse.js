import {
  DEFAULT_DURATION_HOURS,
  ISSUE_INVALID_DEADLINE,
  ISSUE_INVALID_DURATION,
  MAX_DEPENDENCIES_PER_TASK,
  MAX_DURATION_HOURS,
  MAX_ID_LENGTH,
  MAX_TASKS,
  MAX_TITLE_LENGTH,
} from "./constants.js";
import { GraphInputError } from "./errors.js";
import { parseIsoTimestamp } from "./time.js";

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeId(raw, context) {
  if (typeof raw === "number") {
    if (!Number.isInteger(raw) || !Number.isSafeInteger(raw)) {
      throw new GraphInputError("invalid_id", `Identificador inválido en ${context}`);
    }
    return String(raw);
  }
  if (typeof raw !== "string") {
    throw new GraphInputError("invalid_id", `Identificador inválido en ${context}`);
  }
  const id = raw.trim();
  if (id === "" || id.length > MAX_ID_LENGTH) {
    throw new GraphInputError("invalid_id", `Identificador inválido en ${context}`);
  }
  return id;
}

function readDependsOn(task, taskId) {
  const raw =
    task.dependsOn ?? task.dependencies ?? task.depends_on ?? task.depends ?? [];
  if (raw === null || raw === undefined) {
    return [];
  }
  if (!Array.isArray(raw)) {
    throw new GraphInputError(
      "invalid_dependencies",
      `Las dependencias de la tarea ${taskId} deben ser una lista`
    );
  }
  if (raw.length > MAX_DEPENDENCIES_PER_TASK) {
    throw new GraphInputError(
      "invalid_dependencies",
      `La tarea ${taskId} supera el máximo de dependencias`
    );
  }
  const seen = new Set();
  const deps = [];
  for (const item of raw) {
    const depId = normalizeId(item, `dependencias de ${taskId}`);
    if (!seen.has(depId)) {
      seen.add(depId);
      deps.push(depId);
    }
  }
  deps.sort();
  return deps;
}

function readDuration(task, taskId) {
  if (task.duration === undefined && task.durationHours === undefined) {
    return DEFAULT_DURATION_HOURS;
  }
  const raw = task.durationHours !== undefined ? task.durationHours : task.duration;
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0 || raw > MAX_DURATION_HOURS) {
    throw new GraphInputError(
      ISSUE_INVALID_DURATION,
      `Duración inválida en la tarea ${taskId}`
    );
  }
  return raw;
}

function readDeadline(task, taskId) {
  if (task.deadline === undefined || task.deadline === null || task.deadline === "") {
    return null;
  }
  try {
    return parseIsoTimestamp(
      task.deadline,
      ISSUE_INVALID_DEADLINE,
      `Deadline inválido en la tarea ${taskId}`
    );
  } catch (error) {
    if (error instanceof GraphInputError) {
      throw error;
    }
    throw new GraphInputError(
      ISSUE_INVALID_DEADLINE,
      `Deadline inválido en la tarea ${taskId}`
    );
  }
}

function readTitle(task) {
  if (task.title === undefined || task.title === null) {
    return "";
  }
  if (typeof task.title !== "string") {
    throw new GraphInputError("invalid_title", "El título de una tarea es inválido");
  }
  if (task.title.length > MAX_TITLE_LENGTH) {
    throw new GraphInputError("invalid_title", "El título de una tarea supera el máximo");
  }
  return task.title;
}

function readCompleted(task) {
  if (task.completed === undefined || task.completed === null) {
    return false;
  }
  if (typeof task.completed !== "boolean") {
    throw new GraphInputError("invalid_completed", "El campo completed debe ser booleano");
  }
  return task.completed;
}

function normalizeTask(raw, index) {
  if (!isPlainObject(raw)) {
    throw new GraphInputError("invalid_task", `La tarea en la posición ${index} es inválida`);
  }
  if (raw.id === undefined || raw.id === null) {
    throw new GraphInputError("invalid_id", `Falta el identificador en la posición ${index}`);
  }
  const id = normalizeId(raw.id, `la posición ${index}`);
  return {
    id,
    title: readTitle(raw),
    completed: readCompleted(raw),
    durationHours: readDuration(raw, id),
    dependsOn: readDependsOn(raw, id),
    deadlineMs: readDeadline(raw, id),
    deadlineHours:
      raw.deadlineHours === undefined || raw.deadlineHours === null
        ? null
        : readRelativeDeadline(raw.deadlineHours, id),
  };
}

function readRelativeDeadline(raw, taskId) {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0 || raw > MAX_DURATION_HOURS) {
    throw new GraphInputError(
      ISSUE_INVALID_DEADLINE,
      `Deadline relativo inválido en la tarea ${taskId}`
    );
  }
  return raw;
}

function extractTasks(parsed) {
  if (Array.isArray(parsed)) {
    return { tasks: parsed, asOf: null };
  }
  if (!isPlainObject(parsed)) {
    throw new GraphInputError("invalid_snapshot", "El snapshot JSON tiene un formato inválido");
  }
  if (Array.isArray(parsed.tasks)) {
    return { tasks: parsed.tasks, asOf: parsed.asOf ?? parsed.as_of ?? null };
  }
  if (parsed.id !== undefined) {
    return { tasks: [parsed], asOf: parsed.asOf ?? null };
  }
  throw new GraphInputError("invalid_snapshot", "El snapshot JSON no contiene tareas");
}

function parseJsonl(text) {
  const lines = text.split(/\r?\n/);
  const tasks = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (line === "") {
      continue;
    }
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      throw new GraphInputError("invalid_jsonl", `Línea JSONL inválida (${i + 1})`);
    }
    tasks.push(parsed);
  }
  if (tasks.length === 0) {
    throw new GraphInputError("empty_snapshot", "El snapshot no contiene tareas");
  }
  return { tasks, asOf: null };
}

export function parseSnapshotText(text) {
  if (typeof text !== "string") {
    throw new GraphInputError("invalid_snapshot", "El snapshot está vacío o es inválido");
  }
  const trimmed = text.replace(/^\uFEFF/, "").trim();
  if (trimmed === "") {
    throw new GraphInputError("empty_snapshot", "El snapshot no contiene tareas");
  }

  let extracted;
  try {
    extracted = extractTasks(JSON.parse(trimmed));
  } catch (error) {
    if (error instanceof GraphInputError) {
      throw error;
    }
    extracted = parseJsonl(trimmed);
  }

  if (extracted.tasks.length === 0) {
    throw new GraphInputError("empty_snapshot", "El snapshot no contiene tareas");
  }
  if (extracted.tasks.length > MAX_TASKS) {
    throw new GraphInputError("too_many_tasks", "El snapshot supera el máximo de tareas");
  }

  const tasks = extracted.tasks.map((task, index) => normalizeTask(task, index));
  return {
    tasks,
    asOf: extracted.asOf,
  };
}
