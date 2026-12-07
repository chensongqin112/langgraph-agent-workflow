import { END, START, StateGraph } from "@langchain/langgraph";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";

import type { WorkflowAgents } from "./agents.js";
import { commit } from "./nodes/commit.js";
import { handoff, stop } from "./nodes/finish.js";
import { gates } from "./nodes/gates.js";
import { implementNode } from "./nodes/implement.js";
import { planNode } from "./nodes/plan.js";
import { prepare } from "./nodes/prepare.js";
import { reviewNode } from "./nodes/review.js";
import { afterCommit, afterGates, afterReview } from "./route.js";
import { WorkflowState } from "./state.js";

export function compileWorkflow(agents: WorkflowAgents, checkpointer: BaseCheckpointSaver) {
  const graph = new StateGraph(WorkflowState)
    .addNode("prepare", prepare)
    .addNode("plan", planNode(agents))
    .addNode("implement", implementNode(agents))
    .addNode("gates", gates)
    .addNode("commit", commit)
    .addNode("reviewer", reviewNode(agents))
    .addNode("handoff", handoff)
    .addNode("stop", stop)
    .addEdge(START, "prepare")
    .addEdge("prepare", "plan")
    .addEdge("plan", "implement")
    .addEdge("implement", "gates")
    .addConditionalEdges("gates", afterGates, ["implement", "commit", "stop"])
    .addConditionalEdges("commit", afterCommit, ["implement", "reviewer"])
    .addConditionalEdges("reviewer", afterReview, ["implement", "handoff"])
    .addEdge("handoff", END)
    .addEdge("stop", END);
  return graph.compile({ checkpointer });
}
