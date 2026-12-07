import { z } from "zod";

export const taskSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  dependsOn: z.array(z.string().min(1)).default([]),
  scope: z.array(z.string().min(1)).default([]),
  acceptance: z.array(z.string().min(1)).min(1),
  outOfScope: z.array(z.string()).default([]),
});

export const taskListSchema = z.object({
  tasks: z.array(taskSchema).min(1),
});

export const findingSchema = z.object({
  severity: z.enum(["blocker", "major", "minor", "nit"]),
  path: z.string(),
  summary: z.string().min(1),
});

export const reviewSchema = z.object({
  verdict: z.enum(["ready_for_human", "changes_requested"]),
  findings: z.array(findingSchema).default([]),
  residualRisk: z.string().min(1),
});

export type Task = z.infer<typeof taskSchema>;
export type TaskList = z.infer<typeof taskListSchema>;
export type Finding = z.infer<typeof findingSchema>;
export type Review = z.infer<typeof reviewSchema>;

export function formatIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
    .join("; ");
}

export function extractJson(text: string): unknown {
  const fences = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((match) =>
    match[1].trim(),
  );
  const candidates = fences.length > 0 ? [...fences].reverse() : [text.trim()];
  const errors: string[] = [];
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate) as unknown;
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) {
    return JSON.parse(text.slice(start, end + 1)) as unknown;
  }
  throw new Error(errors[0] ?? "agent output was empty");
}

export function parseTaskList(text: string): Task[] {
  let value: unknown;
  try {
    value = extractJson(text);
  } catch (error) {
    throw new Error(
      `Planner did not return JSON (${error instanceof Error ? error.message : error}).`,
    );
  }
  const parsed = taskListSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error(`Task list does not match the schema: ${formatIssues(parsed.error)}`);
  }
  return orderTasks(parsed.data.tasks);
}

export function parseReview(text: string): Review {
  let value: unknown;
  try {
    value = extractJson(text);
  } catch (error) {
    throw new Error(
      `Reviewer did not return JSON (${error instanceof Error ? error.message : error}).`,
    );
  }
  const parsed = reviewSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error(`Review does not match the schema: ${formatIssues(parsed.error)}`);
  }
  return parsed.data;
}

export function orderTasks(tasks: Task[]): Task[] {
  const byId = new Map<string, Task>();
  for (const task of tasks) {
    if (byId.has(task.id)) {
      throw new Error(`Duplicate task id ${task.id}.`);
    }
    byId.set(task.id, task);
  }
  for (const task of tasks) {
    for (const dep of task.dependsOn) {
      if (!byId.has(dep)) {
        throw new Error(`Task ${task.id} depends on unknown task ${dep}.`);
      }
    }
  }

  const indegree = new Map<string, number>(tasks.map((task) => [task.id, task.dependsOn.length]));
  const children = new Map<string, string[]>();
  for (const task of tasks) {
    for (const dep of task.dependsOn) {
      const next = children.get(dep) ?? [];
      next.push(task.id);
      children.set(dep, next);
    }
  }

  const queue = tasks.filter((task) => task.dependsOn.length === 0).map((task) => task.id);
  const ordered: Task[] = [];
  while (queue.length > 0) {
    const id = queue.shift();
    if (!id) break;
    const task = byId.get(id);
    if (!task) break;
    ordered.push(task);
    for (const child of children.get(id) ?? []) {
      const next = (indegree.get(child) ?? 0) - 1;
      indegree.set(child, next);
      if (next === 0) queue.push(child);
    }
  }
  if (ordered.length !== tasks.length) {
    throw new Error("Task dependencies contain a cycle.");
  }
  return ordered;
}

const INSTALL_MANIFESTS = new Set([
  "package.json",
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lock",
  "bun.lockb",
]);

export function withTypecheckScope(tasks: Task[], typecheckCommand: string | undefined): Task[] {
  if (!typecheckCommand || tasks.length === 0 || !tscNeedsRootConfig(typecheckCommand)) return tasks;
  const first = tasks[0];
  if (!first || isInScope("tsconfig.json", first.scope)) return tasks;
  const acceptance = first.acceptance.some((item) => item.includes(typecheckCommand))
    ? first.acceptance
    : [...first.acceptance, `${typecheckCommand} exits 0`];
  return [{ ...first, scope: [...first.scope, "tsconfig.json"], acceptance }, ...tasks.slice(1)];
}

export function tscNeedsRootConfig(command: string): boolean {
  return splitCommand(command).some((segment) => {
    const tokens = tokenize(segment);
    const index = tokens.findIndex((token) => /(^|\/)tsc$/.test(token));
    if (index < 0) return false;
    return !tokens.slice(index + 1).some((arg) => arg === "-p" || arg === "--project" || arg.startsWith("--project="));
  });
}

function splitCommand(command: string): string[] {
  return command.split(/\s*(?:&&|\|\||;|\n)\s*/).filter((segment) => segment.length > 0);
}

function tokenize(command: string): string[] {
  return [...command.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map(
    (match) => match[1] ?? match[2] ?? match[3] ?? "",
  );
}

export function pathsOutsideScope(files: string[], scope: string[]): string[] {
  return [...new Set(files)]
    .filter((file) => !isInScope(file, scope))
    .sort();
}

export function isInstallManifest(file: string): boolean {
  const normalized = normalizePath(file);
  if (normalized.split("/").includes("node_modules")) return false;
  const base = normalized.split("/").pop() ?? "";
  return INSTALL_MANIFESTS.has(base);
}

export function partitionOutsideScope(files: string[]): { manifests: string[]; blocked: string[] } {
  const manifests: string[] = [];
  const blocked: string[] = [];
  for (const file of [...new Set(files)].sort()) {
    if (isInstallManifest(file)) manifests.push(file);
    else blocked.push(file);
  }
  return { manifests, blocked };
}

export function isInScope(file: string, scope: string[]): boolean {
  const normalized = normalizePath(file);
  return scope.some((entry) => {
    const hint = normalizePath(entry).replace(/\/$/, "");
    if (isGlob(hint)) return matchGlob(normalized, hint);
    return normalized === hint || normalized.startsWith(`${hint}/`);
  });
}

function isGlob(entry: string): boolean {
  return /[*?]/.test(entry);
}

function matchGlob(file: string, pattern: string): boolean {
  return matchParts(splitPath(file), splitPath(pattern));
}

function splitPath(file: string): string[] {
  return file.split("/").filter((part) => part.length > 0);
}

function matchParts(file: string[], pattern: string[]): boolean {
  if (pattern.length === 0) return file.length === 0;
  const [head, ...rest] = pattern;
  if (head === "**") {
    if (rest.length === 0) return true;
    for (let skip = 0; skip <= file.length; skip += 1) {
      if (matchParts(file.slice(skip), rest)) return true;
    }
    return false;
  }
  if (file.length === 0 || !matchSegment(file[0] ?? "", head)) return false;
  return matchParts(file.slice(1), rest);
}

function matchSegment(text: string, pattern: string): boolean {
  let source = "^";
  for (const char of pattern) {
    if (char === "*") source += "[^/]*";
    else if (char === "?") source += "[^/]";
    else source += char.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`${source}$`).test(text);
}

function normalizePath(file: string): string {
  return file.replace(/\\/g, "/").replace(/^\.\//, "");
}
