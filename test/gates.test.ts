import assert from "node:assert/strict";
import test from "node:test";

import { renderHandoff } from "../dist/handoff.js";
import { featureSlug, taskBranchName } from "../dist/names.js";
import { parsePorcelain } from "../dist/git.js";
import { parseReview, parseTaskList, partitionOutsideScope, pathsOutsideScope, withTypecheckScope } from "../dist/schemas.js";

test("parses a fenced task list in dependency order", () => {
  const text = [
    "Plan:",
    "```json",
    JSON.stringify({
      tasks: [
        {
          id: "T2",
          title: "Delete a note",
          dependsOn: ["T1"],
          scope: ["notes.js"],
          acceptance: ["missing id exits non-zero"],
          outOfScope: [],
        },
        {
          id: "T1",
          title: "Add and list",
          dependsOn: [],
          scope: ["src"],
          acceptance: ["list prints id and text"],
        },
      ],
    }),
    "```",
  ].join("\n");

  const tasks = parseTaskList(text);
  assert.deepEqual(
    tasks.map((task) => task.id),
    ["T1", "T2"],
  );
  assert.deepEqual(pathsOutsideScope(["src/a.js", "notes.js", "src/a.js"], ["src"]), ["notes.js"]);
});

test("scope globs match nested and same-directory files", () => {
  const scope = [
    "client/src/**/*.test.ts",
    "client/src/**/*.test.tsx",
    "server/src/**/*.test.ts",
    "server/src/**/account*.ts",
  ];
  assert.deepEqual(
    pathsOutsideScope(
      [
        "client/src/bootstrap.test.tsx",
        "client/src/nested/app.test.ts",
        "server/src/bootstrap.test.ts",
        "server/src/account.ts",
        "server/src/schema/accountSchema.ts",
        "client/src/App.tsx",
        "server/src/app.ts",
      ],
      scope,
    ),
    ["client/src/App.tsx", "server/src/app.ts"],
  );
});

test("adds a root tsconfig when tsc has no project flag", () => {
  const tasks = [
    {
      id: "T1",
      title: "Bootstrap",
      dependsOn: [],
      scope: ["package.json"],
      acceptance: ["npm test exits 0"],
      outOfScope: [],
    },
    {
      id: "T2",
      title: "Next",
      dependsOn: ["T1"],
      scope: ["src"],
      acceptance: ["ok"],
      outOfScope: [],
    },
  ];
  const next = withTypecheckScope(tasks, "npx tsc --noEmit");
  assert.deepEqual(next[0].scope, ["package.json", "tsconfig.json"]);
  assert.deepEqual(next[0].acceptance, ["npm test exits 0", "npx tsc --noEmit exits 0"]);
  assert.deepEqual(next[1], tasks[1]);

  assert.equal(withTypecheckScope(tasks, "npx tsc --noEmit -p server"), tasks);
  assert.equal(withTypecheckScope(tasks, 'npx tsc --noEmit --project "client"'), tasks);
  assert.equal(withTypecheckScope(tasks, "npm test"), tasks);
  const already = withTypecheckScope(
    [{ ...tasks[0], scope: ["tsconfig.json"] }],
    "npx tsc --noEmit",
  );
  assert.deepEqual(already[0].scope, ["tsconfig.json"]);
});

test("keeps install manifests and blocks other out-of-scope paths", () => {
  const split = partitionOutsideScope([
    "server/package.json",
    "package-lock.json",
    "node_modules/express/package.json",
    "server/src/app.ts",
    "client/yarn.lock",
  ]);
  assert.deepEqual(split.manifests, ["client/yarn.lock", "package-lock.json", "server/package.json"]);
  assert.deepEqual(split.blocked, ["node_modules/express/package.json", "server/src/app.ts"]);
});

test("rejects a dependency cycle and a duplicate id", () => {
  const cycle = {
    tasks: [
      { id: "T1", title: "One", dependsOn: ["T2"], scope: ["a"], acceptance: ["ok"] },
      { id: "T2", title: "Two", dependsOn: ["T1"], scope: ["b"], acceptance: ["ok"] },
    ],
  };
  assert.throws(() => parseTaskList(JSON.stringify(cycle)), /cycle/);

  const duplicate = {
    tasks: [
      { id: "T1", title: "One", scope: ["a"], acceptance: ["ok"] },
      { id: "T1", title: "Again", scope: ["a"], acceptance: ["ok"] },
    ],
  };
  assert.throws(() => parseTaskList(JSON.stringify(duplicate)), /Duplicate task id T1/);
});

test("parses a review and names the human merge", () => {
  const review = parseReview(
    '```json\n{"verdict":"ready_for_human","findings":[],"residualRisk":"Check the delete path."}\n```',
  );
  assert.equal(review.verdict, "ready_for_human");

  const handoff = renderHandoff({
    status: "finished",
    repo: "/tmp/notes",
    base: "main",
    feature: "feature/notes-v1",
    featureCreated: true,
    taskBranch: taskBranchName("feature/notes-v1", "run"),
    worktree: "/tmp/notes/.agent-runs/run/worktree",
    runDir: "/tmp/notes/.agent-runs/run",
    commits: "abc1234 T1: Add and list",
    tasks: [{ id: "T1", title: "Add and list", commit: "abc1234fff", attempts: 1, testExit: 0 }],
    review,
    testCommand: "npm test",
  });
  assert.match(handoff, /does not push or merge/);
  assert.match(handoff, /git merge --ff-only agent\/feature-notes-v1\/run/);
  assert.equal(featureSlug("feature/notes-v1"), "feature-notes-v1");
});

test("reads rename entries from porcelain status", () => {
  const files = parsePorcelain('R  old.ts -> new.ts\n?? "notes file.js"\n');
  assert.deepEqual(files, ["old.ts", "new.ts", "notes file.js"]);
});
