import path from "node:path";

import { agentFailure, type WorkflowAgents } from "../agents.js";
import { WorkflowError } from "../errors.js";
import { snapshot, upstreamSha } from "../git.js";
import { assertUntouched, gitStep } from "../guard.js";
import { orderTasks, withTypecheckScope } from "../schemas.js";
import type { Update, WorkflowState } from "../state.js";
import { writeText } from "../report.js";

export function planNode(agents: WorkflowAgents): typeof WorkflowState.Node {
  return async (state): Promise<Update> => {
    const before = await gitStep(() => snapshot(state.worktree));
    const upstream = await gitStep(() => upstreamSha(state.worktree));
    let update: Update | undefined;
    let failure: unknown;
    try {
      const tasks = orderTasks(
        await agents.plan({
          worktree: state.worktree,
          runDir: state.runDir,
          requirements: state.requirements,
          testCommand: state.testCommand,
          lintCommand: state.lintCommand,
          typecheckCommand: state.typecheckCommand,
        }),
      );
      const scoped = withTypecheckScope(tasks, state.typecheckCommand || undefined);
      await writeText(path.join(state.runDir, "tasks.json"), `${JSON.stringify(scoped, null, 2)}\n`);
      update = { tasks: scoped, taskIndex: 0, attempt: 0, phase: "tasks", failure: "" };
    } catch (error) {
      failure = error instanceof WorkflowError ? error : agentFailure("Planner", error);
    } finally {
      await assertUntouched(state.worktree, before, upstream, "Planner");
    }
    if (failure) throw failure;
    if (!update) throw new WorkflowError("Planner did not return tasks.", 3);
    return update;
  };
}
