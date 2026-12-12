import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { Agent, CursorAgentError, type ModelSelection, type SDKAgent, type ToolName } from "@cursor/sdk";

import { WorkflowError } from "./errors.js";
import { log } from "./log.js";
import { parseReview, parseTaskList, type Review, type Task } from "./schemas.js";

const PROMPTS = fileURLToPath(new URL("../prompts/", import.meta.url));

const READ_ONLY_DENIED: ToolName[] = [
  "shell",
  "edit",
  "delete",
  "mcp",
  "task",
  "applyAgentDiff",
  "generateImage",
  "webSearch",
  "webFetch",
  "askQuestion",
];

const IMPLEMENTER_DENIED: ToolName[] = ["askQuestion", "task"];

// A bare composer-2.5 id is served as the Fast variant. Plus only includes it with Fast off.
function modelSelection(id: string): ModelSelection {
  if (id === "composer-2.5") return { id, params: [{ id: "fast", value: "false" }] };
  return { id };
}

export type PlanContext = {
  worktree: string;
  runDir: string;
  requirements: string;
  testCommand: string;
  lintCommand: string;
  typecheckCommand: string;
};

export type ImplementContext = {
  worktree: string;
  runDir: string;
  task: Task;
  attempt: number;
  feedback: string;
  allowExtraPaths: boolean;
  testCommand: string;
  lintCommand: string;
  typecheckCommand: string;
  auditCommand: string;
};

export type ReviewContext = {
  worktree: string;
  runDir: string;
  feature: string;
  tasks: Task[];
  prompt: string;
  label: string;
};

export type WorkflowAgents = {
  plan(context: PlanContext): Promise<Task[]>;
  implement(context: ImplementContext): Promise<string>;
  review(context: ReviewContext): Promise<Review>;
};

export function createCursorAgents(modelId: string, apiKey: string): WorkflowAgents {
  return {
    async plan(context) {
      const instructions = await readFile(path.join(PROMPTS, "planner.md"), "utf8");
      const prompt = [
        instructions,
        "",
        ...commandLines(context),
        "",
        "## Requirements",
        "",
        context.requirements,
        "",
      ].join("\n");
      const result = await runCursor({
        role: "planner",
        runLabel: path.basename(context.runDir),
        cwd: context.worktree,
        model: modelId,
        apiKey,
        prompt,
        sandbox: false,
        autoReview: false,
        readOnly: true,
      });
      let tasks: Task[];
      try {
        tasks = parseTaskList(result.text);
      } catch (error) {
        throw new WorkflowError(messageOf(error), 3);
      }
      await writeText(
        path.join(context.runDir, "planner.md"),
        transcript(result, prompt),
      );
      log("Planner returned a task list.");
      return tasks;
    },

    async implement(context) {
      const instructions = await readFile(path.join(PROMPTS, "implementer.md"), "utf8");
      const lines = [
        instructions,
        "",
        ...(context.testCommand
          ? commandLines(context)
          : ["No test command was configured. Do not commit.", ...commandLines(context)]),
      ];
      if (context.auditCommand) {
        lines.push(
          `Dependency audit: ${context.auditCommand}. A new direct dependency with a high or critical advisory fails the task.`,
        );
      }
      if (context.allowExtraPaths) {
        lines.push("This task may change paths outside its scope.");
      }
      lines.push("", "## Task", "", JSON.stringify(context.task, null, 2));
      if (context.feedback) lines.push("", "## Previous attempt failed", "", context.feedback);
      const prompt = lines.join("\n");
      const result = await runCursor({
        role: "implementer",
        runLabel: `${path.basename(context.runDir)} ${context.task.id}`,
        cwd: context.worktree,
        model: modelId,
        apiKey,
        prompt,
        sandbox: false,
        autoReview: true,
        readOnly: false,
      });
      await writeText(
        path.join(context.runDir, "tasks", context.task.id, `attempt-${context.attempt}.md`),
        transcript(result, prompt),
      );
      log(`Implementer finished ${context.task.id} attempt ${context.attempt}.`);
      return result.text;
    },

    async review(context) {
      const instructions = await readFile(path.join(PROMPTS, "reviewer.md"), "utf8");
      const prompt = `${instructions}\n\n${context.prompt}`;
      const result = await runCursor({
        role: "reviewer",
        runLabel: path.basename(context.runDir),
        cwd: context.worktree,
        model: modelId,
        apiKey,
        prompt,
        sandbox: false,
        autoReview: false,
        readOnly: true,
      });
      let review: Review;
      try {
        review = parseReview(result.text);
      } catch (error) {
        throw new WorkflowError(messageOf(error), 3);
      }
      await writeText(
        path.join(context.runDir, `${context.label}.transcript.md`),
        transcript(result, prompt),
      );
      log(`Reviewer verdict ${review.verdict}.`);
      return review;
    },
  };
}

type CursorRun = {
  text: string;
  agentId: string;
  runId: string;
};

async function runCursor(options: {
  role: "planner" | "implementer" | "reviewer";
  runLabel: string;
  cwd: string;
  model: string;
  apiKey: string;
  prompt: string;
  sandbox: boolean;
  autoReview: boolean;
  readOnly: boolean;
}): Promise<CursorRun> {
  let agent: SDKAgent | undefined;
  try {
    agent = await Agent.create({
      apiKey: options.apiKey,
      name: `${options.role} ${options.runLabel}`,
      model: modelSelection(options.model),
      mode: "agent",
      disallowedTools: options.readOnly ? READ_ONLY_DENIED : IMPLEMENTER_DENIED,
      local: {
        cwd: options.cwd,
        settingSources: ["project"],
        sandboxOptions: { enabled: options.sandbox },
        autoReview: options.autoReview,
      },
    });
    const run = await agent.send(options.prompt);
    log(`${options.role} agent ${agent.agentId} run ${run.id}`);
    const result = await run.wait();
    if (result.status !== "finished") {
      const detail = result.error?.message ?? "no error message";
      throw new WorkflowError(
        `${options.role} run ${run.id} ended with status ${result.status}: ${detail}`,
        2,
      );
    }
    return { text: result.result ?? "", agentId: agent.agentId, runId: run.id };
  } catch (error) {
    if (error instanceof WorkflowError) throw error;
    if (error instanceof CursorAgentError) {
      throw new WorkflowError(
        `${options.role} did not start: ${error.message} (retryable=${error.isRetryable})`,
        1,
      );
    }
    throw error;
  } finally {
    if (agent) await agent[Symbol.asyncDispose]();
  }
}

function commandLines(options: {
  testCommand?: string;
  lintCommand?: string;
  typecheckCommand?: string;
}): string[] {
  const lines: string[] = [];
  if (options.testCommand) lines.push(`Test command: ${options.testCommand}`);
  if (options.lintCommand) lines.push(`Lint command: ${options.lintCommand}`);
  if (options.typecheckCommand) lines.push(`Typecheck command: ${options.typecheckCommand}`);
  return lines;
}

function transcript(result: CursorRun, prompt: string): string {
  return `# ${result.agentId}\n\nRun: ${result.runId}\n\n## Prompt\n\n${prompt}\n\n## Result\n\n${result.text}\n`;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function writeText(file: string, text: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, text);
}

export function agentFailure(role: string, error: unknown): WorkflowError {
  if (error instanceof WorkflowError) return error;
  return new WorkflowError(`${role} run failed: ${messageOf(error)}`, 2);
}
