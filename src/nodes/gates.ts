import { readFile } from "node:fs/promises";
import path from "node:path";

import { addedDirectDependencies, classifyAudit } from "../audit.js";
import { fileAtRev, restorePaths } from "../git.js";
import { gitStep } from "../guard.js";
import { log } from "../log.js";
import { tail, writeText } from "../report.js";
import { isInstallManifest, partitionOutsideScope, pathsOutsideScope } from "../schemas.js";
import { runCommand } from "../shell.js";
import type { Update, WorkflowState } from "../state.js";
import { activeTask } from "./task.js";

export const gates: typeof WorkflowState.Node = async (state): Promise<Update> => {
  const task = activeTask(state);
  const scope = task.scope;
  const changed = state.changedPaths;
  const attempt = state.attempt;
  let feedback = "";

  if (changed.length === 0 && attempt === 1) {
    return fail(`Task ${task.id} did not change any files.`);
  }

  if (changed.length > 0 && !state.allowExtraPaths) {
    const outside = pathsOutsideScope(changed, scope);
    const { manifests, blocked } = partitionOutsideScope(outside);
    if (manifests.length > 0) {
      log(
        `Task ${task.id} updated install manifests outside its scope: ${manifests.join(", ")}. Keeping them.`,
      );
    }
    if (blocked.length > 0) {
      await gitStep(() => restorePaths(state.worktree, blocked));
      feedback = scopeFeedback(blocked);
      if (attempt === 1) {
        log(`Task ${task.id} changed paths outside its scope. Reverted them and retrying once.`);
        return retry(feedback);
      }
      return fail(`Task ${task.id} changed paths outside its scope: ${blocked.join(", ")}`);
    }
  }

  let testExit = -1;
  let lintExit = -1;
  let typecheckExit = -1;

  if (state.testCommand) {
    const test = await runCommand(state.worktree, state.testCommand);
    testExit = test.code;
    await writeText(taskFile(state.runDir, task.id, `test-${attempt}.log`), formatCommandLog(test));
    if (test.code !== 0) {
      feedback = commandFeedback("test", test);
      if (attempt === 1) {
        log(`Task ${task.id} tests failed. Retrying once.`);
        return { ...retry(feedback), testExit };
      }
      return { ...fail(`Task ${task.id} tests failed twice. See ${state.runDir}.`), testExit };
    }
  }

  if (state.lintCommand) {
    const lint = await runCommand(state.worktree, state.lintCommand);
    lintExit = lint.code;
    await writeText(taskFile(state.runDir, task.id, `lint-${attempt}.log`), formatCommandLog(lint));
    if (lint.code !== 0) {
      feedback = commandFeedback("lint", lint);
      if (attempt === 1) {
        log(`Task ${task.id} lint failed. Retrying once.`);
        return { ...retry(feedback), testExit, lintExit };
      }
      return { ...fail(`Task ${task.id} lint failed twice. See ${state.runDir}.`), testExit, lintExit };
    }
  }

  if (state.typecheckCommand) {
    const typecheck = await runCommand(state.worktree, state.typecheckCommand);
    typecheckExit = typecheck.code;
    await writeText(
      taskFile(state.runDir, task.id, `typecheck-${attempt}.log`),
      formatCommandLog(typecheck),
    );
    if (typecheck.code !== 0) {
      feedback = commandFeedback("typecheck", typecheck);
      if (attempt === 1) {
        log(`Task ${task.id} typecheck failed. Retrying once.`);
        return { ...retry(feedback), testExit, lintExit, typecheckExit };
      }
      return {
        ...fail(`Task ${task.id} typecheck failed twice. See ${state.runDir}.`),
        testExit,
        lintExit,
        typecheckExit,
      };
    }
  }

  if (state.auditCommand && changed.some((file) => isInstallManifest(file))) {
    const packageFiles = changed.filter((file) => isInstallManifest(file) && file.endsWith("package.json"));
    const beforePackages = new Map<string, string>();
    const afterPackages = new Map<string, string>();
    for (const file of packageFiles) {
      beforePackages.set(file, (await gitStep(() => fileAtRev(state.worktree, "HEAD", file))) ?? "");
      try {
        afterPackages.set(file, await readFile(path.join(state.worktree, file), "utf8"));
      } catch {
        afterPackages.set(file, "");
      }
    }
    const added = addedDirectDependencies(beforePackages, afterPackages);
    const audit = await runCommand(state.worktree, state.auditCommand);
    const classified = classifyAudit(audit.stdout, added);
    await writeText(
      taskFile(state.runDir, task.id, `audit-${attempt}.log`),
      formatAuditLog(audit, classified),
    );
    if (classified.blocking.length > 0) {
      feedback = [
        "A new direct dependency has a high or critical advisory:",
        ...classified.blocking.map((line) => `- ${line}`),
        "",
        "Remove that dependency or choose a version without the advisory.",
      ].join("\n");
      if (attempt === 1) {
        log(`Task ${task.id} dependency audit failed. Retrying once.`);
        return { ...retry(feedback), testExit, lintExit, typecheckExit };
      }
      return {
        ...fail(
          `Task ${task.id} added a direct dependency with a high or critical advisory: ${classified.blocking.join(", ")}`,
        ),
        testExit,
        lintExit,
        typecheckExit,
      };
    }
  }

  if (!state.testCommand) {
    log(`Task ${task.id} was not committed because no test command was set.`);
    return {
      gateOk: true,
      skipCommit: true,
      feedback: "",
      failure: "",
      testExit,
      lintExit,
      typecheckExit,
    };
  }

  return {
    gateOk: true,
    skipCommit: false,
    feedback: "",
    failure: "",
    testExit,
    lintExit,
    typecheckExit,
  };
};

function retry(feedback: string): Update {
  return { gateOk: false, skipCommit: false, feedback, failure: "" };
}

function fail(failure: string): Update {
  return { gateOk: false, skipCommit: false, failure, feedback: "" };
}

function scopeFeedback(blocked: string[]): string {
  return [
    "You changed paths outside this task's scope. Those edits were reverted:",
    ...blocked.map((file) => `- ${file}`),
    "",
    "Change only paths in scope. An install may still update a package manifest or lockfile, such as package.json or package-lock.json, when that file is outside scope. Leave every other outside path unchanged.",
  ].join("\n");
}

function commandFeedback(
  kind: string,
  result: { code: number; stdout: string; stderr: string },
): string {
  return `The ${kind} command failed with exit ${result.code}.\n\n${tail(result.stdout)}\n${tail(result.stderr)}`;
}

function formatCommandLog(result: { code: number; stdout: string; stderr: string }): string {
  return `exit ${result.code}\n\n--- stdout ---\n${result.stdout}\n--- stderr ---\n${result.stderr}`;
}

function formatAuditLog(
  result: { code: number; stdout: string; stderr: string },
  classified: { blocking: string[]; residual: string[] },
): string {
  const blocking = classified.blocking.length
    ? classified.blocking.map((line) => `- ${line}`).join("\n")
    : "None.";
  const residual = classified.residual.length
    ? classified.residual.map((line) => `- ${line}`).join("\n")
    : "None.";
  return `${formatCommandLog(result)}\n\n## Blocking\n\n${blocking}\n\n## Residual\n\n${residual}\n`;
}

function taskFile(runDir: string, taskId: string, name: string): string {
  return path.join(runDir, "tasks", taskId, name);
}
