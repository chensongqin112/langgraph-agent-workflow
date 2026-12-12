#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";

import { WorkflowError } from "./errors.js";
import { createRunId } from "./names.js";
import { orchestrate } from "./run.js";

const HELP = `Usage: node dist/cli.js --repo <path> --base <branch> --feature <branch> --requirements <file> [options]

Options:
  --test-command <cmd>       Command the orchestrator runs after each task. A zero exit is required before it commits.
  --lint-command <cmd>       Linter run after tests and before the commit. A non-zero exit is retried once.
  --typecheck-command <cmd>  Typecheck run after lint and before the commit. A non-zero exit is retried once.
  --audit-command <cmd>      Dependency audit run when a manifest or lockfile changes. Default: npm audit --json.
  --model <id>               Cursor model id. Default: composer-2.5 with Fast off. Requires CURSOR_API_KEY.
  --run-id <id>              Checkpoint thread id. Default: a new timestamp id.
  --resume                   Continue a checkpointed run. Requires --repo and --run-id.
  --allow-extra-paths        Allow a task to change files outside its scope.
  --help                     Show this help.

The script creates a worktree on agent/<feature>/<run-id>, commits there when tests pass, and writes <repo>/.agent-runs/<run-id>/handoff.md. It does not push or merge.

Exit codes: 0 finished, 1 the agent did not start, 2 the agent run failed, 3 a gate failed.
`;

function readArgs() {
  return parseArgs({
    options: {
      repo: { type: "string" },
      base: { type: "string" },
      feature: { type: "string" },
      requirements: { type: "string" },
      "test-command": { type: "string" },
      "lint-command": { type: "string" },
      "typecheck-command": { type: "string" },
      "audit-command": { type: "string", default: "npm audit --json" },
      model: { type: "string", default: "composer-2.5" },
      "run-id": { type: "string" },
      resume: { type: "boolean", default: false },
      "allow-extra-paths": { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
    strict: true,
  });
}

async function main(): Promise<void> {
  let values: ReturnType<typeof readArgs>["values"];
  try {
    ({ values } = readArgs());
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n${HELP}`);
    process.exitCode = 1;
    return;
  }

  if (values.help) {
    process.stdout.write(HELP);
    return;
  }

  const repo = values.repo;
  const resume = values.resume === true;
  const runId = values["run-id"] ?? (resume ? "" : createRunId());
  const model = values.model ?? "composer-2.5";
  if (!repo || !runId || (resume && !values["run-id"])) {
    process.stderr.write(`Missing --repo${resume ? " or --run-id" : ""}.\n${HELP}`);
    process.exitCode = 1;
    return;
  }
  if (!resume && (!values.base || !values.feature || !values.requirements)) {
    process.stderr.write(`Missing --base, --feature, or --requirements.\n${HELP}`);
    process.exitCode = 1;
    return;
  }

  try {
    const requirements = values.requirements ? await readFile(values.requirements, "utf8") : "";
    await orchestrate({
      repo,
      base: values.base ?? "",
      feature: values.feature ?? "",
      requirements,
      testCommand: values["test-command"],
      lintCommand: values["lint-command"],
      typecheckCommand: values["typecheck-command"],
      auditCommand: values["audit-command"] ?? "npm audit --json",
      model,
      allowExtraPaths: values["allow-extra-paths"] === true,
      runId,
      resume,
    });
  } catch (error) {
    if (error instanceof WorkflowError) {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = error.exitCode;
      return;
    }
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" && values.requirements) {
      process.stderr.write(`Cannot read requirements: ${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
      return;
    }
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}

void main().then(
  () => process.exit(process.exitCode ?? 0),
  () => process.exit(process.exitCode ?? 1),
);
