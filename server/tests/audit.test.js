/* eslint-env jest */
import request from "supertest";
import app from "../src/app.js";
import { prisma } from "../prisma/client.js";
import { registerAndLogin, uniqueEmail } from "./helpers.js";

const AS_OF = "2026-12-26T12:00:00.000Z";

describe("audit export", () => {
  let auth;
  let other;

  beforeAll(async () => {
    auth = await registerAndLogin(uniqueEmail("audit"));
    other = await registerAndLogin(uniqueEmail("audit-other"));

    const open = await request(app).post("/tasks").set(auth.auth).send({ title: "abierta" });
    const doing = await request(app).post("/tasks").set(auth.auth).send({ title: "en curso" });
    const done = await request(app).post("/tasks").set(auth.auth).send({ title: "lista" });
    const cancelled = await request(app).post("/tasks").set(auth.auth).send({ title: "cancelada" });
    await request(app).post("/tasks").set(other.auth).send({ title: "ajena" });

    await request(app)
      .patch(`/tasks/${doing.body.task.id}`)
      .set(auth.auth)
      .send({ status: "in_progress" });
    await request(app)
      .patch(`/tasks/${done.body.task.id}`)
      .set(auth.auth)
      .send({ status: "done" });
    await request(app)
      .patch(`/tasks/${cancelled.body.task.id}`)
      .set(auth.auth)
      .send({ status: "cancelled" });

    const stamps = {
      [open.body.task.id]: {
        createdAt: new Date("2026-12-25T12:00:00.000Z"),
        dueAt: new Date("2026-12-26T12:00:00.000Z"),
      },
      [doing.body.task.id]: {
        createdAt: new Date("2026-12-26T08:00:00.000Z"),
        startedAt: new Date("2026-12-26T09:00:00.000Z"),
        dueAt: new Date("2026-12-26T14:00:00.000Z"),
      },
      [done.body.task.id]: {
        createdAt: new Date("2026-12-26T06:00:00.000Z"),
        startedAt: new Date("2026-12-26T07:00:00.000Z"),
        completedAt: new Date("2026-12-26T10:00:00.000Z"),
        dueAt: new Date("2026-12-26T11:00:00.000Z"),
      },
      [cancelled.body.task.id]: {
        createdAt: new Date("2026-12-26T05:00:00.000Z"),
        dueAt: new Date("2026-12-26T07:00:00.000Z"),
      },
    };

    for (const [id, data] of Object.entries(stamps)) {
      await prisma.task.update({ where: { id: Number(id) }, data });
    }

    await prisma.taskTransition.updateMany({
      where: { taskId: done.body.task.id, toStatus: "DONE" },
      data: { createdAt: new Date("2026-12-26T10:00:00.000Z") },
    });
  });

  test("JSON export is deterministic and scoped to the caller", async () => {
    const first = await request(app)
      .get("/tasks/audit")
      .query({ format: "json", asOf: AS_OF })
      .set(auth.auth);
    const second = await request(app)
      .get("/tasks/audit")
      .query({ format: "json", asOf: AS_OF })
      .set(auth.auth);

    expect(first.statusCode).toBe(200);
    expect(first.headers["content-type"]).toMatch(/json/);
    expect(second.body).toEqual(first.body);

    expect(first.body.asOf).toBe(AS_OF);
    expect(first.body.counts).toEqual({
      total: 4,
      open: 1,
      in_progress: 1,
      done: 1,
      cancelled: 1,
    });
    expect(first.body.tasks.map((task) => task.title)).toEqual([
      "abierta",
      "en curso",
      "lista",
      "cancelada",
    ]);
    expect(first.body.tasks.some((task) => task.title === "ajena")).toBe(false);
    expect(first.body.transitions.length).toBeGreaterThanOrEqual(4);
    expect(first.body.transitions.map((row) => row.id)).toEqual(
      [...first.body.transitions.map((row) => row.id)].sort((a, b) => a - b)
    );

    expect(first.body.sla).toMatchObject({
      defaultWindowHours: 24,
      atRiskHours: 4,
    });
    expect(first.body.sla.counts.breached).toBeGreaterThanOrEqual(1);
    expect(first.body.latency.completedCount).toBe(1);
    expect(first.body.latency.meanMs).toBe(4 * 60 * 60 * 1000);
    expect(first.body.latency.minMs).toBe(4 * 60 * 60 * 1000);
    expect(first.body.latency.maxMs).toBe(4 * 60 * 60 * 1000);
  });

  test("CSV export includes counts, tasks, and transitions", async () => {
    const res = await request(app)
      .get("/tasks/audit")
      .query({ format: "csv", asOf: AS_OF })
      .set(auth.auth);

    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toMatch(/csv/);
    expect(res.text).toContain("section,key,value");
    expect(res.text).toContain("counts,total,4");
    expect(res.text).toContain("counts,done,1");
    expect(res.text).toContain("lista");
    expect(res.text).toContain("transition");
    expect(res.text).not.toContain("ajena");
  });

  test("Markdown export includes summary tables", async () => {
    const res = await request(app)
      .get("/tasks/audit")
      .query({ format: "markdown", asOf: AS_OF })
      .set(auth.auth);

    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toMatch(/markdown|text\/plain/);
    expect(res.text).toContain("# Auditoría de tareas");
    expect(res.text).toContain("| total | 4 |");
    expect(res.text).toContain("## Transiciones");
    expect(res.text).toContain("## SLA y latencia");
  });

  test("rejects unknown formats and invalid asOf", async () => {
    const badFormat = await request(app)
      .get("/tasks/audit")
      .query({ format: "xml", asOf: AS_OF })
      .set(auth.auth);
    expect(badFormat.statusCode).toBe(400);
    expect(badFormat.body.error.code).toBe("INVALID_FORMAT");

    const badAsOf = await request(app)
      .get("/tasks/audit")
      .query({ format: "json", asOf: "ayer" })
      .set(auth.auth);
    expect(badAsOf.statusCode).toBe(400);
    expect(badAsOf.body.error.code).toBe("INVALID_AS_OF");
  });

  test("requires authentication", async () => {
    const res = await request(app).get("/tasks/audit").query({ format: "json", asOf: AS_OF });
    expect(res.statusCode).toBe(401);
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});
