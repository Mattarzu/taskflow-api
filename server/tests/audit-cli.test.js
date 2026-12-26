/* eslint-env jest */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import request from "supertest";
import app from "../src/app.js";
import { prisma } from "../prisma/client.js";
import { registerAndLogin, uniqueEmail } from "./helpers.js";

const serverRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const cli = path.join(serverRoot, "scripts", "task-audit.js");

function runCli(args) {
  return spawnSync(process.execPath, [cli, ...args], {
    encoding: "utf8",
    cwd: serverRoot,
    env: { ...process.env },
  });
}

describe("task audit CLI", () => {
  let userId;

  beforeAll(async () => {
    const auth = await registerAndLogin(uniqueEmail("audit-cli"));
    userId = auth.user.id;
    await request(app).post("/tasks").set(auth.auth).send({ title: "cli-task" });
  });

  test("emits deterministic JSON for a user", () => {
    const args = ["--user-id", String(userId), "--format", "json", "--as-of", "2026-12-26T12:00:00.000Z"];
    const first = runCli(args);
    const second = runCli(args);
    expect(first.status).toBe(0);
    expect(second.status).toBe(0);
    expect(second.stdout).toBe(first.stdout);
    const report = JSON.parse(first.stdout);
    expect(report.counts.total).toBe(1);
    expect(report.tasks[0].title).toBe("cli-task");
  });

  test("markdown format is stable", () => {
    const result = runCli([
      "--user-id",
      String(userId),
      "--format",
      "markdown",
      "--as-of",
      "2026-12-26T12:00:00.000Z",
    ]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("# Auditoría de tareas");
  });

  test("invalid arguments exit 2", () => {
    const result = runCli(["--format", "json"]);
    expect(result.status).toBe(2);
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});
