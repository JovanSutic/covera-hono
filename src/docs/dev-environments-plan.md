# Dev and production environments — execution plan

Spec/runbook: [`dev-environments.md`](./dev-environments.md) · Decisions: D1–D18 in that file, §3.

**This feature spans two repositories.** All phases are executed from `covera-hono` (this repo), but
phase 5 changes files in `covera` (the frontend). Every step names the repo it touches. The contract
between the two — five env vars per environment, and the Supabase-project pairing rule — is runbook §2,
and it is the part that fails silently if it is wrong.

Everything outside a repository — Supabase projects, R2 buckets, Cloudflare tokens, GitHub
Environments and branch rulesets — is in the runbook. **Phases 1–2 need none of it** (they are code,
proven by `npm run gate`), but **Parts A–D must be done before phase 3**: its workflows read the
GitHub Environments' secrets, and both rulesets require the `ci` check that phase 3 creates.

Phases are in [`dev-environments/`](./dev-environments/): start at
[`00-index.md`](./dev-environments/00-index.md).

| Phase | File | Repo | Touches | Outcome | Requires |
| --- | --- | --- | --- | --- | --- |
| 1 | [p1.md](./dev-environments/p1.md) | `covera-hono` | `wrangler.toml`, `package.json`, `src/types.ts` | Two deploy targets exist; `deploy:dev` / `deploy:prod` are the only way to reach them | — |
| 2 | [p2.md](./dev-environments/p2.md) | `covera-hono` | `src/config/*` (new), `src/index.ts`, `src/modules/users/users.route.ts`, `users.service.ts`, 2 test files | Per-environment origins and API docs, read from the worker's own env | 1 |
| 3 | [p3.md](./dev-environments/p3.md) | `covera-hono` | `.github/workflows/deploy.yml`, `deploy-dev.yml` (new), `ci.yml` (new), `guard-main.yml` (new), `scripts/gate.mjs` | Merge to `develop` deploys dev; merge to `main` deploys prod; a PR is gated by `ci`; a non-`develop` PR into `main` goes red | 1, 2 |
| 4 | [p4.md](./dev-environments/p4.md) | — (operator) | Prod created (worker, schema, bindings, first admin); dev confirmed untouched; both probed | 1, 2, 3 + runbook Parts A–D |
| 5 | [p5.md](./dev-environments/p5.md) | `covera` | `src/vite-env.d.ts`, `README.md` / `docs/environments.md` (new) | The frontend's environment contract is declared and its prod requirements are written down | — |

Phase 5 is **configuration only** and does not automate the frontend's deploy — that is a separate
ticket by decision. It can run at any point after phase 1, but F5's note depends on prod's API being
live (runbook §9).

## Baseline (recorded 2026-12-07)

| Measurement | Value | How |
| --- | --- | --- |
| `npm run gate` (covera-hono) | `GATE PASSED`, 841 tests | `npm run gate` |
| `npm run gate:openapi` (covera-hono) | `GATE PASSED` | `npm run gate:openapi` |
| `main` and `origin/develop` | same commit, `1ee1df2` | `git ls-remote --heads origin` |
| `wrangler` | 4.95.0 | `npx wrangler --version` |
| `covera` branch | `feature/57_develop-env-setup`, all three branches at `036a12d` | `git branch -a` in `covera` |
| `covera` deploy | manual "rebuild" on the CF worker; no `wrangler.toml`, no `.github/` | `ls` in `covera` |
| frontend env vars | `VITE_BASE_URL`, `VITE_API_DOCS_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_R2_IMAGE_URL` | `grep` of `covera/src` |

Facts verified in wrangler 4.95.0 source while writing this, because decisions D7/D8/D9 rest on them:

- `getBindings` → `convertConfigToBindings` never reads `process.env`, so a workflow step's `env:`
  block does **not** become a Worker binding (D7).
- `addRequiredSecretsInheritBindings` **throws** when `secrets.required` names a secret and the
  worker does not exist yet — declaring it would make a first deploy impossible (D8).
- `inheritableInWranglerEnvironments` applies `appendEnvName`, so `[env.prod]` with no `name` yields
  the script name `covera-api-prod` (D2).

Facts verified in the `covera` repo:

- the generated client bakes `baseUrl: 'https://covera-api.josutic-sutic.workers.dev'`, but every call
  site overrides it via `publicApi()` / `withAuth()` (`covera/src/lib/api/api.ts`).
- the only hardcoded host in `covera/src` (excluding the generated client) is the contact email
  `office@coveralog.com` — there is no dev URL to unpick before a prod build.
- `VITE_R2_IMAGE_URL` is read but not declared in `covera/src/vite-env.d.ts`.
