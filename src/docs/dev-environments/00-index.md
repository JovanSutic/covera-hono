# Dev and production environments — execution index

Runbook (operator steps): [../dev-environments.md](../dev-environments.md) · Plan:
[../dev-environments-plan.md](../dev-environments-plan.md). Decisions D1–D18 live in the runbook §3.

**Two repositories.** Phases 1–4 touch `covera-hono` (this repo, executed here). **Phase 5 touches
`covera`** (the frontend at `C:/Users/Jovan/Desktop/bets/covera`), and is **configuration only** — the
frontend's deploy automation is a separate ticket (D15). The contract between the two repos is runbook
§2; it is the part whose failure looks like a backend bug.

## Phases

| Phase | File | Repo | Touches | Outcome | Requires |
| --- | --- | --- | --- | --- | --- |
| 1 | [p1.md](./p1.md) | `covera-hono` | `wrangler.toml`, `package.json`, `src/types.ts` | Two Cloudflare deploy targets exist and only an explicit `--env` reaches them | — |
| 2 | [p2.md](./p2.md) | `covera-hono` | `src/config/environment.ts` (new), `src/config/environment.test.ts` (new), `src/index.ts`, `src/modules/users/users.route.ts`, `users.service.ts`, `users.service.test.ts`, `users.test.ts` | Origins and API docs come from the worker's own env, so one build serves both | 1 |
| 3 | [p3.md](./p3.md) | `covera-hono` | `.github/workflows/deploy.yml`, `.github/workflows/deploy-dev.yml` (new), `.github/workflows/ci.yml` (new), `.github/workflows/guard-main.yml` (new), `scripts/gate.mjs` | `develop`→dev, `main`→prod, every PR gated by `ci`, and a non-`develop` PR into `main` is red | 1, 2 |
| 4 | [p4.md](./p4.md) | — (operator) | Prod created (worker, schema, bindings, first admin); dev confirmed untouched; both probed | 1, 2, 3 + runbook Parts A–D |
| 5 | [p5.md](./p5.md) | `covera` | `src/vite-env.d.ts`, `docs/environments.md` (new) | The frontend's env contract is declared and its prod requirements are recorded | — (5.5 needs prod's API live) |

## Dependency rules

- A legal landing order for the backend: 1 → 2 → 3 → 4.
- Phase 2 depends on phase 1 because `src/config/environment.ts` reads `CORS_ORIGINS`,
  `WEB_ORIGIN` and `API_PUBLIC_URL`, which phase 1 adds to `Bindings` in `src/types.ts`. Run
  phase 2 first and `env<App["Bindings"]>(c).CORS_ORIGINS` is a `TS2339` ("property does not
  exist"), not a test failure.
- Phase 3 depends on phases 1–2 because its `wrangler deploy --env prod` targets the
  `[env.prod]` block phase 1 creates, and its smoke test asserts the `/openapi.json` `servers`
  entry phase 2 adds.
- Phase 4 must not start until phase 3 is merged **and** runbook Parts A–D are done — it deploys
  onto the production URL.
- **Phase 5 is independent of 1–4** except for its last step: it touches the other repo and changes no
  backend behaviour, so it can be done at any point. Its step 5.5 is a *note* whose content depends on
  prod's API being live (runbook §9); the step itself is just writing that note down, so it can also
  be done early. **Phase 5's commits go in the `covera` repo, not this one.**
- Nothing in phases 1–4 depends on phase 5. The frontend keeps working throughout, because dev's
  values do not change.

## Invariants — check at every phase boundary

1. The envelope is built only in `renderError`; no other file constructs `{ success: false, … }`.
2. Guards, middleware and handlers throw; they never `return c.json(...)` for an error.
3. Every `code` comes from `ERROR_REGISTRY` — no string literal at a throw site.
4. Messages are one plain sentence: no status prefix, no SQL, no table/column names, no raw ids.
5. Driver text goes only to `meta.driver`.
6. Feature-specific: **no credential value is ever committed.** `DATABASE_URL`, `SUPABASE_*` and
   `R2_*` appear only as `${{ secrets.* }}` in workflows and in `wrangler secret bulk` input. The
   `[vars]` blocks in `wrangler.toml` hold public values only (origins and URLs).
7. Feature-specific: **no `secrets.required` block in `wrangler.toml`** (D8). Verified in wrangler
   4.95.0: `addRequiredSecretsInheritBindings` throws when a required secret is absent and the
   worker does not exist yet, which would make a first-ever deploy impossible.
8. Feature-specific: every runtime value that differs per environment is read **per request** via
   `env(c)`, never captured at module load. A module-level capture is what makes one build unable
   to serve two environments.
9. Feature-specific (phase 5): **`VITE_*` values are build-time constants**, so the frontend cannot
   be environment-agnostic — each environment gets its own build. Do not "unify" the frontend's
   config into a runtime lookup; that is not how Vite works.
10. Feature-specific (phase 5): **`VITE_SUPABASE_URL` must name the same Supabase project as the
    backend's `SUPABASE_URL` for that environment** (D16), and **`VITE_R2_IMAGE_URL` must be that
    environment's bucket** (D17). These are the two cross-repo pairings whose failure looks like a
    backend bug.

## Execution protocol

```
You are executing a pre-written plan, one phase at a time. Do not design, redesign, or improve it.

SOURCES
- src/docs/dev-environments/00-index.md — read ONCE at the start (dependencies, invariants, halt conditions).
- src/docs/dev-environments/p<N>.md — read ONLY the phase file you are about to execute.
- src/docs/dev-environments.md §3 — the decisions. Read ONCE. If a decision is missing, HALT; do not decide it.
- For phase 5, the working tree is C:/Users/Jovan/Desktop/bets/covera, not this repo.

SCOPE
- Execute phases 1–5 in order. Stop at the phase boundary.
- Phase 5's commits go in the `covera` repo; phases 1–4's go in `covera-hono`.

PRECONDITION
- `npm run gate` must pass, in whichever repo the step touches. If not, STOP and report.

PER STEP
1. Read the step's Touch / Do / Accept / Verify.
2. Make exactly the change in Do. Files outside Touch are off-limits.
3. Run Verify (`npm run gate` unless the step says otherwise).
4. Walk Accept bullets against real command output, not intent.
5. Report in the fixed format. Then the next step.

FIDELITY
- Do blocks are exact. Reproduce verbatim. If one does not compile or does not match its target
  file, STOP and report the mismatch — do not improvise a substitute.
- Do not rename, reformat, reorder, or "clean up" given code.
- Line numbers in the plan are hints measured on a past date. Locate by symbol.

BATCHING
- Group steps that touch the same file into one read + one write, unless a step's Accept must be
  observed before the next step runs. Say which steps you grouped.

HALT AND ASK — do not guess — when:
- the gate is red and one honest fix attempt does not clear it;
- the plan contradicts the actual code in a way that changes observable behaviour;
- completing a step needs a file outside Touch;
- a decision the plan does not cover changes observable behaviour.
Report: raw output, file and symbol, the options you see, your recommendation.

OUT OF SCOPE
- Anything no step asks for. Collect it in one `Noticed, untouched:` line. Do not fix it.

REPORT — one block per step, nothing longer
Step <N.M> — done | blocked
Touch:   <files>
Verify:  <command> → <result>
Accept:  <bullet> ✓ <evidence>   (one line each)
Noticed: <unrelated issues, untouched>

Do not summarize the plan back, restate code you wrote, or ask whether to continue between steps.
```

### Division of labour

- **Executor:** edits, runs `npm run gate` per step, never commits.
- **Operator:** runs `npm run gate` at each phase boundary, makes one commit per phase.
  (`.husky/pre-commit` runs the full test suite, so per-step commits are expensive.)
- Clear context at phase boundaries, not mid-phase.
- Tier the model per step: cheap for transcription, strong for the phase-2 and phase-3 steps whose
  content is a decision table over existing code, and for review.

## Halt conditions

- Gate red and one honest fix attempt does not clear it
- The plan contradicts the code in a way that changes observable behaviour
- The step needs a file outside its Touch list
- A decision the plan does not cover changes observable behaviour

Report raw output, file and symbol, the options, and a recommendation. Do not proceed past it.

## Definition of done

- [ ] `npm run gate:openapi` green on the feature branch **and** green with no `.env` present
- [ ] Every phase's test step landed; no test work deferred to review
- [ ] Every decision D1–D18 is reflected in the code and the runbook
- [ ] No credential value in any committed file (`git grep` for the secret names returns only
      `${{ secrets.* }}` and placeholder text)
- [ ] Docs commits are separate from code commits, and phase 5's commits are in the `covera` repo
- [ ] Runbook §9 executed and §10's side-by-side probe shows different `servers` per environment
- [ ] `covera/docs/environments.md` records both environments' five `VITE_*` values and the two rules
- [ ] Dev's frontend still loads and signs in (nothing in this feature changed what dev points at)

## Baseline measurements (recorded 2026-12-07)

| Measurement | Value | How |
| --- | --- | --- |
| `npm run gate` (covera-hono) | `GATE PASSED`, 841 tests | `npm run gate` |
| `npm run gate:openapi` (covera-hono) | `GATE PASSED` | `npm run gate:openapi` |
| OpenAPI path count | 39 | `npx tsx -e "…app.request('/openapi.json')…"` |
| `/openapi.json` `servers` | `undefined` (absent) | same |
| `origin/develop` sha | `1ee1df2` (same as `main`) | `git ls-remote --heads origin` |
| `wrangler` | 4.95.0 | `npx wrangler --version` |
| `covera` branches | `main` = `develop` = `feature/57_develop-env-setup` = `036a12d` | `git ls-remote --heads origin` in `covera` |
| `covera` env vars | the five `VITE_*` in the plan's baseline table | `grep` of `covera/src` |

Expected after phase 2: `/openapi.json` carries `servers: [{ url: <API_PUBLIC_URL> }]`, and the
OpenAPI path count is unchanged at **39** (no route is added or removed by this feature).

Line references in the phase files are hints measured on 2026-12-07; locate by symbol.
