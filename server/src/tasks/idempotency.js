import { createHash } from "node:crypto";
import prisma from "../config/db.js";

const KEY_PATTERN = /^[\x21-\x7E]{1,255}$/;
const POLL_ATTEMPTS = 40;
const POLL_MS = 25;

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export function stableStringify(value) {
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  if (value && typeof value === "object") {
    const keys = Object.keys(value).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function hashRequest({ method, path, payload }) {
  return createHash("sha256")
    .update(stableStringify({ method, path, payload }))
    .digest("hex");
}

export function readIdempotencyKey(req) {
  const raw = req.get("Idempotency-Key");
  if (raw === undefined) {
    return { key: null };
  }
  if (typeof raw !== "string" || !KEY_PATTERN.test(raw)) {
    return { error: "INVALID_IDEMPOTENCY_KEY" };
  }
  return { key: raw };
}

async function loadRecord(userId, key) {
  return prisma.idempotencyRecord.findUnique({
    where: {
      userId_key: {
        userId,
        key,
      },
    },
  });
}

export async function claimIdempotency({ userId, key, requestHash, method, path }) {
  try {
    const record = await prisma.idempotencyRecord.create({
      data: {
        userId,
        key,
        requestHash,
        method,
        path,
        state: "processing",
      },
    });
    return { kind: "claimed", record };
  } catch (error) {
    if (error?.code !== "P2002") {
      throw error;
    }
  }

  for (let attempt = 0; attempt < POLL_ATTEMPTS; attempt += 1) {
    const existing = await loadRecord(userId, key);
    if (!existing) {
      return claimIdempotency({ userId, key, requestHash, method, path });
    }
    if (existing.requestHash !== requestHash) {
      return { kind: "conflict" };
    }
    if (existing.state === "completed") {
      return {
        kind: "replay",
        statusCode: existing.statusCode,
        body: existing.responseBody,
      };
    }
    await sleep(POLL_MS);
  }

  return { kind: "in_progress" };
}

export async function completeIdempotency(recordId, statusCode, body) {
  await prisma.idempotencyRecord.update({
    where: { id: recordId },
    data: {
      state: "completed",
      statusCode,
      responseBody: body,
    },
  });
}

export async function releaseIdempotency(recordId) {
  await prisma.idempotencyRecord.delete({
    where: { id: recordId },
  }).catch(() => {});
}

export function requestPath(req) {
  return req.originalUrl.split("?")[0];
}
