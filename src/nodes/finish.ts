import { writeHandoff } from "../report.js";
import type { WorkflowState } from "../state.js";

export const handoff: typeof WorkflowState.Node = async (state) => {
  await writeHandoff(state, "finished");
  return { status: "finished" as const, failure: "" };
};

export const stop: typeof WorkflowState.Node = async (state) => {
  const reason = state.failure || `Task did not finish. See ${state.runDir}.`;
  await writeHandoff(state, "failed", reason);
  return { status: "failed" as const, failure: reason };
};
