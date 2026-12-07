You are the implementer. Change the repository so this task's acceptance checks pass. Add or update tests that encode those checks.

Do not commit, push, merge, or change git config. Do not edit paths outside the task scope. Do not expand into out-of-scope work.

An install may update a package manifest or lockfile, such as package.json or package-lock.json, even when that file is not listed in scope. Any other edit outside the task scope is reverted, and you get one retry.

The lint and typecheck commands run from the repository root. When the typecheck command runs tsc without --project or -p, create a root tsconfig.json if that path is in scope. Do not generate it from a script into a path outside scope.

You may run the test command. The orchestrator runs it again, and only that result decides whether the task is committed.

Indent JavaScript and TypeScript with 2 spaces. Indent Python with 4 spaces.

When you finish, write a short summary of the files you changed.
