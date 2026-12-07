import path from "node:path";

import { agentFailure, type WorkflowAgents } from "../agents.js";
import { WorkflowError } from "../errors.js";
import { diffSince, diffWorktree, snapshot, upstreamSha } from "../git.js";
import { assertUntouched, gitStep } from "../guard.js";
import { log } from "../log.js";
import { clip, writeText } from "../report.js";
import { commandLogs } from "./logs.js";
import type { Update, WorkflowState } from "../state.js";

export function reviewNode(agents: WorkflowAgents): typeof WorkflowState.Node {
  return async (state): Promise<Update> => {
    const before = await gitStep(() => snapshot(state.worktree));
    const upstream = await gitStep(() => upstreamSha(state.worktree));
    const label = state.fixUsed && state.phase !== "fix" ? "review-final" : "review";
    const prompt = [
      "## Tasks",
      "",
      JSON.stringify(state.tasks, null, 2),
      "",
      "## Diff against the feature branch",
      "",
      clip(await gitStep(() => diffSince(state.worktree, state.feature))),
      "",
      "## Uncommitted diff",
      "",
      clip(await gitStep(() => diffWorktree(state.worktree))),
      "",
      "## Command logs",
      "",
      await commandLogs(state.runDir),
    ].join("\n");
    let review;
    let failure: unknown;
    let update: Update | undefined;
    try {
      review = await agents.review({
        worktree: state.worktree,
        runDir: state.runDir,
        feature: state.feature,
        tasks: state.tasks,
        prompt,
        label,
      });
      await writeText(path.join(state.runDir, `${label}.json`), `${JSON.stringify(review, null, 2)}\n`);
      await writeText(path.join(state.runDir, "review.json"), `${JSON.stringify(review, null, 2)}\n`);
      const blockers = review.findings.filter((finding) => finding.severity === "blocker");
      if (blockers.length > 0 && !state.fixUsed) {
        log("Review found blockers. Running one fix pass.");
        update = {
          review,
          phase: "fix",
          fixUsed: true,
          attempt: 0,
          feedback: "",
          failure: "",
          gateOk: false,
        };
      } else {
        update = { review, phase: "tasks", failure: "" };
      }
    } catch (error) {
      failure = error instanceof WorkflowError ? error : agentFailure("Reviewer", error);
    } finally {
      await assertUntouched(state.worktree, before, upstream, "Reviewer");
    }
    if (failure) throw failure;
    if (!update) throw new WorkflowError("Reviewer did not return a review.", 3);
    return update;
  };
}
