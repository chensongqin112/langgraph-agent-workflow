import { StateSchema } from "@langchain/langgraph";
import { z } from "zod";

import { reviewSchema, taskSchema } from "./schemas.js";

const reportSchema = z.object({
  id: z.string(),
  title: z.string(),
  commit: z.string().optional(),
  testExit: z.number().optional(),
  lintExit: z.number().optional(),
  typecheckExit: z.number().optional(),
  attempts: z.number(),
});

export const WorkflowState = new StateSchema({
  repo: z.string(),
  base: z.string(),
  feature: z.string(),
  requirements: z.string(),
  model: z.string().default(""),
  runId: z.string(),
  testCommand: z.string().default(""),
  lintCommand: z.string().default(""),
  typecheckCommand: z.string().default(""),
  auditCommand: z.string().default("npm audit --json"),
  allowExtraPaths: z.boolean().default(false),
  featureCreated: z.boolean().default(false),
  taskBranch: z.string().default(""),
  worktree: z.string().default(""),
  runDir: z.string().default(""),
  tasks: z.array(taskSchema).default(() => []),
  taskIndex: z.number().default(0),
  attempt: z.number().default(0),
  feedback: z.string().default(""),
  phase: z.enum(["tasks", "fix", "after-fix"]).default("tasks"),
  fixUsed: z.boolean().default(false),
  changedPaths: z.array(z.string()).default(() => []),
  gateOk: z.boolean().default(false),
  skipCommit: z.boolean().default(false),
  testExit: z.number().default(-1),
  lintExit: z.number().default(-1),
  typecheckExit: z.number().default(-1),
  failure: z.string().default(""),
  review: reviewSchema.nullable().default(null),
  reports: z.array(reportSchema).default(() => []),
  status: z.enum(["running", "finished", "failed"]).default("running"),
});

export type State = typeof WorkflowState.State;
export type Update = typeof WorkflowState.Update;
