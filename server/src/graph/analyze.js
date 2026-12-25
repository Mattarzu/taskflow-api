import {
  DEFAULT_AT_RISK_HOURS,
  EXIT_GRAPH_OR_SLA,
  EXIT_INVALID,
  EXIT_OK,
  ISSUE_DUPLICATE_ID,
} from "./constants.js";
import { computeCriticalPath } from "./cpm.js";
import { GraphInputError } from "./errors.js";
import { parseSnapshotText } from "./parse.js";
import { readSnapshotFile } from "./safe-read.js";
import { analyzeSla, collectBottlenecks } from "./sla.js";
import { parseIsoTimestamp, toIsoUtc, addHours, roundHours } from "./time.js";
import {
  collectStructuralIssues,
  findCyclePath,
  findOrphanDependencies,
  indexTasks,
  topologicalOrder,
} from "./topology.js";

function resolveAsOf(cliAsOf, snapshotAsOf) {
  const raw = cliAsOf ?? snapshotAsOf ?? null;
  if (raw === null || raw === undefined || raw === "") {
    return null;
  }
  return parseIsoTimestamp(raw, "invalid_as_of", "El valor --as-of es inválido");
}

function resolveAtRiskHours(value) {
  if (value === undefined || value === null) {
    return DEFAULT_AT_RISK_HOURS;
  }
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new GraphInputError("invalid_at_risk_hours", "El umbral de riesgo SLA es inválido");
  }
  return value;
}

function decorateTask(task, metric, sla, originMs) {
  const row = {
    id: task.id,
    title: task.title,
    completed: task.completed,
    durationHours: task.durationHours,
    dependsOn: [...task.dependsOn],
    deadline: task.deadlineMs === null ? null : toIsoUtc(task.deadlineMs),
    deadlineHours: sla?.deadlineHours ?? task.deadlineHours,
    earliestStartHours: metric ? metric.earliestStartHours : null,
    earliestFinishHours: metric ? metric.earliestFinishHours : null,
    latestStartHours: metric ? metric.latestStartHours : null,
    latestFinishHours: metric ? metric.latestFinishHours : null,
    totalSlackHours: metric ? metric.totalSlackHours : null,
    critical: metric ? metric.totalSlackHours === 0 : false,
    slaStatus: sla ? sla.slaStatus : "none",
    deadlineSlackHours: sla ? sla.deadlineSlackHours : null,
  };

  if (originMs !== null && metric) {
    row.earliestStart = toIsoUtc(addHours(originMs, metric.earliestStartHours));
    row.earliestFinish = toIsoUtc(addHours(originMs, metric.earliestFinishHours));
    row.latestStart = toIsoUtc(addHours(originMs, metric.latestStartHours));
    row.latestFinish = toIsoUtc(addHours(originMs, metric.latestFinishHours));
  }

  return row;
}

function emptyAnalysis(issues, exitCode) {
  return {
    ok: exitCode === EXIT_OK,
    exitCode,
    asOf: null,
    summary: {
      taskCount: 0,
      acyclic: false,
      projectDurationHours: null,
      criticalPath: [],
      criticalTasks: [],
      slaBreaches: 0,
      slaAtRisk: 0,
      orphanDependencies: 0,
      duplicateIds: 0,
    },
    issues,
    topologicalOrder: [],
    tasks: [],
    bottlenecks: [],
  };
}

function analyzeParsedSnapshot(text, options = {}) {
  const parsed = parseSnapshotText(text);
  const atRiskHours = resolveAtRiskHours(options.atRiskHours);
  const asOfMs = resolveAsOf(options.asOf, parsed.asOf);
  const originMs = asOfMs;

  const { byId, duplicates } = indexTasks(parsed.tasks);
  if (duplicates.length > 0) {
    const issues = duplicates.map((id) => ({
      code: ISSUE_DUPLICATE_ID,
      taskId: id,
      message: `Identificador duplicado: ${id}`,
    }));
    const report = emptyAnalysis(issues, EXIT_INVALID);
    report.summary.taskCount = parsed.tasks.length;
    report.summary.duplicateIds = duplicates.length;
    report.asOf = asOfMs === null ? null : toIsoUtc(asOfMs);
    return report;
  }

  const orphans = findOrphanDependencies(byId);
  const topo = topologicalOrder(byId);
  const cyclePath = topo.cyclic ? findCyclePath(byId, topo.cycleNodes) : [];
  const issues = collectStructuralIssues({
    duplicates: [],
    orphans,
    cyclic: topo.cyclic,
    cyclePath,
  });

  let metrics = new Map();
  let projectDurationHours = null;
  let criticalPath = [];
  let criticalTasks = [];
  let slaResults = new Map();
  let slaIssues = [];
  let bottlenecks = [];

  if (!topo.cyclic) {
    const cpm = computeCriticalPath(byId, topo.order, topo.successors);
    metrics = cpm.metrics;
    projectDurationHours = cpm.projectDurationHours;
    criticalPath = cpm.criticalPath;
    criticalTasks = cpm.criticalTasks;
    const sla = analyzeSla(byId, metrics, originMs, asOfMs, atRiskHours);
    slaResults = sla.results;
    slaIssues = sla.issues;
    bottlenecks = collectBottlenecks(byId, metrics, slaResults, topo.successors);
  }

  const allIssues = [...issues, ...slaIssues];
  const slaBreaches = slaIssues.filter((item) => item.code === "sla_breach").length;
  const slaAtRisk = slaIssues.filter((item) => item.code === "sla_at_risk").length;

  let exitCode = EXIT_OK;
  if (topo.cyclic || orphans.length > 0 || slaBreaches > 0) {
    exitCode = EXIT_GRAPH_OR_SLA;
  }

  const taskIds = topo.cyclic
    ? [...byId.keys()].sort()
    : topo.order;

  const tasks = taskIds.map((id) =>
    decorateTask(byId.get(id), metrics.get(id), slaResults.get(id), originMs)
  );

  return {
    ok: exitCode === EXIT_OK,
    exitCode,
    asOf: asOfMs === null ? null : toIsoUtc(asOfMs),
    summary: {
      taskCount: byId.size,
      acyclic: !topo.cyclic,
      projectDurationHours:
        projectDurationHours === null ? null : roundHours(projectDurationHours),
      criticalPath,
      criticalTasks,
      slaBreaches,
      slaAtRisk,
      orphanDependencies: orphans.length,
      duplicateIds: 0,
    },
    issues: allIssues,
    topologicalOrder: topo.cyclic ? [] : topo.order,
    tasks,
    bottlenecks,
  };
}

export function analyzeSnapshotText(text, options = {}) {
  try {
    return analyzeParsedSnapshot(text, options);
  } catch (error) {
    if (error instanceof GraphInputError) {
      return invalidReport(error);
    }
    throw error;
  }
}

export async function analyzeSnapshotFile(filePath, options = {}) {
  try {
    const text = await readSnapshotFile(filePath, { maxBytes: options.maxBytes });
    return analyzeSnapshotText(text, options);
  } catch (error) {
    if (error instanceof GraphInputError) {
      return invalidReport(error);
    }
    throw error;
  }
}

export function invalidReport(error) {
  const publicErr =
    error instanceof GraphInputError
      ? error.toPublic()
      : { code: "invalid_input", message: "Entrada inválida" };
  return emptyAnalysis(
    [{ code: publicErr.code, message: publicErr.message }],
    EXIT_INVALID
  );
}
