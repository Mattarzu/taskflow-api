import {
  ISSUE_SLA_AT_RISK,
  ISSUE_SLA_BREACH,
  SLA_AT_RISK,
  SLA_BREACHED,
  SLA_MET,
  SLA_NONE,
  SLA_UNEVALUATED,
} from "./constants.js";
import { hoursBetween, roundHours } from "./time.js";

function deadlineHoursFor(task, originMs) {
  if (task.deadlineHours !== null && task.deadlineHours !== undefined) {
    return task.deadlineHours;
  }
  if (task.deadlineMs === null) {
    return null;
  }
  if (originMs === null) {
    return undefined;
  }
  return hoursBetween(originMs, task.deadlineMs);
}

export function analyzeSla(byId, metrics, originMs, asOfMs, atRiskHours) {
  const results = new Map();
  const issues = [];
  const ids = [...byId.keys()].sort();

  for (const id of ids) {
    const task = byId.get(id);
    const metric = metrics.get(id);
    const deadlineHours = deadlineHoursFor(task, originMs);

    if (deadlineHours === null) {
      results.set(id, {
        slaStatus: SLA_NONE,
        deadlineHours: null,
        deadlineSlackHours: null,
      });
      continue;
    }

    if (deadlineHours === undefined) {
      results.set(id, {
        slaStatus: SLA_UNEVALUATED,
        deadlineHours: null,
        deadlineSlackHours: null,
      });
      continue;
    }

    const ef = metric ? metric.earliestFinishHours : 0;
    const deadlineSlackHours = roundHours(deadlineHours - ef);
    let slaStatus = SLA_MET;

    const asOfPastDeadline =
      asOfMs !== null && task.deadlineMs !== null && asOfMs > task.deadlineMs && !task.completed;
    const relativePastDeadline =
      asOfMs !== null &&
      originMs !== null &&
      task.deadlineHours !== null &&
      hoursBetween(originMs, asOfMs) > task.deadlineHours &&
      !task.completed;

    if ((!task.completed && ef > deadlineHours) || asOfPastDeadline || relativePastDeadline) {
      slaStatus = SLA_BREACHED;
    } else if (!task.completed && deadlineSlackHours <= atRiskHours) {
      slaStatus = SLA_AT_RISK;
    }

    results.set(id, {
      slaStatus,
      deadlineHours: roundHours(deadlineHours),
      deadlineSlackHours,
    });

    if (slaStatus === SLA_BREACHED) {
      issues.push({
        code: ISSUE_SLA_BREACH,
        taskId: id,
        message: `La tarea ${id} incumple su SLA`,
      });
    } else if (slaStatus === SLA_AT_RISK) {
      issues.push({
        code: ISSUE_SLA_AT_RISK,
        taskId: id,
        message: `La tarea ${id} está en riesgo de incumplir su SLA`,
      });
    }
  }

  return { results, issues };
}

export function collectBottlenecks(byId, metrics, slaResults, successors) {
  const bottlenecks = [];
  const ids = [...byId.keys()].sort();
  for (const id of ids) {
    const metric = metrics.get(id);
    const sla = slaResults.get(id);
    const successorCount = (successors.get(id) ?? []).length;
    const reasons = [];
    if (metric && metric.totalSlackHours === 0) {
      reasons.push("critical_path");
    }
    if (successorCount >= 2) {
      reasons.push("high_fan_out");
    }
    if (sla && (sla.slaStatus === SLA_BREACHED || sla.slaStatus === SLA_AT_RISK)) {
      reasons.push(sla.slaStatus);
    }
    if (reasons.length === 0) {
      continue;
    }
    bottlenecks.push({
      taskId: id,
      reasons,
      successorCount,
      totalSlackHours: metric ? metric.totalSlackHours : null,
      deadlineSlackHours: sla ? sla.deadlineSlackHours : null,
    });
  }
  return bottlenecks;
}
