import { redactText, redactValue } from "./redact.js";

function stableSort(value) {
  if (Array.isArray(value)) {
    return value.map((item) => stableSort(item));
  }
  if (value && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      out[key] = stableSort(value[key]);
    }
    return out;
  }
  return value;
}

export function formatJsonReport(report) {
  const safe = redactValue(stableSort(report));
  return `${JSON.stringify(safe, null, 2)}\n`;
}

function mdEscape(value) {
  return redactText(value).replace(/\|/g, "\\|").replace(/\n/g, " ");
}

function formatNumber(value) {
  if (value === null || value === undefined) {
    return "—";
  }
  return String(value);
}

export function formatMarkdownReport(report) {
  const safe = redactValue(report);
  const lines = [];
  lines.push("# Informe de grafo de tareas");
  lines.push("");
  lines.push(`- Estado: ${safe.ok ? "ok" : "con hallazgos"}`);
  lines.push(`- Código de salida: ${safe.exitCode}`);
  lines.push(`- As of: ${safe.asOf ?? "no indicado"}`);
  lines.push(`- Tareas: ${safe.summary.taskCount}`);
  lines.push(`- Acíclico: ${safe.summary.acyclic ? "sí" : "no"}`);
  lines.push(`- Duración del proyecto (h): ${formatNumber(safe.summary.projectDurationHours)}`);
  lines.push(
    `- Ruta crítica: ${
      safe.summary.criticalPath.length > 0 ? safe.summary.criticalPath.join(" → ") : "—"
    }`
  );
  lines.push(`- Incumplimientos SLA: ${safe.summary.slaBreaches}`);
  lines.push(`- Tareas SLA en riesgo: ${safe.summary.slaAtRisk}`);
  lines.push(`- Dependencias huérfanas: ${safe.summary.orphanDependencies}`);
  lines.push(`- IDs duplicados: ${safe.summary.duplicateIds}`);
  lines.push("");

  lines.push("## Hallazgos");
  lines.push("");
  if (safe.issues.length === 0) {
    lines.push("Sin hallazgos.");
  } else {
    lines.push("| Código | Tarea | Detalle |");
    lines.push("| --- | --- | --- |");
    for (const issue of safe.issues) {
      lines.push(
        `| ${mdEscape(issue.code)} | ${mdEscape(issue.taskId ?? "—")} | ${mdEscape(issue.message)} |`
      );
    }
  }
  lines.push("");

  lines.push("## Orden topológico");
  lines.push("");
  lines.push(
    safe.topologicalOrder.length > 0 ? safe.topologicalOrder.join(", ") : "No disponible."
  );
  lines.push("");

  lines.push("## Tareas");
  lines.push("");
  if (safe.tasks.length === 0) {
    lines.push("Sin tareas analizadas.");
  } else {
    lines.push(
      "| ID | Título | Duración (h) | ES | EF | LS | LF | Holgura | Crítica | SLA |"
    );
    lines.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const task of safe.tasks) {
      lines.push(
        `| ${mdEscape(task.id)} | ${mdEscape(task.title)} | ${formatNumber(task.durationHours)} | ${formatNumber(task.earliestStartHours)} | ${formatNumber(task.earliestFinishHours)} | ${formatNumber(task.latestStartHours)} | ${formatNumber(task.latestFinishHours)} | ${formatNumber(task.totalSlackHours)} | ${task.critical ? "sí" : "no"} | ${mdEscape(task.slaStatus)} |`
      );
    }
  }
  lines.push("");

  lines.push("## Cuellos de botella");
  lines.push("");
  if (safe.bottlenecks.length === 0) {
    lines.push("Sin cuellos de botella.");
  } else {
    lines.push("| Tarea | Motivos | Sucesores | Holgura | Holgura SLA |");
    lines.push("| --- | --- | --- | --- | --- |");
    for (const item of safe.bottlenecks) {
      lines.push(
        `| ${mdEscape(item.taskId)} | ${mdEscape(item.reasons.join(", "))} | ${item.successorCount} | ${formatNumber(item.totalSlackHours)} | ${formatNumber(item.deadlineSlackHours)} |`
      );
    }
  }
  lines.push("");
  return `${lines.join("\n")}\n`;
}

export function formatReport(report, format) {
  if (format === "markdown") {
    return formatMarkdownReport(report);
  }
  return formatJsonReport(report);
}
