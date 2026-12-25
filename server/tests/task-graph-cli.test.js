/* eslint-env jest */
import { spawnSync } from "node:child_process";
import { mkdtemp, writeFile, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const serverRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const cli = path.join(serverRoot, "scripts", "task-graph.js");
const fixturesDir = path.join(serverRoot, "tests", "fixtures", "task-graph");

function runCli(args) {
  return spawnSync(process.execPath, [cli, ...args], {
    encoding: "utf8",
    cwd: serverRoot,
    env: { ...process.env },
  });
}

describe("task graph CLI", () => {
  test("clean DAG exits 0 and emits JSON", () => {
    const result = runCli([
      "--input",
      path.join(fixturesDir, "clean-dag.json"),
      "--format",
      "json",
      "--as-of",
      "2026-12-25T00:00:00.000Z",
    ]);
    expect(result.status).toBe(0);
    const report = JSON.parse(result.stdout);
    expect(report.summary.criticalPath).toEqual(["design", "implement", "test"]);
    expect(report.exitCode).toBe(0);
  });

  test("markdown format is deterministic", () => {
    const args = [
      "--input",
      path.join(fixturesDir, "clean-dag.json"),
      "--format",
      "markdown",
      "--as-of",
      "2026-12-25T00:00:00.000Z",
    ];
    const first = runCli(args);
    const second = runCli(args);
    expect(first.status).toBe(0);
    expect(first.stdout).toBe(second.stdout);
    expect(first.stdout).toContain("# Informe de grafo de tareas");
    expect(first.stdout).toContain("design → implement → test");
  });

  test("cycle detection exits 1", () => {
    const result = runCli(["--input", path.join(fixturesDir, "cycle.json"), "--format", "json"]);
    expect(result.status).toBe(1);
    const report = JSON.parse(result.stdout);
    expect(report.issues.some((issue) => issue.code === "cycle")).toBe(true);
  });

  test("orphan dependency exits 1", () => {
    const result = runCli(["--input", path.join(fixturesDir, "orphan.json")]);
    expect(result.status).toBe(1);
  });

  test("SLA breach exits 1", () => {
    const result = runCli([
      "--input",
      path.join(fixturesDir, "sla-breach.json"),
      "--as-of",
      "2026-12-25T00:00:00.000Z",
    ]);
    expect(result.status).toBe(1);
    const report = JSON.parse(result.stdout);
    expect(report.summary.slaBreaches).toBeGreaterThan(0);
  });

  test("symlink rejection exits 2 without echoing the path", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "task-graph-cli-"));
    const target = path.join(dir, "real.json");
    const link = path.join(dir, "alias.json");
    await writeFile(target, JSON.stringify({ tasks: [{ id: "ok", durationHours: 1 }] }));
    await symlink(target, link);

    const result = runCli(["--input", link, "--format", "json"]);
    expect(result.status).toBe(2);
    expect(result.stdout).not.toContain(link);
    expect(result.stdout).not.toContain(dir);
    expect(result.stderr).not.toContain(link);
    const report = JSON.parse(result.stdout);
    expect(report.issues[0].code).toBe("symlink_rejected");
  });

  test("secret redaction in CLI output", () => {
    const result = runCli([
      "--input",
      path.join(fixturesDir, "secrets.json"),
      "--format",
      "markdown",
    ]);
    expect(result.status).toBe(0);
    expect(result.stdout).not.toContain("supersecretvalue");
    expect(result.stdout).not.toContain("/home/ubuntu/secret.env");
    expect(result.stdout).toContain("[redacted]");
  });

  test("missing args and invalid format exit 2", () => {
    expect(runCli([]).status).toBe(2);
    expect(
      runCli(["--input", path.join(fixturesDir, "clean-dag.json"), "--format", "xml"]).status
    ).toBe(2);
  });

  test("API-compatible snapshot remains valid", () => {
    const result = runCli(["--input", path.join(fixturesDir, "api-compat.json")]);
    expect(result.status).toBe(0);
  });
});
