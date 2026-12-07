import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";

import {
  GitError,
  addWorktree,
  commitAll,
  commitsSince,
  ensureFeatureBranch,
  git,
  resolveRepo,
  restoreClean,
  restorePaths,
  snapshot,
} from "../dist/git.js";

const exec = promisify(execFile);

async function initMain(root: string): Promise<void> {
  await exec("git", ["init"], { cwd: root });
  await exec("git", ["symbolic-ref", "HEAD", "refs/heads/main"], { cwd: root });
}

test("creates a task worktree, commits, and refuses push", async () => {
  process.env.GIT_AUTHOR_NAME = "agent-workflow-test";
  process.env.GIT_AUTHOR_EMAIL = "agent-workflow-test@example.com";
  process.env.GIT_COMMITTER_NAME = "agent-workflow-test";
  process.env.GIT_COMMITTER_EMAIL = "agent-workflow-test@example.com";

  const root = await mkdtemp(path.join(tmpdir(), "agent-workflow-"));
  try {
    await initMain(root);
    await writeFile(path.join(root, "README.md"), "hi\n");
    await exec("git", ["add", "README.md"], { cwd: root });
    await exec("git", ["commit", "-m", "Initial commit"], { cwd: root });

    const repo = await resolveRepo(root);
    assert.equal(await ensureFeatureBranch(repo, "feature/notes-v1", "main"), "created");
    assert.equal(await ensureFeatureBranch(repo, "feature/notes-v1", "main"), "exists");

    const worktree = path.join(root, ".agent-runs", "run", "worktree");
    await mkdir(path.dirname(worktree), { recursive: true });
    await addWorktree(repo, worktree, "agent/feature-notes-v1/run", "feature/notes-v1");
    await writeFile(path.join(worktree, "notes.js"), "export {}\n");
    const sha = await commitAll(worktree, "T1: Scaffold");
    assert.match(sha, /^[0-9a-f]{40}$/);
    assert.match(await commitsSince(worktree, "feature/notes-v1"), /T1: Scaffold/);

    await writeFile(path.join(worktree, "README.md"), "changed\n");
    await writeFile(path.join(worktree, "extra.js"), "nope\n");
    assert.match((await snapshot(worktree)).porcelain, /extra\.js/);
    await restorePaths(worktree, ["README.md", "extra.js"]);
    assert.equal((await snapshot(worktree)).porcelain, "");

    await writeFile(path.join(worktree, "extra.js"), "nope\n");
    const dirty = await snapshot(worktree);
    assert.match(dirty.porcelain, /extra\.js/);
    await restoreClean(worktree, dirty.head);
    assert.equal((await snapshot(worktree)).porcelain, "");

    await assert.rejects(git(worktree, ["push"]), GitError);
    await assert.rejects(git(worktree, ["merge", "main"]), GitError);
    await assert.rejects(
      resolveRepo("/tmp/does-not-exist-agent-workflow"),
      /Repository path does not exist/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
