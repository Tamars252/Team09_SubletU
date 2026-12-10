# Contributing to SubletU

How Team 09 works on this repository: getting it running, branching, commits and pull
requests. Everything here describes what the team already does (it is taken from the
git history and the CI workflow), so following it keeps your work looking like everyone
else's.

**The short version**

1. Pick up a Jira story and branch off an up-to-date `main`: `yourname/TM09-123-short-name`.
2. Commit as `TM09-123: what this commit does`.
3. Run `npm run typecheck && npm test` before you push.
4. Open a pull request into `main`, get a teammate's review, wait for the four CI checks.
5. Merge with **Create a merge commit**, then link the PR in the story's final worklog.

## Setting up

You need **Node.js 22.18 or newer** (`node --version`) and npm 10 or newer. CI runs on
Node 24. There is no database server and no API key to set up.

```bash
git clone https://github.com/Tamars252/Team09_SubletU.git
cd Team09_SubletU
npm install
npm run seed
npm run dev
```

Open <http://localhost:5173> and sign in as `demo@syr.edu` / `sublet123`. The
[README](README.md#quick-start) explains what each command does and has a table of
common problems.

For the end-to-end tests, download the browser once:

```bash
npx playwright install chromium
```

**Pushing to GitHub.** You need write access to `Tamars252/Team09_SubletU`, which the
repository owner grants under Settings → Collaborators. GitHub does not accept your
account password for `git push`, so sign in once with the GitHub CLI (`gh auth login`,
then choose HTTPS) or use a personal access token as the password.

## Branching

`main` is the only long-lived branch. Each Jira story gets its own branch, cut from an
up-to-date `main`:

```bash
git switch main
git pull
git switch -c tamar/TM09-153-filter-sheet-post-button
```

Name it `<prefix>/TM09-<number>-<short-description>`, in lower case with hyphens. The
prefix is either your name or the kind of change. Both are in use:

| Branch | Prefix |
| --- | --- |
| `tamar/TM09-153-filter-sheet-post-button` | your name |
| `almoic/password-reset-tm09-135` | your name |
| `feat/TM09-141-playwright-e2e` | a new feature |
| `fix/TM09-116-encryption-test-strict-blob` | a fix |

Keep the story key in the name: it is how a teammate finds the branch for a story.

If `main` moves while you work, bring it in with a merge, as the team has done before
(`Merge origin/main into almoic/messages-tm09-104`):

```bash
git fetch origin
git merge origin/main
```

**Never push to `main` directly.** GitHub does not enforce this: `main` has no branch
protection, so a direct push would go straight in without CI or review. Nothing has
been pushed to `main` directly since November 2: every change since then came through a
pull request.

## Commit messages

The team's format is the story key, a colon, and what the commit does:

```text
TM09-141: cover posting a listing
TM09-116: match the encryption test to the hardened decryptJson
TM09-158, TM09-149: swipe deck on the Browse screen
```

- Start with the key. For a commit that serves two stories, list both.
- Then say what the commit does: lower case, starting with a verb ("add", "cover",
  "fix", "document"), no full stop at the end.
- Keep the first line under about 72 characters. GitHub cuts longer ones off, as it did
  in the title of PR #33: "TM09-153: stack the filter sheet above its backdrop and move
  Post to …".
- After a blank line, the body says *why*, and anything a reviewer should know. Most of
  the team's commits have one.
- For the rare commit that belongs to no story, start with what kind of change it is
  instead: `docs: fix a broken link in SSO-SETUP`.

Older commits use the Conventional Commits style (`feat(server): …`). Leave them as they
are: history is never rewritten on `main`.

Make each commit one change that leaves the tests passing, so any commit can be checked
out on its own.

### What never gets committed

`.gitignore` already covers these, so `git status` should never show them: `.env` files
(secrets), `server/data/` (your database), `server/uploads/` (photos), `node_modules/`,
`dist/`, and the Playwright output (`test-results/`, `playwright-report/`,
`e2e/.auth/`). If one of them shows up, something is wrong with the ignore rules. Fix
that rather than committing the file.

The Visual Paradigm models (`classDiagram.vpp`, `UseCase.vpp`) are binary, so git cannot
merge two people's edits. Agree on who is editing a model, and commit and push it before
anyone else opens it (see [the README](README.md#visual-paradigm-models)).

## Pull requests

### Before you open one

```bash
npm run typecheck && npm test
```

If your change touches a screen or a user journey, also run the end-to-end suite. It
needs ports 4000 and 5173 free, so stop `npm run dev` first:

```bash
npm run typecheck:e2e && npm run test:e2e
```

### Opening it

```bash
git push -u origin tamar/TM09-153-filter-sheet-post-button
gh pr create --fill
```

Or open it on GitHub, which offers a "Compare & pull request" button after a push.

- **Title:** the same format as a commit, `TM09-123: what the PR does`. When a branch has
  several commits, GitHub suggests a title made from the branch name ("Feat/tm09 116
  domain unit tests"), so replace it.
- **Description:** what changed and why, how to try it, and a screenshot for anything
  visible. Mention it if you added a migration (see below).

### Checks and review

CI (`.github/workflows/ci.yml`) runs four jobs on every pull request into `main`, and
again on every push to `main`:

| Job | Runs |
| --- | --- |
| `typecheck` | `npm run typecheck` |
| `test` | `npm test` |
| `build` | `npm run build` |
| `e2e` | `npm run typecheck:e2e` and `npm run test:e2e`, at both the desktop (Desktop Chrome) and mobile (Pixel 7) viewports |

A new push cancels the run already in progress for the same branch. When `e2e` fails,
the run keeps a `playwright-report` artifact for 7 days: download it from the run's
summary page and open it with `npx playwright show-report <folder>`.

Ask a teammate to review the pull request. Review happens there, not in Jira, and the
story stays **In Progress** until the PR merges ([jira-setup.md](docs/jira-setup.md)).

### Merging

Merge only when all four checks are green and a teammate has approved. Use **Create a
merge commit**: 33 of the 35 merged PRs used it, and it keeps each story's
commits, with their story keys, in `main`'s history. Then delete the branch (GitHub
offers a button), and tidy up locally:

```bash
git switch main
git pull
git branch -d tamar/TM09-153-filter-sheet-post-button
```

Finally, the Jira evidence rule: the story's **final worklog links the pull request**,
and only then does the story move to Done ([jira-setup.md](docs/jira-setup.md#evidence-rule)).

## Database migrations

The schema is an ordered list in [`server/src/migrations.ts`](server/src/migrations.ts).
Add a new entry with the next version number, and **never edit one that has shipped**:
a database that already ran it will not run it again. Fix a shipped migration with
another migration.

Two open branches can both claim the next number. Say which number you took in your PR
description; whoever merges second renumbers theirs. Update
[database-schema.md](docs/database-schema.md) in the same PR.

## Tests

All three suites use the tools already installed; there is no extra framework.

| Suite | Where | Run | Guide |
| --- | --- | --- | --- |
| Server | `server/test/` | `npm test` (all), `npm run test:unit` (domain and lib only) | [domain-unit-tests.md](docs/testing/domain-unit-tests.md) |
| Web | `web/test/`, for the logic in `web/src/lib/` and `web/src/auth/` | `npm test` | — |
| End to end | `e2e/` | `npm run test:e2e` | [e2e.md](docs/testing/e2e.md) |

In a server test whose imports reach `src/db.ts` or `src/config.ts`, **import
`../helpers/env.ts` first**. It points the test at a throwaway database. Imported later,
it is too late, and the test writes to your real `server/data/subletu.db`.

`server/test/docs/readme.test.ts` checks the README's class table against
`classDiagram.vpp`, so a class added to the model needs a row in the README too.

## Keeping the docs in step

Update the docs in the same pull request as the change:

| If you change | Also update |
| --- | --- |
| An endpoint, or a request or response shape | [api-contract.md](docs/api-contract.md) and the README's API table |
| A setting the server reads | `server/.env.example` and the README's Configuration table |
| The schema | a new migration and [database-schema.md](docs/database-schema.md) (and [ERD.md](docs/ERD.md) for new tables) |
| A class in the class diagram | `classDiagram.vpp`, its PDF export, and the README's class table |
| A limitation: found one, or fixed one | the README's [Known limits](README.md#known-limits) |
