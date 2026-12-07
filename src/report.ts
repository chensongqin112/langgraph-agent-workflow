import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { commitsSince } from "./git.js";
import { renderHandoff, renderReview, type Handoff, type TaskReport } from "./handoff.js";
import { log } from "./log.js";
import type { State } from "./state.js";

export async function writeText(file: string, text: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, text);
}

export function clip(text: string, max = 80_000): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n...[truncated]\n`;
}

export function tail(text: string, max = 8_000): string {
  if (text.length <= max) return text;
  return `...[truncated]\n${text.slice(-max)}`;
}

export function presentCommand(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

export async function writeHandoff(
  state: State,
  status: Handoff["status"],
  reason?: string,
): Promise<void> {
  if (!state.runDir) return;
  let commits = "";
  if (state.worktree && state.feature) {
    try {
      commits = await commitsSince(state.worktree, state.feature);
    } catch {
      commits = state.reports
        .filter((report) => report.commit)
        .map((report) => `${report.commit?.slice(0, 12)} ${report.id}: ${report.title}`)
        .join("\n");
    }
  }
  const handoff: Handoff = {
    status,
    reason,
    repo: state.repo,
    base: state.base,
    feature: state.feature,
    featureCreated: state.featureCreated,
    taskBranch: state.taskBranch,
    worktree: state.worktree,
    runDir: state.runDir,
    commits,
    tasks: state.reports as TaskReport[],
    review: state.review ?? undefined,
    testCommand: presentCommand(state.testCommand),
    lintCommand: presentCommand(state.lintCommand),
    typecheckCommand: presentCommand(state.typecheckCommand),
    auditCommand: presentCommand(state.auditCommand),
  };
  const file = path.join(state.runDir, "handoff.md");
  await writeText(file, renderHandoff(handoff));
  if (state.review) await writeText(path.join(state.runDir, "review.md"), renderReview(state.review));
  log(`Handoff ${file}`);
}
