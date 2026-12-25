import { roundHours } from "./time.js";

function remainingDuration(task) {
  return task.completed ? 0 : task.durationHours;
}

/**
 * Método de la ruta crítica (FS) sobre un DAG ya ordenado.
 * Tiempos en horas relativas al origen del proyecto.
 */
export function computeCriticalPath(byId, order, successors) {
  const metrics = new Map();

  for (const id of order) {
    const task = byId.get(id);
    let earliestStart = 0;
    for (const depId of task.dependsOn) {
      const pred = metrics.get(depId);
      if (pred && pred.earliestFinishHours > earliestStart) {
        earliestStart = pred.earliestFinishHours;
      }
    }
    const duration = remainingDuration(task);
    metrics.set(id, {
      earliestStartHours: roundHours(earliestStart),
      earliestFinishHours: roundHours(earliestStart + duration),
      latestStartHours: 0,
      latestFinishHours: 0,
      totalSlackHours: 0,
      remainingDurationHours: duration,
    });
  }

  let projectDurationHours = 0;
  for (const item of metrics.values()) {
    if (item.earliestFinishHours > projectDurationHours) {
      projectDurationHours = item.earliestFinishHours;
    }
  }

  for (let i = order.length - 1; i >= 0; i -= 1) {
    const id = order[i];
    const current = metrics.get(id);
    const succs = successors.get(id) ?? [];
    let latestFinish = projectDurationHours;
    if (succs.length > 0) {
      latestFinish = Infinity;
      for (const succId of succs) {
        const succ = metrics.get(succId);
        if (succ.latestStartHours < latestFinish) {
          latestFinish = succ.latestStartHours;
        }
      }
    }
    current.latestFinishHours = roundHours(latestFinish);
    current.latestStartHours = roundHours(latestFinish - current.remainingDurationHours);
    current.totalSlackHours = roundHours(current.latestStartHours - current.earliestStartHours);
  }

  const criticalTasks = order.filter((id) => metrics.get(id).totalSlackHours === 0);

  return {
    metrics,
    projectDurationHours: roundHours(projectDurationHours),
    criticalTasks,
    criticalPath: reconstructCriticalPath(order, byId, successors, metrics),
  };
}

function reconstructCriticalPath(order, byId, successors, metrics) {
  const sources = order.filter((id) => {
    const task = byId.get(id);
    const knownPreds = task.dependsOn.filter((dep) => byId.has(dep));
    return knownPreds.length === 0 && metrics.get(id).totalSlackHours === 0;
  });

  if (sources.length === 0) {
    return [];
  }

  const path = [];
  let current = sources[0];
  const seen = new Set();
  while (current && !seen.has(current)) {
    seen.add(current);
    path.push(current);
    const currentMetrics = metrics.get(current);
    const nextCandidates = (successors.get(current) ?? []).filter((succId) => {
      const succ = metrics.get(succId);
      return (
        succ.totalSlackHours === 0 &&
        succ.earliestStartHours === currentMetrics.earliestFinishHours
      );
    });
    current = nextCandidates[0] ?? null;
  }
  return path;
}
