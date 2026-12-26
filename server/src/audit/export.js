import prisma from "../config/db.js";
import { serializeTask, serializeTransition } from "../tasks/serialize.js";
import {
  DEFAULT_AT_RISK_HOURS,
  DEFAULT_SLA_WINDOW_HOURS,
  evaluateSla,
  summarizeLatency,
} from "./metrics.js";

export const AUDIT_FORMATS = ["json", "csv", "markdown"];

function csvEscape(value) {
  const text = value === null || value === undefined ? "" : String(value);
  if (/[",\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function mdEscape(value) {
  return String(value ?? "—").replace(/\|/g, "\\|").replace(/\n/g, " ");
}

export function parseAsOf(raw) {
  if (raw === undefined || raw === null || raw === "") {
    return { asOf: new Date() };
  }
  if (typeof raw !== "string") {
    return { error: "INVALID_AS_OF" };
  }
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    return { error: "INVALID_AS_OF" };
  }
  return { asOf: parsed };
}

export async function buildAuditReport(userId, asOf) {
  const [tasks, transitions] = await Promise.all([
    prisma.task.findMany({
      where: { userId },
      orderBy: { id: "asc" },
    }),
    prisma.taskTransition.findMany({
      where: { userId },
      orderBy: { id: "asc" },
    }),
  ]);

  const serializedTasks = tasks.map((task) => {
    const serialized = serializeTask(task);
    return {
      ...serialized,
      slaStatus: evaluateSla(serialized, asOf),
    };
  });

  const counts = {
    total: serializedTasks.length,
    open: 0,
    in_progress: 0,
    done: 0,
    cancelled: 0,
  };
  const slaCounts = {
    met: 0,
    at_risk: 0,
    breached: 0,
    none: 0,
  };

  for (const task of serializedTasks) {
    counts[task.status] += 1;
    slaCounts[task.slaStatus] += 1;
  }

  return {
    asOf: asOf.toISOString(),
    counts,
    tasks: serializedTasks,
    transitions: transitions.map(serializeTransition),
    sla: {
      defaultWindowHours: DEFAULT_SLA_WINDOW_HOURS,
      atRiskHours: DEFAULT_AT_RISK_HOURS,
      counts: slaCounts,
    },
    latency: summarizeLatency(serializedTasks),
  };
}

export function formatAuditJson(report) {
  return `${JSON.stringify(report, null, 2)}\n`;
}

export function formatAuditCsv(report) {
  const lines = ["section,key,value"];
  lines.push(`meta,asOf,${csvEscape(report.asOf)}`);
  for (const [key, value] of Object.entries(report.counts)) {
    lines.push(`counts,${csvEscape(key)},${csvEscape(value)}`);
  }
  for (const [key, value] of Object.entries(report.sla.counts)) {
    lines.push(`sla,${csvEscape(key)},${csvEscape(value)}`);
  }
  lines.push(`sla,defaultWindowHours,${report.sla.defaultWindowHours}`);
  lines.push(`sla,atRiskHours,${report.sla.atRiskHours}`);
  for (const [key, value] of Object.entries(report.latency)) {
    lines.push(`latency,${csvEscape(key)},${csvEscape(value)}`);
  }

  lines.push("");
  lines.push("id,title,status,completed,createdAt,dueAt,completedAt,slaStatus");
  for (const task of report.tasks) {
    lines.push(
      [
        task.id,
        csvEscape(task.title),
        task.status,
        task.completed,
        task.createdAt,
        task.dueAt ?? "",
        task.completedAt ?? "",
        task.slaStatus,
      ].join(",")
    );
  }

  lines.push("");
  lines.push("transition,id,taskId,fromStatus,toStatus,action,createdAt");
  for (const row of report.transitions) {
    lines.push(
      [
        "transition",
        row.id,
        row.taskId,
        row.fromStatus ?? "",
        row.toStatus,
        row.action,
        row.createdAt,
      ].join(",")
    );
  }

  return `${lines.join("\n")}\n`;
}

export function formatAuditMarkdown(report) {
  const lines = [];
  lines.push("# Auditoría de tareas");
  lines.push("");
  lines.push(`- As of: ${report.asOf}`);
  lines.push(`- Tareas: ${report.counts.total}`);
  lines.push("");
  lines.push("## Conteos");
  lines.push("");
  lines.push("| Estado | Cantidad |");
  lines.push("| --- | --- |");
  for (const [key, value] of Object.entries(report.counts)) {
    lines.push(`| ${key} | ${value} |`);
  }
  lines.push("");
  lines.push("## Tareas");
  lines.push("");
  if (report.tasks.length === 0) {
    lines.push("Sin tareas.");
  } else {
    lines.push("| ID | Título | Estado | SLA | Creada | Completada |");
    lines.push("| --- | --- | --- | --- | --- | --- |");
    for (const task of report.tasks) {
      lines.push(
        `| ${task.id} | ${mdEscape(task.title)} | ${task.status} | ${task.slaStatus} | ${task.createdAt} | ${task.completedAt ?? "—"} |`
      );
    }
  }
  lines.push("");
  lines.push("## Transiciones");
  lines.push("");
  if (report.transitions.length === 0) {
    lines.push("Sin transiciones.");
  } else {
    lines.push("| ID | Tarea | Desde | Hacia | Acción | Cuando |");
    lines.push("| --- | --- | --- | --- | --- | --- |");
    for (const row of report.transitions) {
      lines.push(
        `| ${row.id} | ${row.taskId} | ${row.fromStatus ?? "—"} | ${row.toStatus} | ${row.action} | ${row.createdAt} |`
      );
    }
  }
  lines.push("");
  lines.push("## SLA y latencia");
  lines.push("");
  lines.push(`- Ventana SLA por defecto (h): ${report.sla.defaultWindowHours}`);
  lines.push(`- Umbral en riesgo (h): ${report.sla.atRiskHours}`);
  lines.push(`- SLA met: ${report.sla.counts.met}`);
  lines.push(`- SLA at_risk: ${report.sla.counts.at_risk}`);
  lines.push(`- SLA breached: ${report.sla.counts.breached}`);
  lines.push(`- Completadas: ${report.latency.completedCount}`);
  lines.push(`- Latencia media (ms): ${report.latency.meanMs ?? "—"}`);
  lines.push(`- Latencia p50 (ms): ${report.latency.p50Ms ?? "—"}`);
  lines.push(`- Latencia p95 (ms): ${report.latency.p95Ms ?? "—"}`);
  lines.push("");
  return `${lines.join("\n")}\n`;
}

export function formatAuditReport(report, format) {
  switch (format) {
    case "json":
      return { contentType: "application/json; charset=utf-8", body: formatAuditJson(report) };
    case "csv":
      return { contentType: "text/csv; charset=utf-8", body: formatAuditCsv(report) };
    case "markdown":
      return { contentType: "text/markdown; charset=utf-8", body: formatAuditMarkdown(report) };
    default: {
      const exhaustive = format;
      throw new Error(`Formato de auditoría no soportado: ${exhaustive}`);
    }
  }
}
