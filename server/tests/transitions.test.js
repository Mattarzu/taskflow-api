/* eslint-env jest */
import request from "supertest";
import app from "../src/app.js";
import { prisma } from "../prisma/client.js";
import { registerAndLogin, uniqueEmail } from "./helpers.js";

describe("task state transitions", () => {
  let auth;

  beforeAll(async () => {
    auth = await registerAndLogin(uniqueEmail("transitions"));
  });

  async function createTask(title) {
    const res = await request(app).post("/tasks").set(auth.auth).send({ title });
    expect(res.statusCode).toBe(201);
    expect(res.body.task.status).toBe("open");
    expect(res.body.task.completed).toBe(false);
    return res.body.task;
  }

  test("PATCH status follows the allowed graph", async () => {
    const task = await createTask("flujo feliz");

    const started = await request(app)
      .patch(`/tasks/${task.id}`)
      .set(auth.auth)
      .send({ status: "in_progress" });
    expect(started.statusCode).toBe(200);
    expect(started.body.task.status).toBe("in_progress");
    expect(started.body.task.completed).toBe(false);
    expect(started.body.task.startedAt).toBeTruthy();

    const done = await request(app)
      .patch(`/tasks/${task.id}`)
      .set(auth.auth)
      .send({ status: "done" });
    expect(done.statusCode).toBe(200);
    expect(done.body.task.status).toBe("done");
    expect(done.body.task.completed).toBe(true);
    expect(done.body.task.completedAt).toBeTruthy();

    const reopened = await request(app)
      .patch(`/tasks/${task.id}`)
      .set(auth.auth)
      .send({ completed: false });
    expect(reopened.statusCode).toBe(200);
    expect(reopened.body.task.status).toBe("open");
    expect(reopened.body.task.completed).toBe(false);
    expect(reopened.body.task.completedAt).toBeNull();
  });

  test("legacy completed:true still completes an open task", async () => {
    const task = await createTask("legacy complete");
    const res = await request(app)
      .patch(`/tasks/${task.id}`)
      .set(auth.auth)
      .send({ completed: true });
    expect(res.statusCode).toBe(200);
    expect(res.body.task.completed).toBe(true);
    expect(res.body.task.status).toBe("done");
  });

  test("rejects invalid transitions with a structured error and no overwrite", async () => {
    const task = await createTask("no saltar");
    await request(app).patch(`/tasks/${task.id}`).set(auth.auth).send({ status: "cancelled" });

    const res = await request(app)
      .patch(`/tasks/${task.id}`)
      .set(auth.auth)
      .send({ status: "done", title: "no debe persistir" });

    expect(res.statusCode).toBe(409);
    expect(res.body.error).toMatchObject({
      code: "INVALID_TRANSITION",
      from: "cancelled",
      to: "done",
    });
    expect(res.body.error.allowed).toEqual(["open"]);
    expect(typeof res.body.message).toBe("string");

    const stored = await prisma.task.findUnique({ where: { id: task.id } });
    expect(stored.status).toBe("CANCELLED");
    expect(stored.title).toBe("no saltar");
    expect(stored.completed).toBe(false);
  });

  test("rejects repeating the current status", async () => {
    const task = await createTask("ya abierta");
    const res = await request(app)
      .patch(`/tasks/${task.id}`)
      .set(auth.auth)
      .send({ completed: false });
    expect(res.statusCode).toBe(409);
    expect(res.body.error.code).toBe("INVALID_TRANSITION");
    expect(res.body.error.from).toBe("open");
    expect(res.body.error.to).toBe("open");
  });

  test("title-only updates remain valid in terminal states", async () => {
    const task = await createTask("cerrar");
    await request(app).patch(`/tasks/${task.id}`).set(auth.auth).send({ status: "done" });

    const res = await request(app)
      .patch(`/tasks/${task.id}`)
      .set(auth.auth)
      .send({ title: "titulo nuevo" });
    expect(res.statusCode).toBe(200);
    expect(res.body.task.title).toBe("titulo nuevo");
    expect(res.body.task.status).toBe("done");
  });

  test("unknown status is 400", async () => {
    const task = await createTask("status raro");
    const res = await request(app)
      .patch(`/tasks/${task.id}`)
      .set(auth.auth)
      .send({ status: "blocked" });
    expect(res.statusCode).toBe(400);
    expect(res.body.error.code).toBe("INVALID_STATUS");
  });

  test("POST ignores mass-assigned status", async () => {
    const res = await request(app)
      .post("/tasks")
      .set(auth.auth)
      .send({ title: "nace abierta", status: "done", completed: true });
    expect(res.statusCode).toBe(201);
    expect(res.body.task.status).toBe("open");
    expect(res.body.task.completed).toBe(false);
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});
