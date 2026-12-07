import { randomBytes } from "node:crypto";

import { WorkflowError } from "./errors.js";

export function createRunId(now = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  const stamp = [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join("");
  const clock = [pad(now.getHours()), pad(now.getMinutes()), pad(now.getSeconds())].join("");
  return `${stamp}-${clock}-${randomBytes(2).toString("hex")}`;
}

export function featureSlug(feature: string): string {
  const slug = feature
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!slug) {
    throw new WorkflowError("Feature branch name produced an empty slug.", 3);
  }
  return slug;
}

export function taskBranchName(feature: string, runId: string): string {
  return `agent/${featureSlug(feature)}/${runId}`;
}
