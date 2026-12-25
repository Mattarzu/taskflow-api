/* eslint-env jest */
import { mkdtemp, writeFile, readFile, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  analyzeSnapshotFile,
  analyzeSnapshotText,
  EXIT_GRAPH_OR_SLA,
  EXIT_INVALID,
  EXIT_OK,
  formatJsonReport,
  formatMarkdownReport,
  readSnapshotFile,
} from "../src/graph/index.js";

const fixturesDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "fixtures",
  "task-graph"
);

function fixture(name) {
  return path.join(fixturesDir, name);
}

describe("task graph analyzer", () => {
  test("clean DAG: topological order, slack, critical path, SLAs met", async () => {
    const report = await analyzeSnapshotFile(fixture("clean-dag.json"), {
      asOf: "2026-12-25T00:00:00.000Z",
    });

    expect(report.exitCode).toBe(EXIT_OK);
    expect(report.ok).toBe(true);
    expect(report.summary.acyclic).toBe(true);
    expect(report.topologicalOrder).toEqual(["design", "docs", "implement", "test"]);
    expect(report.summary.projectDurationHours).toBe(12);
    expect(report.summary.criticalPath).toEqual(["design", "implement", "test"]);
    expect(report.summary.slaBreaches).toBe(0);

    const byId = Object.fromEntries(report.tasks.map((task) => [task.id, task]));
    expect(byId.design).toMatchObject({
      earliestStartHours: 0,
      earliestFinishHours: 4,
      latestStartHours: 0,
      latestFinishHours: 4,
      totalSlackHours: 0,
      critical: true,
    });
    expect(byId.docs).toMatchObject({
      earliestStartHours: 4,
      earliestFinishHours: 7,
      latestStartHours: 9,
      latestFinishHours: 12,
      totalSlackHours: 5,
      critical: false,
      slaStatus: "met",
    });
    expect(byId.implement.totalSlackHours).toBe(0);
    expect(byId.test.earliestFinishHours).toBe(12);
    expect(byId.design.earliestStart).toBe("2026-12-25T00:00:00.000Z");
    expect(byId.test.earliestFinish).toBe("2026-12-25T12:00:00.000Z");
  });

  test("JSONL snapshot produces the same critical path", async () => {
    const json = await analyzeSnapshotFile(fixture("clean-dag.json"), {
      asOf: "2026-12-25T00:00:00.000Z",
    });
    const jsonl = await analyzeSnapshotFile(fixture("clean-dag.jsonl"));
    expect(jsonl.summary.criticalPath).toEqual(json.summary.criticalPath);
    expect(jsonl.topologicalOrder).toEqual(json.topologicalOrder);
    expect(jsonl.exitCode).toBe(EXIT_OK);
  });

  test("detects dependency cycles", async () => {
    const report = await analyzeSnapshotFile(fixture("cycle.json"));
    expect(report.exitCode).toBe(EXIT_GRAPH_OR_SLA);
    expect(report.summary.acyclic).toBe(false);
    expect(report.issues.some((issue) => issue.code === "cycle")).toBe(true);
    expect(report.topologicalOrder).toEqual([]);
  });

  test("detects orphan dependency IDs", async () => {
    const report = await analyzeSnapshotFile(fixture("orphan.json"));
    expect(report.exitCode).toBe(EXIT_GRAPH_OR_SLA);
    expect(report.summary.orphanDependencies).toBe(1);
    expect(report.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "orphan_dependency",
          taskId: "build",
          missingId: "missing-lib",
        }),
      ])
    );
  });

  test("SLA breach and critical-path slack", async () => {
    const report = await analyzeSnapshotFile(fixture("sla-breach.json"), {
      asOf: "2026-12-25T00:00:00.000Z",
      atRiskHours: 4,
    });

    expect(report.exitCode).toBe(EXIT_GRAPH_OR_SLA);
    expect(report.summary.projectDurationHours).toBe(9);
    expect(report.summary.criticalPath).toEqual(["intake", "review", "release"]);
    expect(report.summary.slaBreaches).toBeGreaterThan(0);

    const byId = Object.fromEntries(report.tasks.map((task) => [task.id, task]));
    expect(byId.notify.totalSlackHours).toBe(6);
    expect(byId.release.slaStatus).toBe("breached");
    expect(byId.release.critical).toBe(true);
    expect(byId.review.slaStatus).toBe("breached");
  });

  test("at-risk SLA when deadline slack is within threshold", async () => {
    const report = analyzeSnapshotText(
      JSON.stringify({
        tasks: [
          {
            id: "solo",
            title: "Casi tarde",
            durationHours: 6,
            deadline: "2026-12-25T08:00:00.000Z",
          },
        ],
      }),
      { asOf: "2026-12-25T00:00:00.000Z", atRiskHours: 4 }
    );

    expect(report.tasks[0].slaStatus).toBe("at_risk");
    expect(report.summary.slaAtRisk).toBe(1);
    expect(report.exitCode).toBe(EXIT_OK);
  });

  test("duplicate IDs and invalid durations are invalid input", async () => {
    await expect(analyzeSnapshotFile(fixture("duplicate-ids.json"))).resolves.toMatchObject({
      exitCode: EXIT_INVALID,
    });
    await expect(analyzeSnapshotFile(fixture("invalid-duration.json"))).resolves.toMatchObject({
      exitCode: EXIT_INVALID,
    });
  });

  test("rejects symlinks, directories, and oversized files", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "task-graph-"));
    const target = path.join(dir, "real.json");
    const link = path.join(dir, "link.json");
    await writeFile(target, JSON.stringify({ tasks: [{ id: "a", durationHours: 1 }] }));
    await symlink(target, link);

    await expect(analyzeSnapshotFile(link)).resolves.toMatchObject({
      exitCode: EXIT_INVALID,
    });
    await expect(readSnapshotFile(link)).rejects.toMatchObject({ code: "symlink_rejected" });
    await expect(readSnapshotFile(dir)).rejects.toMatchObject({ code: "not_regular_file" });

    const huge = path.join(dir, "huge.json");
    await writeFile(huge, "x".repeat(2048));
    await expect(readSnapshotFile(huge, { maxBytes: 1024 })).rejects.toMatchObject({
      code: "oversized_input",
    });
  });

  test("does not modify the input snapshot", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "task-graph-ro-"));
    const file = path.join(dir, "snap.json");
    const original = await readFile(fixture("clean-dag.json"), "utf8");
    await writeFile(file, original);
    await analyzeSnapshotFile(file, { asOf: "2026-12-25T00:00:00.000Z" });
    expect(await readFile(file, "utf8")).toBe(original);
  });

  test("redacts secrets, tokens, and paths in reports", async () => {
    const report = await analyzeSnapshotFile(fixture("secrets.json"));
    const json = formatJsonReport(report);
    const markdown = formatMarkdownReport(report);
    for (const output of [json, markdown]) {
      expect(output).not.toContain("supersecretvalue");
      expect(output).not.toContain("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9");
      expect(output).not.toContain("/home/ubuntu/secret.env");
      expect(output).toContain("[redacted]");
    }
  });

  test("accepts the current API task shape without graph fields", async () => {
    const report = await analyzeSnapshotFile(fixture("api-compat.json"));
    expect(report.exitCode).toBe(EXIT_OK);
    expect(report.summary.taskCount).toBe(2);
    expect(report.topologicalOrder).toEqual(["1", "2"]);
    const byId = Object.fromEntries(report.tasks.map((task) => [task.id, task]));
    expect(byId["1"].durationHours).toBe(1);
    expect(byId["2"].durationHours).toBe(1);
    expect(byId["2"].earliestFinishHours).toBe(0);
  });

  test("JSON and markdown reports are deterministic", async () => {
    const first = await analyzeSnapshotFile(fixture("clean-dag.json"), {
      asOf: "2026-12-25T00:00:00.000Z",
    });
    const second = await analyzeSnapshotFile(fixture("clean-dag.json"), {
      asOf: "2026-12-25T00:00:00.000Z",
    });
    expect(formatJsonReport(first)).toBe(formatJsonReport(second));
    expect(formatMarkdownReport(first)).toBe(formatMarkdownReport(second));
  });

  test("invalid --as-of is rejected", () => {
    const report = analyzeSnapshotText(JSON.stringify({ tasks: [{ id: "a" }] }), {
      asOf: "ayer",
    });
    expect(report.exitCode).toBe(EXIT_INVALID);
    expect(report.issues[0].code).toBe("invalid_as_of");
  });
});
