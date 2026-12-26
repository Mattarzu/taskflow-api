import { toApiStatus } from "./state-machine.js";

function toIso(value) {
  if (!value) {
    return null;
  }
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function serializeTask(task) {
  return {
    id: task.id,
    title: task.title,
    completed: task.completed,
    status: toApiStatus(task.status) ?? (task.completed ? "done" : "open"),
    userId: task.userId,
    createdAt: toIso(task.createdAt),
    updatedAt: toIso(task.updatedAt ?? task.createdAt),
    dueAt: toIso(task.dueAt),
    startedAt: toIso(task.startedAt),
    completedAt: toIso(task.completedAt),
  };
}

export function serializeTransition(row) {
  return {
    id: row.id,
    taskId: row.taskId,
    fromStatus: row.fromStatus ? toApiStatus(row.fromStatus) : null,
    toStatus: toApiStatus(row.toStatus),
    action: row.action,
    createdAt: toIso(row.createdAt),
  };
}
