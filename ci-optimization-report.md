# CI optimization report

## Checklist

- [x] Read repository guidance, workflows, and their dependencies. Record the baseline.
- [x] Gate the Deno checks, consolidate shared setup, and cache dependencies.
- [x] Filter deployment pushes and bound the remaining jobs.
- [ ] Validate every workflow and document the savings.

## Baseline inventory

The unauthenticated GitHub Actions REST request returned HTTP 403. Durations below come from public Actions pages. They approximate runner time before per-job billing round-up. Deno durations use the first and last step timestamps from one successful run. The two other workflows use the job duration displayed on their run pages.

| Workflow | Original triggers | Job and verification | Runner | Sample job time |
| --- | --- | --- | --- | ---: |
| Deno Tasks CI | Push to `main` or `master`. Pull requests targeting any branch, including drafts. | `build` bundles frontend code, styles, and assets with esbuild. | `ubuntu-latest` | 7 s |
| Deno Tasks CI | Same | `check` runs the full ESLint and Prettier checks. | `ubuntu-latest` | 16 s |
| Deno Tasks CI | Same | `cspell` spell-checks the repository. | `ubuntu-latest` | 8 s |
| Deno Tasks CI | Same | `test` runs the full Deno suite, including build and HTTP integration tests. | `ubuntu-latest` | 8 s |
| Deno Tasks CI | Same | `serve-smoke` builds, starts the server, and checks the SPA root, bundle, stylesheet, and favicon over HTTP. | `ubuntu-latest` | 13 s |
| Deno Tasks CI | Same | `knip` checks for unused files and exports via the repository wrapper and configuration. | `ubuntu-latest` | 13 s |
| Conventional Commits | All pushes, including feature branches and tags. | `Conventional Commits` runs the upstream Conventional Commits check on the latest commit in the push payload. | `ubuntu-latest` | 16–22 s |
| Cloudflare Deploy | Push to `development` and manual dispatch. | `deploy` installs dependencies and runs the build and Wrangler deployment when configured. | `ubuntu-latest` | 13–17 s |

The sample Deno run consumed approximately 65 runner seconds across six jobs. The Cloudflare sample includes the workflow's existing conditional deployment steps, so it may understate the cost of an actual deployment. There are no scheduled workflows or local composite actions in the baseline. The Deno workflow calls tasks in `deno.json`, the build scripts, the server entry point, the Deno test files, and the Knip wrapper and configuration. The other workflows delegate to external actions.

Public timing samples: [Deno Tasks CI](https://github.com/ubiquity/work.ubq.fi/actions/runs/46516037822), [Conventional Commits 441](https://github.com/ubiquity/work.ubq.fi/actions/runs/46516027176), [Conventional Commits 439](https://github.com/ubiquity/work.ubq.fi/actions/runs/46492007474), [Cloudflare Deploy 175](https://github.com/ubiquity/work.ubq.fi/actions/runs/41348409970), [Cloudflare Deploy 174](https://github.com/ubiquity/work.ubq.fi/actions/runs/38306462944).
