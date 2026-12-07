import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { WorkflowError } from "../errors.js";
import { GitError, addWorktree, branchExists, commitExists, ensureFeatureBranch, ignoreAgentRuns, resolveRepo } from "../git.js";
import { gitStep } from "../guard.js";
import { log } from "../log.js";
import { taskBranchName } from "../names.js";
import type { Update } from "../state.js";
import type { WorkflowState } from "../state.js";

type Node = typeof WorkflowState.Node;

export const prepare: Node = async (state): Promise<Update> => {
  let repo: string;
  try {
    repo = await resolveRepo(state.repo);
  } catch (error) {
    if (error instanceof GitError) throw new WorkflowError(error.message, 1);
    throw error;
  }
  if (!(await gitStep(() => commitExists(repo, state.base)))) {
    throw new WorkflowError(`Base ${state.base} is not a commit in ${repo}.`, 1);
  }
  const featureState = await gitStep(() => ensureFeatureBranch(repo, state.feature, state.base));
  const taskBranch = taskBranchName(state.feature, state.runId);
  if (await gitStep(() => branchExists(repo, taskBranch))) {
    throw new WorkflowError(`Task branch ${taskBranch} already exists.`, 3);
  }

  const runDir = path.join(repo, ".agent-runs", state.runId);
  const worktree = path.join(runDir, "worktree");
  await mkdir(runDir, { recursive: true });
  await gitStep(() => ignoreAgentRuns(repo));
  await writeFile(path.join(runDir, "requirements.md"), state.requirements);
  await gitStep(() => addWorktree(repo, worktree, taskBranch, state.feature));
  log(`Feature branch ${state.feature} (${featureState})`);
  log(`Task branch ${taskBranch}`);
  log(`Worktree ${worktree}`);
  return {
    repo,
    featureCreated: featureState === "created",
    taskBranch,
    worktree,
    runDir,
  };
};
