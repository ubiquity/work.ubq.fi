# CI optimization report

## Checklist

- [x] Read repository guidance, workflows, and their dependencies. Record the baseline.
- [x] Gate the Deno checks, consolidate shared setup, and cache dependencies.
- [x] Filter deployment pushes and bound the remaining jobs.
- [x] Validate every workflow and document the savings.

## Baseline inventory

The unauthenticated GitHub Actions REST request returned HTTP 403. Durations below come from public Actions pages. They approximate runner time before per-job billing round-up. Deno durations use the first and last step timestamps from one successful run. The two other workflows use the job duration displayed on their run pages.

| Workflow             | Original triggers                                                                 | Job and verification                                                                                          | Runner          | Sample job time |
| -------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------- | --------------: |
| Deno Tasks CI        | Push to `main` or `master`. Pull requests targeting any branch, including drafts. | `build` bundles frontend code, styles, and assets with esbuild.                                               | `ubuntu-latest` |             7 s |
| Deno Tasks CI        | Same                                                                              | `check` runs the full ESLint and Prettier checks.                                                             | `ubuntu-latest` |            16 s |
| Deno Tasks CI        | Same                                                                              | `cspell` spell-checks the repository.                                                                         | `ubuntu-latest` |             8 s |
| Deno Tasks CI        | Same                                                                              | `test` runs the full Deno suite, including build and HTTP integration tests.                                  | `ubuntu-latest` |             8 s |
| Deno Tasks CI        | Same                                                                              | `serve-smoke` builds, starts the server, and checks the SPA root, bundle, stylesheet, and favicon over HTTP.  | `ubuntu-latest` |            13 s |
| Deno Tasks CI        | Same                                                                              | `knip` checks for unused files and exports via the repository wrapper and configuration.                      | `ubuntu-latest` |            13 s |
| Conventional Commits | All pushes, including feature branches and tags.                                  | `Conventional Commits` runs the upstream Conventional Commits check on the latest commit in the push payload. | `ubuntu-latest` |         16–22 s |
| Cloudflare Deploy    | Push to `development` and manual dispatch.                                        | `deploy` installs dependencies and runs the build and Wrangler deployment when configured.                    | `ubuntu-latest` |         13–17 s |

The sample Deno run consumed approximately 65 runner seconds across six jobs. The Cloudflare sample includes the workflow's existing conditional deployment steps, so it may understate the cost of an actual deployment. There are no scheduled workflows or local composite actions in the baseline. The Deno workflow calls tasks in `deno.json`, the build scripts, the server entry point, the Deno test files, and the Knip wrapper and configuration. The other workflows delegate to external actions.

The timing samples are available in the public run pages. [Deno Tasks CI](https://github.com/ubiquity/work.ubq.fi/actions/runs/46516037822), [Conventional Commits 441](https://github.com/ubiquity/work.ubq.fi/actions/runs/46516027176), [Conventional Commits 439](https://github.com/ubiquity/work.ubq.fi/actions/runs/46492007474), [Cloudflare Deploy 175](https://github.com/ubiquity/work.ubq.fi/actions/runs/41348409970), [Cloudflare Deploy 174](https://github.com/ubiquity/work.ubq.fi/actions/runs/38306462944).

## Trigger and job rules

Deno Tasks CI runs on every pull request event covered by its existing trigger, including draft pull requests and pull requests against branches other than `development`. The `changes` job runs first for any set of changed paths, using Git and full history. It compares the PR head to the merge base with the event's base commit. On a push to `development`, it compares the before and after commits directly. Deletions and both sides of renames count. If Git cannot compare the commits, all verification runs. The old `main` and `master` push triggers are replaced by the actual default branch.

- `check` runs for every nonempty change set because ESLint, Prettier, and CSpell cover the repository. It runs the existing `deno task check` and `deno task cspell` commands. The Knip step also runs for application code, build and runtime inputs, its own wrapper or configuration, and shared or unknown paths. CSpell and applicable Knip checks still run if an earlier check fails after setup.
- `build` runs the existing build and smoke checks on the same runner, using one fresh build for both. It runs for application, runtime, static asset, and build inputs, plus shared or unknown paths. The smoke step still checks the root, compiled JavaScript, inverted CSS, and favicon.
- `test` runs the full Deno suite on relevant PRs and default-branch pushes. That includes application and runtime code, static assets, build inputs, tests, and shared or unknown paths. Deno's changed-test selection uses module dependencies, while this suite also reads HTML, CSS, and source text directly and starts build and server subprocesses. The full suite covers those dependencies.
- The documentation exceptions are the root README, agent instructions, this report, the pull request template, and Markdown under `docs/`. A test-only change runs `check` and `test`. A change limited to the Knip wrapper or config runs `check` with Knip. Workflow, local action, CI script, lockfile, toolchain, shared config, and unknown changes run every Deno check.

Conventional Commits stays push-only on all branches and tags. It verifies the latest push commit message. Its checkout was redundant because the action reads the push event and fetches its own code. It now cancels superseded runs per ref, like Deno Tasks CI.

Cloudflare Deploy still runs for relevant pushes to `development` and for all manual dispatches. Its push filter excludes the named repository documentation and Deno or commit CI files, plus `tests/` changes. All other paths are deploy candidates, including Cloudflare's workflow, build inputs, runtime code, shared config, and lock files. The same build and Wrangler commands run with the same inputs. Deployments share a concurrency group for the worker, with cancellation of running jobs disabled. GitHub evaluates native path filters over at most 300 changed files, so a manual dispatch is available if a large mixed push's deploy paths fall outside the evaluated set.

Only the Deno classifier needs Git history. Job checkouts use shallow clones with credential persistence disabled. The shared, SHA-pinned Deno setup caches downloaded dependencies using the lockfile and Deno and package configuration. Generated bundles are built fresh because they include the git revision and build environment. All jobs use `ubuntu-latest` and have timeouts of 5 minutes, or 10 minutes for deploy, based on the sub-minute samples with allowance for cold package downloads and deployment.

## Example change sets

For all three change sets, a pull request always runs `changes`. Cloudflare's column applies only to a push to `development`. Conventional Commits runs on pushes regardless of the change set.

| Only changed path                  | `changes` | `check` | Knip step | `build` and smoke | `test`         | Cloudflare push |
| ---------------------------------- | --------- | ------- | --------- | ----------------- | -------------- | --------------- |
| `README.md`                        | Run       | Run     | Skip      | Skip              | Skip           | Skip            |
| `src/home/search/search-scorer.ts` | Run       | Run     | Run       | Run               | Run full suite | Run             |
| `.github/workflows/deno-tasks.yml` | Run       | Run     | Run       | Run               | Run full suite | Skip            |

A change to `.github/workflows/cloudflare-deploy.yml` runs all Deno checks and is eligible for a Cloudflare deploy on a default-branch push.

## Validation

- Official actionlint v1.7.12 ran `actionlint -no-color .github/workflows/*.yml` with ShellCheck available and returned exit code 0 with zero diagnostics across all three workflows.
- PyYAML parsed all three workflow files and the local composite action. ShellCheck and `bash -n` passed on `.github/ci/changed-paths.sh`. `git diff --check` also passed.
- The classifier passed 15 temporary Git repository scenarios, including documentation, frontend, backend, tests, Knip config, workflow and lockfile edits, an advanced PR base, direct comparison on pushes, a missing comparison commit, an empty diff, paths with spaces and newlines, and a source file moved into the docs directory.
- Locally with Deno 2.9.8, `deno task build`, `deno task check`, `deno task cspell`, and `deno task knip` passed. The build used the same placeholder values as pull-request CI.
- The ten non-listening test files passed with `deno test -A --no-check` and explicit file arguments. Deno reported 31 passed and zero failed. The two HTTP integration files and the smoke step require a local listener, which the repository policy requires separate authorization to start. GitHub CI still runs both integration files and the smoke step on relevant changes. The deploy and push-event action were validated statically.

## Estimated savings and owner actions

For a typical code PR update with all verification in scope, the estimate is **9–14 runner seconds saved**, or **2 rounded job minutes** if each started job counts for at least one minute. The 65-second sample loses one redundant build job (7 seconds) and two sets of Deno setup and checkout (about 12 seconds), then adds an estimated 5–10 seconds for `changes`. A README-only update skips build, smoke, tests, and Knip and is estimated to save about 35–40 runner seconds, or 4 rounded job minutes. These estimates leave out any cache and cancellation savings.

The public history showed **18 November 2026 Deno PR runs across 4 distinct PRs**. All four latest PR diffs would trigger the full set of checks. At the same volume, the estimate is **36 rounded job minutes saved on PRs**. Adding one full default-branch push run, matching November's one merge to `development`, gives about **32 net rounded job minutes or 2–3.4 net runner minutes saved per month**. This is a workload estimate. Standard GitHub-hosted runners on public repositories are free. [Deno Actions history](https://github.com/ubiquity/work.ubq.fi/actions/workflows/deno-tasks.yml) · [GitHub Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions)

If branch protection or a ruleset requires any of the consolidated check names, update those entries once the new checks are available.

| Previous required check | Replacement |
| ----------------------- | ----------- |
| `serve-smoke`           | `build`     |
| `cspell`                | `check`     |
| `knip`                  | `check`     |
