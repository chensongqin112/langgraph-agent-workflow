# LangGraph agent workflow

Local orchestrator for a git repository. A LangGraph state graph turns a requirements file into a task branch. A Cursor planner agent returns a task list, a Cursor implementer edits one task at a time, and a Cursor reviewer returns a preliminary review. You do the final review and merge into the feature branch.

The graph is the orchestrator. Cursor agents plan, edit, and review. Git, tests, lint, typecheck, audit, and commits are ordinary TypeScript nodes. The script does not push or merge.

## Build

```bash
npm install
npm test
npm run build
```

## Run

```bash
export CURSOR_API_KEY="cursor_..."
node dist/cli.js \
  --repo ~/src/notes \
  --base main \
  --feature feature/notes-v1 \
  --requirements ~/src/notes-requirements.md \
  --model composer-2.5 \
  --test-command "npm test" \
  --lint-command "npm run lint" \
  --typecheck-command "npx tsc --noEmit" \
  --audit-command "npm audit --json"
```

`--repo` must already be a git repository. `--model` defaults to `composer-2.5` with Fast off, which is the Composer setting Plus includes. Any other model id is passed through unchanged.

What the script does:

1. Creates `--feature` from `--base` when that local branch does not exist.
2. Adds a worktree at `<repo>/.agent-runs/<run-id>/worktree` on `agent/<feature-slug>/<run-id>`.
3. Runs a read-only Cursor planner. It returns a JSON task list. A dirty worktree aborts the run.
4. Runs a new Cursor implementer for each task. Sandbox is off so the repo toolchain works. Auto-review is on. Questions and subagents are denied.
5. After each task the graph runs `--test-command`, then lint, typecheck, and, when a manifest changes, `--audit-command`. Exit 0 becomes one commit on the task branch. The first failure is retried once.
6. Runs a read-only Cursor reviewer. The prompt contains the diff and the command logs. A blocker gets one fix pass, then one more review.
7. Writes `<repo>/.agent-runs/<run-id>/handoff.md`.

Checkpoints are stored in `<repo>/.agent-runs/<run-id>/checkpoints.sqlite`. A checkpoint is written after each node returns. If a node throws, or the process stops mid-node, that node's update is not saved.

## Resume

Continue from the last finished node with the same run id. `--base`, `--feature`, and `--requirements` are already in the checkpoint. `CURSOR_API_KEY` is still required, and `--model` still selects the model for agent calls after the resume.

```bash
node dist/cli.js --repo ~/src/notes --run-id 20261207-010405-a1b2 --resume
```

The run id is the directory name under `<repo>/.agent-runs/`. If you omitted `--run-id` on the first run, it is the timestamp id created then (`YYYYMMDD-HHMMSS-xxxx`).

Commits already on the task branch stay. The worktree is not rolled back, so a crashed implementer can leave uncommitted edits in `<repo>/.agent-runs/<run-id>/worktree`. The retried node sees that tree as it is.

Resume does not restart a run that already reached `stop`. A gate failure after its retry finishes the graph with status `failed`, and `--resume` exits with `Run <id> has no pending step to resume.` Starting the same `--run-id` without `--resume` is rejected because that thread already has a checkpoint.

`.agent-runs/` is added to that repository's local git exclude. The script does not commit the run directory.

## Your review

```bash
git diff feature/notes-v1...agent/feature-notes-v1/<run-id>
git checkout feature/notes-v1
git merge --ff-only agent/feature-notes-v1/<run-id>
```

## Exit codes

- 0: the handoff is ready for you.
- 1: the agent did not start. Auth, config, or network.
- 2: the agent run started and failed.
- 3: a gate failed. Bad task JSON, a dirty planner tree, tests still red, or an out-of-scope edit that remains after one retry.

## Gates

- The planner and reviewer cannot use edit, shell, or delete tools. Sandbox is on for those two roles.
- The implementer is unsandboxed. If it commits, the graph soft-resets the task branch and stops. The graph is the only committer.
- Without `--test-command`, tasks are not committed.
- `--lint-command` and `--typecheck-command` run after tests and before the commit. A non-zero exit is retried once.
- When a task changes a package manifest or lockfile, `--audit-command` runs. A new direct dependency with a high or critical advisory fails the task and is retried once.
- An install may update `package.json` and the lockfile even when those paths are outside the task scope. Any other out-of-scope edit is reverted and the implementer is retried once.
- `--allow-extra-paths` lets a task change files outside the planner's scope list.
