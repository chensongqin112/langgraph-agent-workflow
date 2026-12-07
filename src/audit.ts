const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
] as const;

const BLOCKING_SEVERITIES = new Set(["high", "critical"]);

type PackageJson = Partial<Record<(typeof DEPENDENCY_FIELDS)[number], Record<string, string>>>;

type Advisory = {
  severity?: string;
  isDirect?: boolean;
};

export type AuditClassification = {
  blocking: string[];
  residual: string[];
};

export function directDependencyNames(text: string): Set<string> {
  let value: PackageJson;
  try {
    value = JSON.parse(text) as PackageJson;
  } catch {
    return new Set();
  }
  const names = new Set<string>();
  for (const field of DEPENDENCY_FIELDS) {
    const group = value[field];
    if (!group || typeof group !== "object") continue;
    for (const name of Object.keys(group)) names.add(name);
  }
  return names;
}

export function addedDirectDependencies(
  before: Map<string, string>,
  after: Map<string, string>,
): string[] {
  const added = new Set<string>();
  for (const [file, text] of after) {
    const previous = directDependencyNames(before.get(file) ?? "");
    for (const name of directDependencyNames(text)) {
      if (!previous.has(name)) added.add(name);
    }
  }
  return [...added].sort();
}

export function classifyAudit(stdout: string, added: string[]): AuditClassification {
  const addedSet = new Set(added);
  let vulnerabilities: Record<string, Advisory> | undefined;
  try {
    const parsed = JSON.parse(stdout) as { vulnerabilities?: Record<string, Advisory> };
    vulnerabilities = parsed.vulnerabilities ?? {};
  } catch {
    if (added.length > 0) {
      return {
        blocking: [`Dependency audit did not return JSON after adding ${added.join(", ")}.`],
        residual: [],
      };
    }
    return { blocking: [], residual: ["Dependency audit did not return JSON."] };
  }

  const blocking: string[] = [];
  const residual: string[] = [];
  for (const [name, advisory] of Object.entries(vulnerabilities)) {
    const severity = (advisory.severity ?? "").toLowerCase();
    if (!severity) continue;
    const kind = advisory.isDirect ? "direct" : "transitive";
    const line = `${name} ${severity} ${kind}`;
    if (addedSet.has(name) && BLOCKING_SEVERITIES.has(severity)) blocking.push(line);
    else residual.push(line);
  }
  return { blocking: blocking.sort(), residual: residual.sort() };
}
