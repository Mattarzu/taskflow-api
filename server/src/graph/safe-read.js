import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { DEFAULT_MAX_BYTES, HARD_MAX_BYTES } from "./constants.js";
import { GraphInputError } from "./errors.js";

function resolveMaxBytes(maxBytes) {
  if (maxBytes === undefined || maxBytes === null) {
    return DEFAULT_MAX_BYTES;
  }
  if (!Number.isInteger(maxBytes) || maxBytes <= 0) {
    throw new GraphInputError("invalid_max_bytes", "El límite de tamaño es inválido");
  }
  if (maxBytes > HARD_MAX_BYTES) {
    throw new GraphInputError(
      "invalid_max_bytes",
      "El límite de tamaño supera el máximo permitido"
    );
  }
  return maxBytes;
}

/**
 * Lee un snapshot local de solo lectura.
 * Rechaza symlinks, no-archivos y tamaños fuera de rango.
 * No incluye la ruta original en los errores.
 */
export async function readSnapshotFile(filePath, options = {}) {
  if (typeof filePath !== "string" || filePath.trim() === "") {
    throw new GraphInputError("missing_input", "Falta la ruta del snapshot");
  }

  const maxBytes = resolveMaxBytes(options.maxBytes);

  let lst;
  try {
    lst = await lstat(filePath);
  } catch {
    throw new GraphInputError("unreadable_input", "No se pudo leer el snapshot");
  }

  if (lst.isSymbolicLink()) {
    throw new GraphInputError("symlink_rejected", "El snapshot no puede ser un enlace simbólico");
  }
  if (!lst.isFile()) {
    throw new GraphInputError("not_regular_file", "El snapshot debe ser un archivo regular");
  }
  if (lst.size > maxBytes) {
    throw new GraphInputError("oversized_input", "El snapshot supera el tamaño máximo permitido");
  }

  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);
  let handle;
  try {
    handle = await open(filePath, flags);
  } catch (error) {
    if (error && (error.code === "ELOOP" || error.code === "EMLINK")) {
      throw new GraphInputError("symlink_rejected", "El snapshot no puede ser un enlace simbólico");
    }
    throw new GraphInputError("unreadable_input", "No se pudo leer el snapshot");
  }

  try {
    const st = await handle.stat();
    if (!st.isFile()) {
      throw new GraphInputError("not_regular_file", "El snapshot debe ser un archivo regular");
    }
    if (st.size > maxBytes) {
      throw new GraphInputError("oversized_input", "El snapshot supera el tamaño máximo permitido");
    }
    const buffer = await handle.readFile();
    if (buffer.byteLength > maxBytes) {
      throw new GraphInputError("oversized_input", "El snapshot supera el tamaño máximo permitido");
    }
    return buffer.toString("utf8");
  } finally {
    await handle.close();
  }
}
