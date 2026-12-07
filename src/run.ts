import { mkdir } from "node:fs/promises";
import path from "node:path";

import { SqliteSaver } from "@langchain/langgraph-checkpoint-sqlite";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";

import { createCursorAgents, type WorkflowAgents } from "./agents.js";
import { WorkflowError } from "./errors.js";
import { GitError, resolveRepo } from "./git.js";
import { compileWorkflow } from "./graph.js";
import { writeHandoff } from "./report.js";
import type { State } from "./state.js";

export type RunOptions = {
  repo: string;
  base: string;
  feature: string;
  requirements: string;
  model: string;
  runId: string;
  testCommand?: string;
  lintCommand?: string;
  typecheckCommand?: string;
  auditCommand?: string;
  allowExtraPaths?: boolean;
  resume?: boolean;
};

const RECURSION_LIMIT = 250;

export async function executeRun(
  options: RunOptions,
  agents: WorkflowAgents,
  checkpointer: BaseCheckpointSaver,
): Promise<State> {
  const graph = compileWorkflow(agents, checkpointer);
  const config = {
    configurable: { thread_id: options.runId },
    recursionLimit: RECURSION_LIMIT,
  };
  try {
    if (!options.resume && (await checkpointExists(graph, config))) {
      throw new WorkflowError(
        `Run ${options.runId} already has a checkpoint. Pass --resume to continue it.`,
        3,
      );
    }
    const result = options.resume
      ? await resume(graph, config, options.runId)
      : await graph.invoke(inputOf(options), config);
    if (result.status === "failed") {
      throw new WorkflowError(result.failure || "Run failed.", 3);
    }
    return result;
  } catch (error) {
    await writeFailureHandoff(graph, config, error);
    throw error;
  }
}

export async function orchestrate(options: RunOptions): Promise<void> {
  const apiKey = process.env.CURSOR_API_KEY?.trim() ?? "";
  if (!apiKey) {
    throw new WorkflowError("Set CURSOR_API_KEY to a Cursor user or service-account key.", 1);
  }
  if (!options.model.trim()) {
    throw new WorkflowError("Set --model to a Cursor model id. composer-2.5 is the usual default.", 1);
  }
  let repo: string;
  try {
    repo = await resolveRepo(options.repo);
  } catch (error) {
    if (error instanceof GitError) throw new WorkflowError(error.message, 1);
    throw error;
  }
  const runDir = path.join(repo, ".agent-runs", options.runId);
  await mkdir(runDir, { recursive: true });
  const checkpointer = SqliteSaver.fromConnString(path.join(runDir, "checkpoints.sqlite"));
  try {
    await executeRun({ ...options, repo }, createCursorAgents(options.model, apiKey), checkpointer);
  } finally {
    checkpointer.db.close();
  }
}

async function checkpointExists(
  graph: ReturnType<typeof compileWorkflow>,
  config: { configurable: { thread_id: string } },
): Promise<boolean> {
  try {
    const existing = await graph.getState(config);
    return Boolean(existing.values.runId);
  } catch {
    return false;
  }
}

async function resume(
  graph: ReturnType<typeof compileWorkflow>,
  config: { configurable: { thread_id: string }; recursionLimit: number },
  runId: string,
): Promise<State> {
  const existing = await graph.getState(config);
  if (!existing.next.length) {
    throw new WorkflowError(`Run ${runId} has no pending step to resume.`, 1);
  }
  return graph.invoke(null, config);
}

function inputOf(options: RunOptions) {
  return {
    repo: options.repo,
    base: options.base,
    feature: options.feature,
    requirements: options.requirements,
    model: options.model,
    runId: options.runId,
    testCommand: options.testCommand ?? "",
    lintCommand: options.lintCommand ?? "",
    typecheckCommand: options.typecheckCommand ?? "",
    auditCommand: options.auditCommand ?? "npm audit --json",
    allowExtraPaths: options.allowExtraPaths === true,
  };
}

async function writeFailureHandoff(
  graph: ReturnType<typeof compileWorkflow>,
  config: { configurable: { thread_id: string } },
  error: unknown,
): Promise<void> {
  try {
    const snapshot = await graph.getState(config);
    const values = snapshot.values;
    if (!values.runDir || values.status !== "running") return;
    const message = error instanceof Error ? error.message : String(error);
    await writeHandoff(values, "failed", message);
  } catch {
    // The worktree may not exist yet.
  }
}
