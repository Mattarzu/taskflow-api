/* eslint-env jest */
import request from "supertest";
import app from "../src/app.js";
import { prisma } from "../prisma/client.js";
import { registerAndLogin, uniqueEmail } from "./helpers.js";

describe("idempotency keys", () => {
  let auth;

  beforeAll(async () => {
    auth = await registerAndLogin(uniqueEmail("idem"));
  });

  test("replays the identical create response for the same key and payload", async () => {
    const payload = { title: "idem-create" };
    const first = await request(app)
      .post("/tasks")
      .set(auth.auth)
      .set("Idempotency-Key", "create-1")
      .send(payload);
    expect(first.statusCode).toBe(201);

    const second = await request(app)
      .post("/tasks")
      .set(auth.auth)
      .set("Idempotency-Key", "create-1")
      .send(payload);

    expect(second.statusCode).toBe(201);
    expect(second.body).toEqual(first.body);

    const matches = await prisma.task.findMany({
      where: { userId: auth.user.id, title: "idem-create" },
    });
    expect(matches).toHaveLength(1);
  });

  test("returns 409 when the same create key is reused with a different payload", async () => {
    const first = await request(app)
      .post("/tasks")
      .set(auth.auth)
      .set("Idempotency-Key", "create-conflict")
      .send({ title: "original" });
    expect(first.statusCode).toBe(201);

    const conflict = await request(app)
      .post("/tasks")
      .set(auth.auth)
      .set("Idempotency-Key", "create-conflict")
      .send({ title: "otro titulo" });

    expect(conflict.statusCode).toBe(409);
    expect(conflict.body.error.code).toBe("IDEMPOTENCY_CONFLICT");

    const created = await prisma.task.findMany({
      where: { userId: auth.user.id, title: "otro titulo" },
    });
    expect(created).toHaveLength(0);
  });

  test("replays a transition and conflicts on payload mismatch", async () => {
    const created = await request(app)
      .post("/tasks")
      .set(auth.auth)
      .send({ title: "transicion idem" });
    const id = created.body.task.id;

    const first = await request(app)
      .patch(`/tasks/${id}`)
      .set(auth.auth)
      .set("Idempotency-Key", "patch-1")
      .send({ status: "in_progress" });
    expect(first.statusCode).toBe(200);

    const replay = await request(app)
      .patch(`/tasks/${id}`)
      .set(auth.auth)
      .set("Idempotency-Key", "patch-1")
      .send({ status: "in_progress" });
    expect(replay.statusCode).toBe(200);
    expect(replay.body).toEqual(first.body);

    const conflict = await request(app)
      .patch(`/tasks/${id}`)
      .set(auth.auth)
      .set("Idempotency-Key", "patch-1")
      .send({ status: "done" });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.body.error.code).toBe("IDEMPOTENCY_CONFLICT");

    const stored = await prisma.task.findUnique({ where: { id } });
    expect(stored.status).toBe("IN_PROGRESS");
  });

  test("does not consume a key when the request fails validation", async () => {
    const bad = await request(app)
      .post("/tasks")
      .set(auth.auth)
      .set("Idempotency-Key", "retry-after-400")
      .send({ title: "   " });
    expect(bad.statusCode).toBe(400);

    const good = await request(app)
      .post("/tasks")
      .set(auth.auth)
      .set("Idempotency-Key", "retry-after-400")
      .send({ title: "ahora si" });
    expect(good.statusCode).toBe(201);
    expect(good.body.task.title).toBe("ahora si");
  });

  test("rejects malformed idempotency keys", async () => {
    const res = await request(app)
      .post("/tasks")
      .set(auth.auth)
      .set("Idempotency-Key", "clave con espacios")
      .send({ title: "x" });
    expect(res.statusCode).toBe(400);
    expect(res.body.error.code).toBe("INVALID_IDEMPOTENCY_KEY");
  });

  test("keys are isolated per user", async () => {
    const other = await registerAndLogin(uniqueEmail("idem-other"));

    const first = await request(app)
      .post("/tasks")
      .set(auth.auth)
      .set("Idempotency-Key", "shared-looking-key")
      .send({ title: "owner-task" });
    expect(first.statusCode).toBe(201);

    const second = await request(app)
      .post("/tasks")
      .set(other.auth)
      .set("Idempotency-Key", "shared-looking-key")
      .send({ title: "other-task" });
    expect(second.statusCode).toBe(201);
    expect(second.body.task.id).not.toBe(first.body.task.id);
    expect(second.body.task.userId).toBe(other.user.id);
  });

  test("concurrent creates with the same key persist a single task", async () => {
    const payload = { title: "concurrent-create" };
    const send = () =>
      request(app)
        .post("/tasks")
        .set(auth.auth)
        .set("Idempotency-Key", "concurrent-1")
        .send(payload);

    const [a, b] = await Promise.all([send(), send()]);
    expect(a.statusCode).toBe(201);
    expect(b.statusCode).toBe(201);
    expect(a.body).toEqual(b.body);

    const matches = await prisma.task.findMany({
      where: { userId: auth.user.id, title: "concurrent-create" },
    });
    expect(matches).toHaveLength(1);
  });

  test("requests without a key still create distinct tasks", async () => {
    const first = await request(app).post("/tasks").set(auth.auth).send({ title: "sin-clave" });
    const second = await request(app).post("/tasks").set(auth.auth).send({ title: "sin-clave" });
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(201);
    expect(second.body.task.id).not.toBe(first.body.task.id);
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});
