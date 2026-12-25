import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import jwt from "jsonwebtoken";
import request from "supertest";
import app from "../src/app.js";
import { prisma } from "../prisma/client.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const password = "123456";

async function registerAndLogin(email) {
  const register = await request(app)
    .post("/auth/register")
    .send({ email, password });
  expect(register.statusCode).toBe(201);

  const login = await request(app)
    .post("/auth/login")
    .send({ email, password });
  expect(login.statusCode).toBe(200);
  expect(login.body.token).toBeDefined();

  return {
    token: login.body.token,
    user: login.body.user,
  };
}

function runNode(args, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, {
      cwd: join(__dirname, ".."),
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });

    const timer = setTimeout(() => {
      child.kill("SIGTERM");
    }, 2500);

    child.on("close", (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stdout, stderr });
    });
  });
}

describe("Security regressions", () => {
  const stamp = Date.now();

  test("GET/PATCH/DELETE /tasks stay isolated across users", async () => {
    const owner = await registerAndLogin(`owner_${stamp}@test.com`);
    const attacker = await registerAndLogin(`attacker_${stamp}@test.com`);

    const created = await request(app)
      .post("/tasks")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ title: "owner-secret" });
    expect(created.statusCode).toBe(201);
    const taskId = created.body.task.id;

    const list = await request(app)
      .get("/tasks")
      .set("Authorization", `Bearer ${attacker.token}`);
    expect(list.statusCode).toBe(200);
    expect(list.body.tasks.some((task) => task.id === taskId)).toBe(false);

    const patched = await request(app)
      .patch(`/tasks/${taskId}`)
      .set("Authorization", `Bearer ${attacker.token}`)
      .send({ title: "stolen" });
    expect(patched.statusCode).toBe(404);

    const deleted = await request(app)
      .delete(`/tasks/${taskId}`)
      .set("Authorization", `Bearer ${attacker.token}`);
    expect(deleted.statusCode).toBe(404);

    const stillThere = await prisma.task.findUnique({ where: { id: taskId } });
    expect(stillThere).not.toBeNull();
    expect(stillThere.title).toBe("owner-secret");
  });

  test("JWT without numeric user id cannot list, update, or delete tasks", async () => {
    const victim = await registerAndLogin(`victim_${stamp}@test.com`);
    const created = await request(app)
      .post("/tasks")
      .set("Authorization", `Bearer ${victim.token}`)
      .send({ title: "victim-task" });
    expect(created.statusCode).toBe(201);
    const taskId = created.body.task.id;

    const noIdToken = jwt.sign(
      { email: victim.user.email, role: "USER" },
      process.env.JWT_SECRET,
      { expiresIn: "1d" }
    );

    const list = await request(app)
      .get("/tasks")
      .set("Authorization", `Bearer ${noIdToken}`);
    expect(list.statusCode).toBe(401);
    expect(list.body.tasks).toBeUndefined();

    const patched = await request(app)
      .patch(`/tasks/${taskId}`)
      .set("Authorization", `Bearer ${noIdToken}`)
      .send({ title: "pwned" });
    expect(patched.statusCode).toBe(401);

    const deleted = await request(app)
      .delete(`/tasks/${taskId}`)
      .set("Authorization", `Bearer ${noIdToken}`);
    expect(deleted.statusCode).toBe(401);

    const stillThere = await prisma.task.findUnique({ where: { id: taskId } });
    expect(stillThere).not.toBeNull();
    expect(stillThere.title).toBe("victim-task");
  });

  test("JWT string payload is rejected", async () => {
    const token = jwt.sign("hello", process.env.JWT_SECRET);
    const res = await request(app)
      .get("/tasks")
      .set("Authorization", `Bearer ${token}`);
    expect(res.statusCode).toBe(401);
  });

  test("Authorization header must use Bearer scheme", async () => {
    const user = await registerAndLogin(`scheme_${stamp}@test.com`);
    const res = await request(app)
      .get("/tasks")
      .set("Authorization", `Basic ${user.token}`);
    expect(res.statusCode).toBe(401);
  });

  test("POST /tasks rejects non-string and blank titles with 400", async () => {
    const user = await registerAndLogin(`title_${stamp}@test.com`);

    for (const title of [123, true, { x: 1 }, ["x"], "   "]) {
      const res = await request(app)
        .post("/tasks")
        .set("Authorization", `Bearer ${user.token}`)
        .send({ title });
      expect(res.statusCode).toBe(400);
    }
  });

  test("POST /tasks ignores mass-assigned userId and completed", async () => {
    const owner = await registerAndLogin(`mass_owner_${stamp}@test.com`);
    const other = await registerAndLogin(`mass_other_${stamp}@test.com`);

    const res = await request(app)
      .post("/tasks")
      .set("Authorization", `Bearer ${owner.token}`)
      .send({
        title: "owned",
        userId: other.user.id,
        completed: true,
        id: 999999,
      });

    expect(res.statusCode).toBe(201);
    expect(res.body.task.userId).toBe(owner.user.id);
    expect(res.body.task.completed).toBe(false);
    expect(res.body.task.id).not.toBe(999999);
  });

  test("task ids must be decimal positive integers", async () => {
    const user = await registerAndLogin(`ids_${stamp}@test.com`);
    const created = await request(app)
      .post("/tasks")
      .set("Authorization", `Bearer ${user.token}`)
      .send({ title: "id-parse" });
    const id = created.body.task.id;

    for (const raw of [`${id}e0`, `0x${id.toString(16)}`, `0${id}`, `${id}.0`, `+${id}`]) {
      const res = await request(app)
        .patch(`/tasks/${encodeURIComponent(raw)}`)
        .set("Authorization", `Bearer ${user.token}`)
        .send({ completed: true });
      expect(res.statusCode).toBe(400);
    }
  });

  test("register rejects non-string email with 400", async () => {
    const res = await request(app)
      .post("/auth/register")
      .send({ email: [`array_${stamp}@test.com`], password });
    expect(res.statusCode).toBe(400);
  });

  test("register and login treat emails as case-insensitive", async () => {
    const mixed = `Case_${stamp}@Test.COM`;
    const lower = mixed.toLowerCase();

    const first = await request(app)
      .post("/auth/register")
      .send({ email: mixed, password });
    expect(first.statusCode).toBe(201);
    expect(first.body.email).toBe(lower);

    const duplicate = await request(app)
      .post("/auth/register")
      .send({ email: lower, password });
    expect(duplicate.statusCode).toBe(409);

    const login = await request(app)
      .post("/auth/login")
      .send({ email: `  ${mixed}  `, password });
    expect(login.statusCode).toBe(200);
    expect(login.body.user.email).toBe(lower);
  });

  test("email lookup does not treat underscore as a wildcard", async () => {
    const lookalikeEmail = `johnXdoe_${stamp}@test.com`;
    const underscoreEmail = `john_doe_${stamp}@test.com`;

    const lookalike = await request(app)
      .post("/auth/register")
      .send({ email: lookalikeEmail, password: "abcdef" });
    expect(lookalike.statusCode).toBe(201);

    const created = await request(app)
      .post("/auth/register")
      .send({ email: underscoreEmail, password });
    expect(created.statusCode).toBe(201);
    expect(created.body.email).toBe(underscoreEmail.toLowerCase());

    const loginUnderscore = await request(app)
      .post("/auth/login")
      .send({ email: underscoreEmail, password });
    expect(loginUnderscore.statusCode).toBe(200);
    expect(loginUnderscore.body.user.email).toBe(underscoreEmail.toLowerCase());

    const stolen = await request(app)
      .post("/auth/login")
      .send({ email: underscoreEmail, password: "abcdef" });
    expect(stolen.statusCode).toBe(401);
  });

  test("register ignores mass-assigned role", async () => {
    const email = `role_${stamp}@test.com`;
    const res = await request(app)
      .post("/auth/register")
      .send({ email, password, role: "ADMIN" });
    expect(res.statusCode).toBe(201);

    const user = await prisma.user.findUnique({ where: { email } });
    expect(user.role).toBe("USER");
  });

  test("index.js refuses to start without JWT_SECRET and DATABASE_URL", async () => {
    const result = await runNode(["index.js"], {
      NODE_ENV: "test",
      DATABASE_URL: "",
      JWT_SECRET: "",
      PORT: "0",
    });

    expect(result.code).toBe(1);
    expect(`${result.stdout}${result.stderr}`).toMatch(/DATABASE_URL|JWT_SECRET/);
  });

  test("seed script does not contain hardcoded credentials", () => {
    const seed = readFileSync(
      join(__dirname, "../prisma/seed/user.seed.js"),
      "utf8"
    );
    expect(seed).not.toMatch(/1205/);
    expect(seed).not.toMatch(/razzer\.howa@gmail\.com/i);
    expect(seed).not.toMatch(/passwordHash|bcrypt\.hash\(/);
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});
