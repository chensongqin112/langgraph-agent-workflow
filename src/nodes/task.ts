import { WorkflowError } from "../errors.js";
import { scopeForFix } from "../handoff.js";
import type { Task } from "../schemas.js";
import type { State } from "../state.js";

export function activeTask(state: State): Task {
  if (state.phase === "fix") {
    const review = state.review;
    if (!review) throw new WorkflowError("Fix pass has no review.", 3);
    const blockers = review.findings.filter((finding) => finding.severity === "blocker");
    return {
      id: "review-fix",
      title: "Address review blockers",
      dependsOn: [],
      scope: scopeForFix(state.tasks, blockers),
      acceptance: blockers.map((finding) => `${finding.path}: ${finding.summary}`),
      outOfScope: ["Do not make changes beyond these blockers."],
    };
  }
  const task = state.tasks[state.taskIndex];
  if (!task) throw new WorkflowError("No task is selected.", 3);
  return task;
}
