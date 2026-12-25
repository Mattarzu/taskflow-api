/** Límites y códigos de salida del analizador offline de grafos. */

export const EXIT_OK = 0;
export const EXIT_GRAPH_OR_SLA = 1;
export const EXIT_INVALID = 2;

export const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
export const HARD_MAX_BYTES = 8 * 1024 * 1024;
export const MAX_TASKS = 10_000;
export const MAX_ID_LENGTH = 256;
export const MAX_TITLE_LENGTH = 10_000;
export const MAX_DURATION_HOURS = 1_000_000;
export const MAX_DEPENDENCIES_PER_TASK = 1_000;
export const DEFAULT_DURATION_HOURS = 1;
export const DEFAULT_AT_RISK_HOURS = 4;
export const DEFAULT_FORMAT = "json";

export const ISSUE_DUPLICATE_ID = "duplicate_id";
export const ISSUE_ORPHAN_DEPENDENCY = "orphan_dependency";
export const ISSUE_CYCLE = "cycle";
export const ISSUE_INVALID_DURATION = "invalid_duration";
export const ISSUE_INVALID_DEADLINE = "invalid_deadline";
export const ISSUE_SLA_BREACH = "sla_breach";
export const ISSUE_SLA_AT_RISK = "sla_at_risk";

export const SLA_NONE = "none";
export const SLA_MET = "met";
export const SLA_AT_RISK = "at_risk";
export const SLA_BREACHED = "breached";
export const SLA_UNEVALUATED = "unevaluated";
