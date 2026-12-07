import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { tail } from "../report.js";

export async function commandLogs(runDir: string): Promise<string> {
  const root = path.join(runDir, "tasks");
  let entries: string[] = [];
  try {
    entries = await walkLogs(root);
  } catch {
    return "No command logs.";
  }
  if (entries.length === 0) return "No command logs.";
  const parts: string[] = [];
  for (const file of entries) {
    const body = await readFile(file, "utf8");
    parts.push(`### ${path.relative(runDir, file)}`, "", tail(body), "");
  }
  return parts.join("\n");
}

async function walkLogs(dir: string): Promise<string[]> {
  const found: string[] = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...(await walkLogs(full)));
    else if (entry.name.endsWith(".log")) found.push(full);
  }
  return found.sort();
}
