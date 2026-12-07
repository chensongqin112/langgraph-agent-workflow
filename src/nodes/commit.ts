import { commitAll } from "../git.js";
import { gitStep } from "../guard.js";
import type { TaskReport } from "../handoff.js";
import { log } from "../log.js";
import type { Update, WorkflowState } from "../state.js";
import { activeTask } from "./task.js";

export const commit: typeof WorkflowState.Node = async (state): Promise<Update> => {
  const task = activeTask(state);
  const report: TaskReport = {
    id: task.id,
    title: task.title,
    attempts: state.attempt,
  };
  if (state.testExit >= 0) report.testExit = state.testExit;
  if (state.lintExit >= 0) report.lintExit = state.lintExit;
  if (state.typecheckExit >= 0) report.typecheckExit = state.typecheckExit;

  if (!state.skipCommit) {
    const subject = `${task.id}: ${task.title.replace(/\s+/g, " ").trim()}`;
    const sha = await gitStep(() => commitAll(state.worktree, subject));
    report.commit = sha;
    log(`Committed ${sha.slice(0, 12)} ${subject}`);
  }

  const fixing = state.phase === "fix";
  return {
    reports: [...state.reports, report],
    phase: fixing ? "after-fix" : "tasks",
    taskIndex: fixing ? state.taskIndex : state.taskIndex + 1,
    attempt: 0,
    feedback: "",
    changedPaths: [],
    gateOk: false,
    skipCommit: false,
    failure: "",
    testExit: -1,
    lintExit: -1,
    typecheckExit: -1,
  };
};
