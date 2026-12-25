import { GraphInputError } from "./errors.js";

const ISO_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

export function parseIsoTimestamp(value, code, message) {
  if (typeof value !== "string" || !ISO_RE.test(value)) {
    throw new GraphInputError(code, message);
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) {
    throw new GraphInputError(code, message);
  }
  return ms;
}

export function toIsoUtc(ms) {
  return new Date(ms).toISOString();
}

export function hoursBetween(startMs, endMs) {
  return (endMs - startMs) / 3_600_000;
}

export function addHours(startMs, hours) {
  return startMs + hours * 3_600_000;
}

export function roundHours(value) {
  return Math.round(value * 1_000_000) / 1_000_000;
}
