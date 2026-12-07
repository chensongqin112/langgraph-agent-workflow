import assert from "node:assert/strict";
import test from "node:test";

import { afterCommit, afterGates, afterReview } from "../dist/route.js";
import type { State } from "../dist/state.js";

function state(overrides: Partial<State>): State {
  return {
    repo: "r",
    base: "main",
    feature: "feature/notes",
    requirements: "req",
    model: "test",
    runId: "run",
    testCommand: "npm test",
    lintCommand: "",
    typecheckCommand: "",
    auditCommand: "npm audit --json",
    allowExtraPaths: false,
    featureCreated: false,
    taskBranch: "agent/feature-notes/run",
    worktree: "wt",
    runDir: "rd",
    tasks: [
      {
        id: "T1",
        title: "One",
        dependsOn: [],
        scope: ["a"],
        acceptance: ["ok"],
        outOfScope: [],
      },
    ],
    taskIndex: 0,
    attempt: 1,
    feedback: "",
    phase: "tasks",
    fixUsed: false,
    changedPaths: ["a"],
    gateOk: false,
    skipCommit: false,
    testExit: 0,
    lintExit: -1,
    typecheckExit: -1,
    failure: "",
    review: null,
    reports: [],
    status: "running",
    ...overrides,
  };
}

test("gates retry once, then stop", () => {
  assert.equal(afterGates(state({ gateOk: false, attempt: 1, failure: "" })), "implement");
  assert.equal(afterGates(state({ gateOk: false, attempt: 2, failure: "" })), "stop");
  assert.equal(afterGates(state({ gateOk: false, attempt: 1, failure: "no files" })), "stop");
  assert.equal(afterGates(state({ gateOk: true })), "commit");
});

test("commit advances tasks and sends a fix back to review", () => {
  assert.equal(afterCommit(state({ phase: "tasks", taskIndex: 0 })), "implement");
  assert.equal(afterCommit(state({ phase: "tasks", taskIndex: 1 })), "reviewer");
  assert.equal(afterCommit(state({ phase: "after-fix", taskIndex: 1 })), "reviewer");
});

test("review loops once for a fix, then hands off", () => {
  assert.equal(afterReview(state({ phase: "fix" })), "implement");
  assert.equal(afterReview(state({ phase: "tasks", fixUsed: true })), "handoff");
});
