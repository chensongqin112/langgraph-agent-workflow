import assert from "node:assert/strict";
import test from "node:test";

import { addedDirectDependencies, classifyAudit, directDependencyNames } from "../dist/audit.js";

test("reads direct dependency names from a package manifest", () => {
  const names = directDependencyNames(
    JSON.stringify({
      dependencies: { express: "^5.0.0" },
      devDependencies: { typescript: "^5.7.0" },
    }),
  );
  assert.deepEqual([...names].sort(), ["express", "typescript"]);
});

test("lists dependency names that a manifest adds", () => {
  const before = new Map([["server/package.json", JSON.stringify({ dependencies: { express: "^5.0.0" } })]]);
  const after = new Map([
    [
      "server/package.json",
      JSON.stringify({ dependencies: { express: "^5.0.0", lodash: "^4.17.21" } }),
    ],
  ]);
  assert.deepEqual(addedDirectDependencies(before, after), ["lodash"]);
});

test("blocks a new direct dependency with a high advisory and keeps transitive findings", () => {
  const report = JSON.stringify({
    vulnerabilities: {
      lodash: { severity: "high", isDirect: true },
      qs: { severity: "critical", isDirect: false },
      debug: { severity: "low", isDirect: true },
    },
  });
  const classified = classifyAudit(report, ["lodash"]);
  assert.deepEqual(classified.blocking, ["lodash high direct"]);
  assert.deepEqual(classified.residual, ["debug low direct", "qs critical transitive"]);
});

test("does not block a high advisory on a package the task did not add", () => {
  const report = JSON.stringify({
    vulnerabilities: { express: { severity: "high", isDirect: true } },
  });
  const classified = classifyAudit(report, []);
  assert.deepEqual(classified.blocking, []);
  assert.deepEqual(classified.residual, ["express high direct"]);
});

test("blocks when an added dependency has no audit JSON", () => {
  const classified = classifyAudit("not json", ["left-pad"]);
  assert.equal(classified.blocking.length, 1);
  assert.match(classified.blocking[0], /left-pad/);
});
