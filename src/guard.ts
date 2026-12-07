import { WorkflowError } from "./errors.js";
import { GitError, resetSoft, restoreClean, snapshot, upstreamSha, type Snapshot } from "./git.js";

export async function gitStep<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof WorkflowError) throw error;
    if (error instanceof GitError) throw new WorkflowError(error.message, 3);
    throw error;
  }
}

export async function assertUntouched(
  worktree: string,
  before: Snapshot,
  upstream: string | null,
  role: string,
): Promise<void> {
  const after = await gitStep(() => snapshot(worktree));
  const currentUpstream = await gitStep(() => upstreamSha(worktree));
  if (currentUpstream !== upstream) {
    throw new WorkflowError(`${role} changed the upstream. The script stopped.`, 3);
  }
  if (after.head === before.head && after.porcelain === before.porcelain) return;
  await gitStep(() => restoreClean(worktree, before.head));
  throw new WorkflowError(
    `${role} changed the worktree. Those edits were discarded and the run stopped.`,
    3,
  );
}

export async function assertAgentDidNotCommit(
  worktree: string,
  head: string,
  upstream: string | null,
  taskId: string,
): Promise<void> {
  const after = await gitStep(() => snapshot(worktree));
  const currentUpstream = await gitStep(() => upstreamSha(worktree));
  if (currentUpstream !== upstream) {
    throw new WorkflowError(
      `Implementer changed the upstream while working on ${taskId}. The script stopped.`,
      3,
    );
  }
  if (after.head === head) return;
  await gitStep(() => resetSoft(worktree, head));
  throw new WorkflowError(
    `Implementer committed on ${taskId}. The task branch was moved back to ${head} and the changes were left in the worktree.`,
    3,
  );
}
