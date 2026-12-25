/**
 * Redacción determinista de secretos, tokens y rutas en cualquier salida.
 * Nunca se interpolan valores crudos del snapshot ni del sistema de archivos.
 */

const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9._-]+\.[A-Za-z0-9._-]+\b/g;
const BEARER_RE = /\bBearer\s+[A-Za-z0-9._\-+=/]+\b/gi;
const AUTH_HEADER_RE = /\bAuthorization\s*[:=]\s*\S+/gi;
const SECRET_ASSIGN_RE =
  /\b(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|jwt)\b\s*[:=]\s*['"]?[^\s'"]+/gi;
const UNIX_PATH_RE = /(?:\/(?:home|Users|tmp|var|etc|opt|usr|root|agent)\/[^\s"'`]+)/g;
const WIN_PATH_RE = /\b[A-Za-z]:\\[^\s"'`]+/g;
const FILE_URL_RE = /\bfile:\/\/[^\s"'`]+/gi;

export const REDACTED = "[redacted]";
export const REDACTED_PATH = "[redacted-path]";

export function redactText(value) {
  if (value === null || value === undefined) {
    return "";
  }

  let text = String(value);
  text = text.replace(JWT_RE, REDACTED);
  text = text.replace(BEARER_RE, `Bearer ${REDACTED}`);
  text = text.replace(AUTH_HEADER_RE, `Authorization: ${REDACTED}`);
  text = text.replace(SECRET_ASSIGN_RE, (match) => {
    const sep = match.includes("=") ? "=" : ":";
    const key = match.split(/[:=]/)[0];
    return `${key}${sep}${REDACTED}`;
  });
  text = text.replace(FILE_URL_RE, REDACTED_PATH);
  text = text.replace(UNIX_PATH_RE, REDACTED_PATH);
  text = text.replace(WIN_PATH_RE, REDACTED_PATH);
  return text;
}

export function redactValue(value) {
  if (typeof value === "string") {
    return redactText(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item));
  }
  if (value && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      out[key] = redactValue(value[key]);
    }
    return out;
  }
  return value;
}

export function publicError(code, message) {
  return {
    code,
    message: redactText(message),
  };
}
