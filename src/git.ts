import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { access, readFile, mkdir, appendFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const ALLOWED = new Set([
  "status",
  "rev-parse",
  "branch",
  "worktree",
  "diff",
  "add",
  "commit",
  "reset",
  "restore",
  "clean",
  "log",
  "show",
  "show-ref",
]);

export class GitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GitError";
  }
}

export async function git(cwd: string, args: string[]): Promise<string> {
  const command = args[0];
  if (!command || !ALLOWED.has(command)) {
    throw new GitError(`Refusing git command: git ${args.join(" ")}`);
  }
  try {
    const { stdout } = await execFileAsync("git", args, {
      cwd,
      encoding: "utf8",
      maxBuffer: 20 * 1024 * 1024,
    });
    return stdout;
  } catch (error) {
    const err = error as NodeJS.ErrnoException & { stderr?: string; stdout?: string };
    const detail = (err.stderr || err.stdout || err.message || "git failed").toString().trim();
    throw new GitError(detail);
  }
}

export async function resolveRepo(input: string): Promise<string> {
  const cwd = path.resolve(input);
  try {
    await access(cwd);
  } catch {
    throw new GitError(`Repository path does not exist: ${cwd}`);
  }
  return (await git(cwd, ["rev-parse", "--show-toplevel"])).trim();
}

export async function branchExists(repo: string, name: string): Promise<boolean> {
  try {
    await git(repo, ["show-ref", "--verify", "--quiet", `refs/heads/${name}`]);
    return true;
  } catch {
    return false;
  }
}

export async function commitExists(repo: string, name: string): Promise<boolean> {
  try {
    await git(repo, ["rev-parse", "--verify", "--quiet", `${name}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

export async function ensureFeatureBranch(
  repo: string,
  feature: string,
  base: string,
): Promise<"created" | "exists"> {
  if (!(await commitExists(repo, base))) {
    throw new GitError(`Base ${base} is not a commit in ${repo}.`);
  }
  if (await branchExists(repo, feature)) return "exists";
  await git(repo, ["branch", feature, base]);
  return "created";
}

export async function addWorktree(
  repo: string,
  worktree: string,
  branch: string,
  startPoint: string,
): Promise<void> {
  await git(repo, ["worktree", "add", "-b", branch, worktree, startPoint]);
}

export type Snapshot = { head: string; porcelain: string };

export async function snapshot(cwd: string): Promise<Snapshot> {
  const head = (await git(cwd, ["rev-parse", "HEAD"])).trim();
  const porcelain = await git(cwd, ["status", "--porcelain=v1", "-uall"]);
  return { head, porcelain };
}

export function parsePorcelain(porcelain: string): string[] {
  const files: string[] = [];
  for (const line of porcelain.split("\n")) {
    if (line.length < 4) continue;
    const body = line.slice(3);
    const parts = body.split(" -> ");
    if (parts.length === 2) {
      files.push(unquote(parts[0]), unquote(parts[1]));
    } else {
      files.push(unquote(body));
    }
  }
  return files;
}

export async function fingerprint(cwd: string): Promise<Map<string, string>> {
  const files = parsePorcelain(await git(cwd, ["status", "--porcelain=v1", "-uall"]));
  const hashes = new Map<string, string>();
  for (const file of files) {
    try {
      const bytes = await readFile(path.join(cwd, file));
      hashes.set(file, createHash("sha256").update(bytes).digest("hex"));
    } catch {
      hashes.set(file, "missing");
    }
  }
  return hashes;
}

export function changedSince(before: Map<string, string>, after: Map<string, string>): string[] {
  const changed = new Set<string>();
  for (const [file, hash] of after) {
    if (before.get(file) !== hash) changed.add(file);
  }
  for (const file of before.keys()) {
    if (!after.has(file)) changed.add(file);
  }
  return [...changed];
}

export async function commitAll(cwd: string, message: string): Promise<string> {
  await git(cwd, ["add", "-A"]);
  const staged = await git(cwd, ["diff", "--cached", "--name-only"]);
  if (!staged.trim()) {
    throw new GitError("Nothing to commit.");
  }
  await git(cwd, ["commit", "-m", message]);
  return (await git(cwd, ["rev-parse", "HEAD"])).trim();
}

export async function resetSoft(cwd: string, head: string): Promise<void> {
  await git(cwd, ["reset", "--soft", head]);
}

export async function restoreClean(cwd: string, head: string): Promise<void> {
  await git(cwd, ["reset", "--hard", head]);
  await git(cwd, ["clean", "-fd"]);
}

export async function fileAtRev(cwd: string, rev: string, file: string): Promise<string | null> {
  try {
    return await git(cwd, ["show", `${rev}:${file}`]);
  } catch {
    return null;
  }
}

export async function restorePaths(cwd: string, files: string[]): Promise<void> {
  for (const file of files) {
    try {
      await git(cwd, ["restore", "--source=HEAD", "--worktree", "--staged", "--", file]);
    } catch {
      // The path is not in HEAD. The clean below removes it when it is untracked.
    }
    try {
      await git(cwd, ["clean", "-f", "--", file]);
    } catch {
      // The path is already gone, or clean refused it.
    }
  }
}

export async function ignoreAgentRuns(repo: string): Promise<void> {
  const relative = (await git(repo, ["rev-parse", "--git-path", "info/exclude"])).trim();
  const excludePath = path.isAbsolute(relative) ? relative : path.join(repo, relative);
  const line = ".agent-runs/";
  let current = "";
  try {
    current = await readFile(excludePath, "utf8");
  } catch {
    await mkdir(path.dirname(excludePath), { recursive: true });
  }
  if (current.split("\n").some((entry) => entry.trim() === line)) return;
  const prefix = current.length === 0 || current.endsWith("\n") ? "" : "\n";
  await appendFile(excludePath, `${prefix}${line}\n`);
}

export async function commitsSince(cwd: string, from: string): Promise<string> {
  return (await git(cwd, ["log", "--oneline", `${from}..HEAD`])).trim();
}

export async function diffSince(cwd: string, from: string): Promise<string> {
  return git(cwd, ["diff", `${from}...HEAD`]);
}

export async function diffWorktree(cwd: string): Promise<string> {
  return git(cwd, ["diff", "HEAD"]);
}

export async function upstreamSha(cwd: string): Promise<string | null> {
  try {
    return (await git(cwd, ["rev-parse", "@{u}"])).trim();
  } catch {
    return null;
  }
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  }
  return trimmed;
}
