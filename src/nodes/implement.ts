import { agentFailure, type WorkflowAgents } from "../agents.js";
import { WorkflowError } from "../errors.js";
import { changedSince, fingerprint, snapshot, upstreamSha } from "../git.js";
import { assertAgentDidNotCommit, gitStep } from "../guard.js";
import type { Update, WorkflowState } from "../state.js";
import { activeTask } from "./task.js";

export function implementNode(agents: WorkflowAgents): typeof WorkflowState.Node {
  return async (state): Promise<Update> => {
    const task = activeTask(state);
    const attempt = state.attempt + 1;
    const before = await gitStep(() => snapshot(state.worktree));
    const beforeFiles = await gitStep(() => fingerprint(state.worktree));
    const upstream = await gitStep(() => upstreamSha(state.worktree));
    try {
      await agents.implement({
        worktree: state.worktree,
        runDir: state.runDir,
        task,
        attempt,
        feedback: state.feedback,
        allowExtraPaths: state.allowExtraPaths,
        testCommand: state.testCommand,
        lintCommand: state.lintCommand,
        typecheckCommand: state.typecheckCommand,
        auditCommand: state.auditCommand,
      });
    } catch (error) {
      if (error instanceof WorkflowError) throw error;
      throw agentFailure("Implementer", error);
    }
    await assertAgentDidNotCommit(state.worktree, before.head, upstream, task.id);
    const changed = changedSince(beforeFiles, await gitStep(() => fingerprint(state.worktree)));
    return {
      attempt,
      changedPaths: changed,
      gateOk: false,
      skipCommit: false,
      failure: "",
      testExit: -1,
      lintExit: -1,
      typecheckExit: -1,
    };
  };
}
