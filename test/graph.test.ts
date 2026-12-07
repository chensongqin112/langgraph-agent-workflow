import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";

import { MemorySaver } from "@langchain/langgraph";
import { SqliteSaver } from "@langchain/langgraph-checkpoint-sqlite";

import type { WorkflowAgents } from "../dist/agents.js";
import { WorkflowError } from "../dist/errors.js";
import { executeRun } from "../dist/run.js";

const exec = promisify(execFile);

test("sqlite checkpointer opens", () => {
  const saver = SqliteSaver.fromConnString(":memory:");
  saver.db.close();
});

test("graph commits a task, fixes one blocker, and writes a handoff", async () => {
  const root = await repo();
  try {
    let reviews = 0;
    const agents: WorkflowAgents = {
      async plan() {
        return [
          {
            id: "T1",
            title: "Add a note",
            dependsOn: [],
            scope: ["notes.js"],
            acceptance: ["notes.js exports a note"],
            outOfScope: [],
          },
        ];
      },
      async implement(context) {
        const marker = context.task.id === "review-fix" ? "fixed" : "draft";
        await writeFile(path.join(context.worktree, "notes.js"), `export const note = "${marker}"\n`);
        return marker;
      },
      async review() {
        reviews += 1;
        if (reviews === 1) {
          return {
            verdict: "changes_requested",
            findings: [{ severity: "blocker", path: "notes.js", summary: "Mark the note fixed." }],
            residualRisk: "The human still reads the diff.",
          };
        }
        return {
          verdict: "ready_for_human",
          findings: [],
          residualRisk: "Check the note text.",
        };
      },
    };
    await executeRun(options(root, "fix"), agents, new MemorySaver());
    const handoff = await readFile(path.join(root, ".agent-runs", "fix", "handoff.md"), "utf8");
    assert.match(handoff, /Status: finished/);
    assert.match(handoff, /T1: Add a note/);
    assert.match(handoff, /review-fix: Address review blockers/);
    assert.match(handoff, /does not push or merge/);
    const log = await exec("git", ["log", "--oneline", "feature/notes...HEAD"], {
      cwd: path.join(root, ".agent-runs", "fix", "worktree"),
    });
    assert.match(log.stdout, /T1: Add a note/);
    assert.match(log.stdout, /review-fix: Address review blockers/);
  } finally {
    await cleanup(root);
  }
});

test("graph reverts an out-of-scope edit and retries once", async () => {
  const root = await repo();
  try {
    const agents: WorkflowAgents = {
      async plan() {
        return [
          {
            id: "T1",
            title: "Add a note",
            dependsOn: [],
            scope: ["notes.js"],
            acceptance: ["notes.js exists"],
            outOfScope: [],
          },
        ];
      },
      async implement(context) {
        if (!context.feedback.includes("outside")) {
          await writeFile(path.join(context.worktree, "evil.js"), "nope\n");
          return "outside";
        }
        await writeFile(path.join(context.worktree, "notes.js"), "export const note = 1\n");
        return "in scope";
      },
      async review() {
        return { verdict: "ready_for_human", findings: [], residualRisk: "None." };
      },
    };
    await executeRun(options(root, "scope"), agents, new MemorySaver());
    await assert.rejects(readFile(path.join(root, ".agent-runs", "scope", "worktree", "evil.js"), "utf8"));
    const note = await readFile(path.join(root, ".agent-runs", "scope", "worktree", "notes.js"), "utf8");
    assert.match(note, /note = 1/);
  } finally {
    await cleanup(root);
  }
});

test("graph stops when tests fail twice", async () => {
  const root = await repo();
  try {
    const agents: WorkflowAgents = {
      async plan() {
        return [
          {
            id: "T1",
            title: "Add a note",
            dependsOn: [],
            scope: ["notes.js"],
            acceptance: ["tests pass"],
            outOfScope: [],
          },
        ];
      },
      async implement(context) {
        await writeFile(path.join(context.worktree, "notes.js"), "export const note = 1\n");
        return "wrote";
      },
      async review() {
        throw new Error("review should not run");
      },
    };
    await assert.rejects(
      executeRun(options(root, "red", "node -e \"process.exit(1)\""), agents, new MemorySaver()),
      (error: unknown) => error instanceof WorkflowError && /tests failed twice/.test(error.message),
    );
    const handoff = await readFile(path.join(root, ".agent-runs", "red", "handoff.md"), "utf8");
    assert.match(handoff, /Status: failed/);
    const log = await exec("git", ["log", "--oneline", "feature/notes...HEAD"], {
      cwd: path.join(root, ".agent-runs", "red", "worktree"),
    });
    assert.equal(log.stdout.trim(), "");
  } finally {
    await cleanup(root);
  }
});

async function repo(): Promise<string> {
  process.env.GIT_AUTHOR_NAME = "langgraph-agent-workflow-test";
  process.env.GIT_AUTHOR_EMAIL = "langgraph-agent-workflow-test@example.com";
  process.env.GIT_COMMITTER_NAME = "langgraph-agent-workflow-test";
  process.env.GIT_COMMITTER_EMAIL = "langgraph-agent-workflow-test@example.com";
  const root = await mkdtemp(path.join(tmpdir(), "lg-workflow-"));
  await exec("git", ["init"], { cwd: root });
  await exec("git", ["symbolic-ref", "HEAD", "refs/heads/main"], { cwd: root });
  await writeFile(path.join(root, "README.md"), "hi\n");
  await exec("git", ["add", "README.md"], { cwd: root });
  await exec("git", ["commit", "-m", "Initial commit"], { cwd: root });
  return root;
}

function options(root: string, runId: string, testCommand = "node -e \"process.exit(0)\"") {
  return {
    repo: root,
    base: "main",
    feature: "feature/notes",
    requirements: "Add a note module.",
    model: "test",
    runId,
    testCommand,
    auditCommand: "",
  };
}

async function cleanup(root: string): Promise<void> {
  const runs = path.join(root, ".agent-runs");
  try {
    const { readdir } = await import("node:fs/promises");
    const entries = await readdir(runs);
    for (const entry of entries) {
      await exec("git", ["worktree", "remove", "--force", path.join(runs, entry, "worktree")], { cwd: root }).catch(
        () => undefined,
      );
    }
  } catch {
    // The run directory may already be gone.
  }
  await rm(root, { recursive: true, force: true });
}
