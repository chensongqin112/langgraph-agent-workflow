import type { State } from "./state.js";

export function afterGates(state: State): "implement" | "commit" | "stop" {
  if (state.gateOk) return "commit";
  if (state.failure || state.attempt >= 2) return "stop";
  return "implement";
}

export function afterCommit(state: State): "implement" | "reviewer" {
  if (state.phase === "after-fix") return "reviewer";
  if (state.taskIndex < state.tasks.length) return "implement";
  return "reviewer";
}

export function afterReview(state: State): "implement" | "handoff" {
  if (state.phase === "fix") return "implement";
  return "handoff";
}
