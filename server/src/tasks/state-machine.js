export const TASK_STATUSES = ["open", "in_progress", "done", "cancelled"];

const API_TO_DB = {
  open: "OPEN",
  in_progress: "IN_PROGRESS",
  done: "DONE",
  cancelled: "CANCELLED",
};

const DB_TO_API = {
  OPEN: "open",
  IN_PROGRESS: "in_progress",
  DONE: "done",
  CANCELLED: "cancelled",
};

const TRANSITIONS = {
  open: ["cancelled", "done", "in_progress"],
  in_progress: ["cancelled", "done", "open"],
  done: ["open"],
  cancelled: ["open"],
};

export function isTaskStatus(value) {
  return TASK_STATUSES.includes(value);
}

export function toDbStatus(status) {
  return API_TO_DB[status] ?? null;
}

export function toApiStatus(status) {
  if (typeof status !== "string") {
    return null;
  }
  if (DB_TO_API[status]) {
    return DB_TO_API[status];
  }
  return isTaskStatus(status) ? status : null;
}

export function allowedTargets(from) {
  const apiFrom = toApiStatus(from);
  if (!apiFrom) {
    return [];
  }
  return [...TRANSITIONS[apiFrom]];
}

export function canTransition(from, to) {
  const apiFrom = toApiStatus(from);
  const apiTo = toApiStatus(to);
  if (!apiFrom || !apiTo) {
    return false;
  }
  return TRANSITIONS[apiFrom].includes(apiTo);
}

export function resolveTargetStatus({ status, completed } = {}) {
  const hasStatus = status !== undefined;
  const hasCompleted = completed !== undefined;

  if (!hasStatus && !hasCompleted) {
    return { status: null };
  }

  if (hasCompleted && typeof completed !== "boolean") {
    return { error: "INVALID_COMPLETED" };
  }

  if (hasStatus && !isTaskStatus(status)) {
    return { error: "INVALID_STATUS" };
  }

  if (hasStatus && hasCompleted) {
    const completedStatus = completed ? "done" : "open";
    if (status !== completedStatus) {
      return { error: "STATUS_COMPLETED_MISMATCH" };
    }
  }

  if (hasStatus) {
    return { status };
  }

  return { status: completed ? "done" : "open" };
}

export function timestampsForTransition(from, to, now, current) {
  const next = {
    startedAt: current.startedAt ?? null,
    completedAt: current.completedAt ?? null,
    completed: to === "done",
  };

  if (to === "in_progress" && !next.startedAt) {
    next.startedAt = now;
  }

  if (to === "done") {
    next.completedAt = now;
    if (!next.startedAt) {
      next.startedAt = now;
    }
  }

  if (from === "done" && to !== "done") {
    next.completedAt = null;
  }

  return next;
}
