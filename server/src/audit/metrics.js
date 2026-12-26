export const DEFAULT_SLA_WINDOW_HOURS = 24;
export const DEFAULT_AT_RISK_HOURS = 4;

function percentileNearestRank(sorted, percentile) {
  if (sorted.length === 0) {
    return null;
  }
  const rank = Math.ceil((percentile / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1];
}

export function dueAtFor(task) {
  if (task.dueAt) {
    return new Date(task.dueAt);
  }
  return new Date(new Date(task.createdAt).getTime() + DEFAULT_SLA_WINDOW_HOURS * 60 * 60 * 1000);
}

export function evaluateSla(task, asOf) {
  const status = task.status;
  if (status === "cancelled") {
    return "none";
  }

  const dueAt = dueAtFor(task);
  const asOfMs = asOf.getTime();
  const dueMs = dueAt.getTime();

  if (status === "done") {
    const completedAt = task.completedAt ? new Date(task.completedAt).getTime() : asOfMs;
    return completedAt <= dueMs ? "met" : "breached";
  }

  if (asOfMs >= dueMs) {
    return "breached";
  }

  const remainingHours = (dueMs - asOfMs) / (60 * 60 * 1000);
  if (remainingHours <= DEFAULT_AT_RISK_HOURS) {
    return "at_risk";
  }
  return "met";
}

export function latencyMs(task) {
  if (task.status !== "done" || !task.completedAt) {
    return null;
  }
  return new Date(task.completedAt).getTime() - new Date(task.createdAt).getTime();
}

export function summarizeLatency(tasks) {
  const values = tasks
    .map((task) => latencyMs(task))
    .filter((value) => value !== null)
    .sort((a, b) => a - b);

  if (values.length === 0) {
    return {
      completedCount: 0,
      meanMs: null,
      p50Ms: null,
      p95Ms: null,
      minMs: null,
      maxMs: null,
    };
  }

  const sum = values.reduce((acc, value) => acc + value, 0);
  return {
    completedCount: values.length,
    meanMs: Math.round(sum / values.length),
    p50Ms: percentileNearestRank(values, 50),
    p95Ms: percentileNearestRank(values, 95),
    minMs: values[0],
    maxMs: values[values.length - 1],
  };
}
