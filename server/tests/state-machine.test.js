/* eslint-env jest */
import {
  TASK_STATUSES,
  allowedTargets,
  canTransition,
  resolveTargetStatus,
} from "../src/tasks/state-machine.js";

describe("task state machine", () => {
  test("exposes the four deterministic statuses", () => {
    expect(TASK_STATUSES).toEqual(["open", "in_progress", "done", "cancelled"]);
  });

  test.each([
    ["open", "in_progress"],
    ["open", "done"],
    ["open", "cancelled"],
    ["in_progress", "open"],
    ["in_progress", "done"],
    ["in_progress", "cancelled"],
    ["done", "open"],
    ["cancelled", "open"],
  ])("allows %s -> %s", (from, to) => {
    expect(canTransition(from, to)).toBe(true);
  });

  test.each([
    ["open", "open"],
    ["done", "done"],
    ["done", "cancelled"],
    ["done", "in_progress"],
    ["cancelled", "done"],
    ["cancelled", "in_progress"],
    ["cancelled", "cancelled"],
    ["in_progress", "in_progress"],
  ])("rejects %s -> %s", (from, to) => {
    expect(canTransition(from, to)).toBe(false);
  });

  test("allowedTargets is sorted and stable", () => {
    expect(allowedTargets("open")).toEqual(["cancelled", "done", "in_progress"]);
    expect(allowedTargets("done")).toEqual(["open"]);
  });

  test("maps completed boolean onto done/open", () => {
    expect(resolveTargetStatus({ completed: true })).toEqual({ status: "done" });
    expect(resolveTargetStatus({ completed: false })).toEqual({ status: "open" });
  });

  test("rejects conflicting completed and status", () => {
    expect(resolveTargetStatus({ completed: true, status: "open" })).toEqual({
      error: "STATUS_COMPLETED_MISMATCH",
    });
  });

  test("rejects unknown status values", () => {
    expect(resolveTargetStatus({ status: "blocked" })).toEqual({
      error: "INVALID_STATUS",
    });
  });
});
