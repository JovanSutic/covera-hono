# Dev and production environments — operator runbook

This is the **operator** half of feature 57: everything you do in a browser or a shell, in
Supabase, Cloudflare and GitHub. The code half is
[`dev-environments-plan.md`](./dev-environments-plan.md) — read this file first, because the plan
cannot run until Part A–E here are done.

Nothing in this file changes a file under `src/` in either repo. Every step ends with a command whose
output tells you whether it worked.

**This feature spans two repositories.** The plan is executed from `covera-hono`, but it changes how
`covera` (the frontend) is configured too, because the frontend talks to this API. Steps are labelled
`[covera-hono]` or `[covera]`. See §2 for the contract between them — it is the part that is easiest
to get subtly wrong, and the failure it causes (every request `401`s) looks like a backend bug.

---

## 0. What you are building

**Everything you have today is dev.** The data in Supabase, the objects in R2 and the running
workers were all created while developing, so they become the dev environment. **Prod is built new
and empty.**

| | Branch that deploys it | Worker script | Public URL | Supabase project | R2 bucket |
| --- | --- | --- | --- | --- | --- |
| **dev** | `develop` | `covera-api` | `https://covera-api.josutic-sutic.workers.dev` | **existing** (has data) | **existing** (has objects) |
| **prod** | `main` | `covera-api-prod` | `https://api.coveralog.com` | **new, empty** | **new, empty** |

The two repositories, and which parts of this runbook touch each:

| Repo | What it is | Touched by |
| --- | --- | --- |
| `covera-hono` | the API (this repo) | Parts A–E, code plan phases 1–3 |
| `covera` | the React frontend, served today at `covera.josutic-sutic.workers.dev` | Part F (configuration only) |

The frontend (`covera`, served today at `covera.josutic-sutic.workers.dev`) is dev's web app. It is
**not** automated in this feature — see §12. Only its configuration is touched here.

Flow: `feature/*` → PR → `develop` → **deploys dev** → PR → `main` → **deploys prod**. `main`
accepts pull requests only from `develop`.

Web-app origins the API must trust, and where invites send people. Note dev's is the app you use
**today** (`covera.josutic-sutic.workers.dev`) — not a new `covera-dev` host:

| | Web app origin (`WEB_ORIGIN`) | Also allowed for CORS |
| --- | --- | --- |
| dev | `https://covera.josutic-sutic.workers.dev` | `http://localhost:5173`, and `https://covera-dev.josutic-sutic.workers.dev` if you run a separate dev frontend |
| prod | `https://coveralog.com` | — |

---

## 1. Nothing existing is touched, and nothing existing is deleted

This is the useful consequence of "everything today is dev": the worker, the Supabase project and
the R2 bucket that are already live **all stay exactly as they are**. They are not reconfigured,
renamed, migrated or deleted — they are simply *relabelled* as dev, and from now on deployed from
`develop` instead of `main`.

| | Worker script | Public URL | Deployed by | State |
| --- | --- | --- | --- | --- |
| **dev** | `covera-api` | `https://covera-api.josutic-sutic.workers.dev` | `develop` | existing — unchanged |
| **prod** | `covera-api-prod` | `https://api.coveralog.com` | `main` | new, empty |

The existing worker's bindings already point at the existing Supabase project and the existing R2
bucket. Since those are now dev, **the worker needs no binding change at all** — the only thing that
changes about it is which branch deploys it.

So the whole migration is *additive*: three new resources for prod (a Supabase project, an R2 bucket,
a worker) and one changed deployment trigger for dev. There is no step anywhere that writes to,
migrates or removes anything you already have.

**Two things to be aware of:**

1. **The dev database currently holds whatever you were developing with.** Since prod is new and
   empty, that is fine by definition — but it is worth a look before you start, because anything in
   there is now *dev* data and `develop` will keep writing to it.
2. **When `develop` first deploys, it deploys the worker at
   `covera-api.josutic-sutic.workers.dev`.** Anything still pointed at that URL — a bookmark, a
   mobile build, a Supabase redirect URL, a colleague's Postman collection — keeps working, because
   the database behind it does not change. It just becomes the dev API.

**Do not start Part E until Parts A–D are complete.**

---

## 2. The contract between the two repositories

The backend and the frontend are two repos that must agree on **five values per environment**. Get
one wrong and the failure looks like a backend bug — a `401` on every request, or images that never
load — so treat this table as the spec for the whole feature.

| Frontend var (`covera`) | Value for dev | Value for prod | Must match on the backend |
| --- | --- | --- | --- |
| `VITE_BASE_URL` | `https://covera-api.josutic-sutic.workers.dev` | `https://api.coveralog.com` | that environment's `API_PUBLIC_URL` |
| `VITE_API_DOCS_URL` | `…/openapi.json` (dev host) | `https://api.coveralog.com/openapi.json` | that environment's `/openapi.json` |
| `VITE_SUPABASE_URL` | dev Supabase project URL | prod Supabase project URL | that environment's `SUPABASE_URL` |
| `VITE_SUPABASE_ANON_KEY` | dev project's **anon** key | prod project's **anon** key | the same project the backend's `SUPABASE_SERVICE_ROLE_KEY` belongs to |
| `VITE_R2_IMAGE_URL` | dev bucket's public URL (`https://pub-….r2.dev`) | prod bucket's public URL | the bucket in that environment's `R2_BUCKET_NAME` |

**The `VITE_SUPABASE_*` pairing is the one that fails silently and looks like the backend's fault.**
The frontend signs the user in against a Supabase project and sends that session's JWT to the API;
the API verifies the JWT with `supabase.auth.getUser` using its own `SUPABASE_URL` / service key. If
the frontend's project and the backend's project are not the **same project**, every authenticated
request returns `401` — the API is behaving correctly and the configuration is wrong. There is no
error message that says "these are different projects".

| | Frontend Supabase project | Backend Supabase project |
| --- | --- | --- |
| dev | existing project | **the same existing project** |
| prod | new prod project | **the same new prod project** |

**The R2 pairing is the other cross-repo value.** The frontend displays images by stringing
`${VITE_R2_IMAGE_URL}/${storageKey}` — a **public bucket URL**, not a presigned one (presigned URLs
are used for upload, and the backend mints those). So each environment's bucket needs **public access
enabled**, and the frontend's `VITE_R2_IMAGE_URL` must be that bucket's public URL. A prod frontend
built with dev's `VITE_R2_IMAGE_URL` would show dev's photos, and a prod bucket without public access
would show broken images while uploads still worked.

> **`VITE_*` values are baked in at build time.** Vite inlines them into the bundle, so they are not
> per-request, and a single frontend build can only talk to one environment. That is why the dev
> frontend you have today already contains dev's URLs and works, and why prod's frontend will need its
> own build (a separate ticket — §12).

---

## 3. Decisions to approve

Every choice the executor would otherwise make mid-flight. Approve the table in one pass; reply with
any row you want changed. Nothing below is left open.

| ID | Decision | Rationale | Status |
| --- | --- | --- | --- |
| D1 | Two GitHub Environments, `development` and `production`, each holding its own secret set; the repo holds only `CLOUDFLARE_ACCOUNT_ID` | Environment secrets are the only GitHub mechanism that keeps dev and prod credentials apart without duplicating workflows | APPROVED |
| D2 | **`A`** — the existing worker `covera-api` is **dev**, unchanged, same URL; prod is a **new** script `covera-api-prod` (`workers.dev` off, bound to `api.coveralog.com`). Nothing existing is renamed, reconfigured or deleted | Your explicit choice; see §1. Cloudflare has no rename, so the existing name stays with the existing worker. Alternative `B`: prod keeps `covera-api`, dev is a new `covera-api-dev` | APPROVED |
| D3 | Prod workflow runs **immediately** on merge to `main`; no required reviewer | Your explicit choice. Reversible later by adding a required reviewer to the `production` Environment | APPROVED |
| D4 | A **new, empty** R2 bucket (`covera-prod`) **and** a separate R2 API token scoped to it | Prod starts clean, so a dev bug cannot reach prod photos and prod data never mixes with years of test uploads. The existing bucket stays dev's | APPROVED |
| D5 | A **new, empty** Supabase project (`covera-prod`); the existing project becomes dev | The existing project holds your development data, so it is dev by definition (your call). Prod gets its own database, its own auth users and its own schema run by the prod workflow | APPROVED |
| D6 | Per-environment runtime config arrives as **Worker `vars`** (`CORS_ORIGINS`, `WEB_ORIGIN`, `API_PUBLIC_URL`), not as secrets | These are public values (they appear in HTTP headers and in the OpenAPI document); `vars` keeps them readable in the dashboard and out of the secret-rotation path | APPROVED |
| D7 | Per-environment **credentials** arrive as Worker **secrets** (`DATABASE_URL`, `SUPABASE_*`, `R2_*`), pushed by CI with `wrangler secret bulk --env <env>` | Secrets are per-script in Cloudflare; `wrangler deploy` does not read the step's environment variables into bindings — verified in wrangler 4.95.0 source (`getBindings` → `convertConfigToBindings` handles `vars`/`kv_namespaces`/…, never `process.env`) | APPROVED |
| D8 | `wrangler.toml` declares **no** `secrets.required` block | Verified: `addRequiredSecretsInheritBindings` **throws** when `secrets.required` names a secret and `workerExists` is false — so declaring it makes a worker's *first ever* deploy impossible. The CI workflow sets every binding on every deploy instead | APPROVED |
| D9 | Every `wrangler deploy` passes an explicit `--env`; npm scripts `deploy:dev` / `deploy:prod` exist so nobody types it by hand | A bare `wrangler deploy` targets the unconfigured top-level block and would reconfigure dev | APPROVED |
| D10 | CORS origins are read per request from the `CORS_ORIGINS` var via Hono's function-form `origin` | `cors()` is registered before any binding is available; the function form is the only shape that can see `c.env`. Verified the signature in `hono/dist/types/middleware/cors/index.d.ts` | APPROVED |
| D11 | The invite redirect becomes a parameter of `usersService.invite(db, supabase, id, redirectTo)` | A service has no request context, so it cannot read the var itself; making it a parameter keeps the value in the route, where `env(c)` works | APPROVED |
| D12 | Each environment serves its **own** `/docs` and `/openapi.json` (automatic — separate deployments), **and** the document's `servers` entry is set from `API_PUBLIC_URL` | Satisfies "separate API docs": dev's Swagger UI tries against the dev host, prod's against `api.coveralog.com`. `app.doc` accepts a per-request function — verified in `@hono/zod-openapi` | APPROVED |
| D13 | `develop` and `main` are both protected: `main` requires a PR **and** a `source-branch` check that fails unless the PR head is `develop`; `develop` requires a PR | GitHub cannot express "only from `develop`" natively; the required job is the enforcement | APPROVED |
| D14 | Prod migration runs in the prod workflow with the **prod** `DATABASE_URL`, dev migration with the **dev** one | One `drizzle.config.ts` reading `process.env.DATABASE_URL` already does this; no code change needed | APPROVED |
| D15 | The frontend is **not automated** in this feature — no CI, no branch rules; its existing manual "rebuild" deploy stays | Your explicit call (separate ticket). Only its configuration is touched, in Part F | APPROVED |
| D16 | Each environment's `VITE_SUPABASE_URL` must be the **same Supabase project** as that environment's backend `SUPABASE_URL` | The frontend signs in against a project and sends the JWT to the API, which verifies it against its own project. Mismatched projects = `401` on every request, with no message saying why. See §2 | APPROVED |
| D17 | Prod's R2 bucket gets **public access** and its `pub-*.r2.dev` URL becomes prod's `VITE_R2_IMAGE_URL` | The frontend displays images via `${VITE_R2_IMAGE_URL}/${storageKey}` — a public URL, not a presigned one. Without public access, prod uploads succeed but prod images never load | APPROVED |
| D18 | The generated client's baked-in dev `baseUrl` is left as-is | It is regenerated from `/openapi.json`, and every call site overrides it with `VITE_BASE_URL` via `publicApi()`/`withAuth()`. Editing generated code would be overwritten; Part F verifies the override instead | APPROVED |

---

## 4. What you need in hand before starting

- [ ] Access to the Supabase organisation (to create prod's project alongside dev's)
- [ ] Cloudflare account that owns the `covera-api` worker, the existing R2 bucket and the
      `coveralog.com` zone
- [ ] The **existing (dev) values** of `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`,
      `R2_ENDPOINT_URL`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME` — for the
      `development` GitHub Environment. Cloudflare cannot show you a secret's value after it is set,
      so get these from where they were created (the Supabase dashboard, the R2 token page, your
      password manager). If you cannot reconstruct one, **rotate it** — but on dev, and be aware the
      running worker uses it, so update the worker's secret too.
- [ ] Admin on the GitHub repo
- [ ] `wrangler` authenticated locally: `npx wrangler whoami`
- [ ] [covera] The frontend repo checked out at `C:/Users/Jovan/Desktop/bets/covera` on
      `feature/57_develop-env-setup`, and write access to it (Part F commits there)

Verified baseline (recorded 2026-12-07):

| Fact | Command | Result |
| --- | --- | --- |
| Gate is green before you start | `npm run gate` | `GATE PASSED`, 841 tests |
| There is no `develop` locally | `git branch -a` | only `remotes/origin/develop` |
| The OpenAPI gate is green | `npm run gate:openapi` | `GATE PASSED` |
| Which remote is real | `git remote -v` | `git@github.com:JovanSutic/covera-hono.git` |
| Frontend branch | `git branch` in `covera` | `feature/57_develop-env-setup`, up to date with `origin` |
| Frontend deploys | `ls` in `covera` | no `wrangler.toml`, no `.github/` — deployed by hand |
| Frontend env vars | `grep` in `covera/src` | `VITE_BASE_URL`, `VITE_API_DOCS_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_R2_IMAGE_URL` |

---

## 5. Part A — Supabase (prod project, new and empty)

Your **existing** Supabase project stays exactly as it is and is dev. Do nothing to it in this part.
You are creating prod's project, which starts with no data and no users.

**A1. Create the project.** Supabase dashboard → **New project** → name `covera-prod`, same
organisation as the existing one, a region close to you.

**A2. Record the two connection facts.** Settings → **Database**:

- the **connection string** (the `postgresql://…` URI) — this becomes prod's `DATABASE_URL`
- the **project URL** (`https://<ref>.supabase.co`) — this becomes prod's `SUPABASE_URL`

**Match the shape of the existing project's URI.** Dev works today through postgres.js over TCP with
`nodejs_compat`. If dev's URI uses the pooler host (`…pooler.supabase.com`), use the pooler for prod
too; if it uses `db.<ref>.supabase.co`, use that. Do not "improve" the shape here — a different
pooler mode is a different failure mode, and prod is where you would find out at the worst time.

**A3. Create the service-role key.** Settings → **API keys** → copy the **`service_role`** secret
(not `anon`). This becomes prod's `SUPABASE_SERVICE_ROLE_KEY`.

> This key bypasses row-level security by design — the whole admin surface depends on it. It must
> never reach the browser or a log line. It goes only into the Worker secret store.

**A4. Set the auth redirect URLs.** Authentication → **URL Configuration**:

- **Site URL**: `https://coveralog.com`
- **Redirect URLs** (add): `https://coveralog.com/**`

This is prod's project, so these are the prod web app's URLs — not the dev ones. The dev project
keeps whatever it has (it should already have `https://covera.josutic-sutic.workers.dev/**`, dev's web
app, and `http://localhost:5173/**` for local work; if not, add them so dev invites work — but that is
a change to the *existing* project, so make it deliberately, not as part of this part).

**Accept:** in a shell with **prod's** `DATABASE_URL` exported,

```bash
psql "$DATABASE_URL" -c "select current_database(); select count(*) from information_schema.tables where table_schema = 'public';"
```

prints prod's database name and a public-table count of **0** — prod is empty. If it lists tables,
you have created a second project *or* you are looking at the existing one; stop and check which.

> Migrations are **not** run here. The prod workflow runs `drizzle-kit migrate` on every merge to
> `main`, so prod's schema is created by the first prod deploy in Part E.

---

## 6. Part B — Cloudflare R2 (prod bucket, new and empty)

The existing bucket stays as it is and is dev's. You are creating prod's.

**B1. Create the bucket.** Cloudflare dashboard → **R2** → **Create bucket** → name `covera-prod`,
location Automatic. It starts empty.

**B2. Create a token scoped to that one bucket.** R2 → **API** → **Manage API tokens** → **Create
API token** → permission **Object Read & Write** → restrict to bucket `covera-prod`.

**B3. Record three values from the token page:**

- **Access Key ID** → prod `R2_ACCESS_KEY_ID`
- **Secret Access Key** → prod `R2_SECRET_ACCESS_KEY`
- the **S3 endpoint** `https://<account-id>.r2.cloudflarestorage.com` → prod `R2_ENDPOINT_URL`

**B4. Give the bucket public read access.** R2 → the `covera-prod` bucket → **Settings** →
**Public access** → enable the **R2.dev subdomain**. Copy the URL it gives you
(`https://pub-<hash>.r2.dev`) — this becomes prod's **`VITE_R2_IMAGE_URL`** in the frontend (D17).

This is required, not optional: the frontend displays photos by stringing
`${VITE_R2_IMAGE_URL}/${storageKey}`, which is a plain public URL. Without public access, uploads via
the API still succeed (they use presigned PUT URLs) but every image renders broken — a failure that
looks like a frontend bug and is actually a bucket setting.

Do the same check on dev's existing bucket if you are unsure how it is configured: dev works, so dev's
bucket already has public access and a `pub-*.r2.dev` URL. Match that configuration.

**Accept:** `curl -s -o /dev/null -w "%{http_code}\n" https://pub-<hash>.r2.dev/` returns a
Cloudflare response (a `404` for the missing key is fine — it proves the public endpoint answers).
prod's `R2_BUCKET_NAME` is the literal `covera-prod`, and the token page says `covera-prod` and not
"all buckets".

> Do **not** reuse the existing R2 token. It can read and write every bucket in the account,
> including dev's — and a prod token that can reach dev data is a prod token that can lose dev data.

---

## 7. Part C — Cloudflare Workers (account facts)

**C1. Account id.** `npx wrangler whoami` prints the Account ID. This becomes the repo-level
`CLOUDFLARE_ACCOUNT_ID` (it is the same for both environments).

**C2. Confirm the zone is in this account.** The custom domain in D2 can only be attached by
wrangler if `coveralog.com` lives in the same Cloudflare account as the worker:

```bash
npx wrangler zones list
```

**Accept:** the output contains `coveralog.com`. If it does not, either add the zone to this account
or attach the domain manually in the dashboard (Workers → your worker → Settings → Domains & Routes)
after §9 E2.

**C3. Create the deploy token.** My Profile → **API Tokens** → **Create Token** → **Custom token**
with these account-scoped permissions:

| Scope | Permission |
| --- | --- |
| Account → Workers Scripts | Edit |
| Account → Workers R2 Storage | Edit |
| Account → Account Settings | Read |
| Zone → Workers Routes | Edit |
| Zone → Zone | Read |

Zone resources: include `coveralog.com`. Account resources: include your account.

This single token becomes `CLOUDFLARE_API_TOKEN` in **both** GitHub Environments — it is a
deploy credential, not an environment value, and the environments are what keep the *data*
credentials apart (D1).

**Accept:** `CLOUDFLARE_API_TOKEN=<token> npx wrangler whoami` lists the account without prompting
for login.

**C4. Note the dev (existing) bucket name.** The `development` Environment's `R2_BUCKET_NAME` is
whatever the current worker uses — read it from the R2 dashboard or your notes and keep it exactly,
because it flows into the presigned URLs the existing app already hands out. Changing it would orphan
every stored object reference.

---

## 8. Part D — GitHub

### D1. Create the two Environments

Repo → **Settings** → **Environments** → **New environment**.

| Environment | Secrets (name → value) |
| --- | --- |
| `development` | `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `R2_ENDPOINT_URL`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME` — the **existing** values, i.e. what the running worker already uses (Part C4). Plus `CLOUDFLARE_API_TOKEN` (Part C3) |
| `production` | the same eight names, holding the **new** values from Parts A–C: prod's Supabase project, prod's bucket, prod's token |

Add `CLOUDFLARE_ACCOUNT_ID` once at **Settings → Secrets and variables → Actions → Repository
secrets**.

There is a useful way to sanity-check the `development` set: it should be **exactly** what the
existing worker is configured with, because the existing worker is dev and you are not changing it.
`npx wrangler secret list --name covera-api` prints the names to compare against.

**Accept:** the two environment pages each list the same eight secret *names* with different values.
(Same name, different value, per environment is the whole point — if you put them at repo level
instead, prod would deploy against dev's database.)

Per D3 you add **no** required reviewers. To add a manual gate later: open the `production`
environment → tick **Required reviewers** → pick yourself. The workflow needs no change.

> **The frontend needs no GitHub Environment yet.** These are the *backend's* secrets. The frontend's
> five `VITE_*` values are plain config, not secrets, and its automation is a separate ticket (D15) —
> so they are recorded in the `covera` repo in Part F3, not here. When that ticket lands, the
> frontend's build step will read them from its own Environment or from the build command.

### D2. Protect `develop`

Repo → **Settings** → **Rules** → **Rulesets** → **New branch ruleset**:

- Target: `develop`
- **Require a pull request before merging** (1 approval)
- **Require status checks to pass** → add **`ci`**, the job in `.github/workflows/ci.yml` (plan phase
  3, step 3.3)
- Block force pushes

`ci` is the pull-request gate: it runs `npm run gate:openapi` on a PR into `develop` or `main`. The
deploy workflows cannot serve as this check — they run on **push**, so they only report a failure
*after* it has merged and started deploying.

### D3. Protect `main` so only `develop` can reach it

Same screen, second ruleset:

- Target: `main`
- **Require a pull request before merging** (1 approval)
- **Require status checks to pass** → add **both** `ci` and **`source-branch`**
- **Require linear history**
- Block force pushes and deletions

`source-branch` is the job in `.github/workflows/guard-main.yml`. It reads `github.head_ref` — the PR's
source branch, which does not exist on `push` events at all — and fails unless it equals `develop`.
That job is what turns "only develop may be pushed to main" from a convention into a red check.

**Both checks must be marked required**, and each must be typed exactly as the job name — `ci` and
`source-branch`, not the workflow names (`CI`, `Guard main`). GitHub lists a workflow's jobs as
"Workflow name / job name"; the required-check field wants the job name. Renaming a job without
updating its ruleset entry silently stops enforcing it.

**Accept:** open a throwaway PR from any non-`develop` branch into `main` → the `source-branch` check
fails and `ci` runs; the merge button is disabled. Close it. (A required check must be listed in the
ruleset for a failure to block the merge button — if the button stays green, the check is not marked
required.)

---

## 9. Part E — Bring prod up

Prerequisite: Parts A–D done, **and** the code plan's phases 1–3 merged. Run every command from the
repo root.

This part is short because the layout is: the existing worker is *already* dev, and prod is built
beside it. Nothing is moved, re-pointed or removed. The only stateful step is E1, which creates prod's
database schema and prod's bindings.

There is no critical ordering question here, because nothing existing changes. Prod becomes live when
the first merge to `main` deploys it, which is E4.

### E0 — Record the baseline

```bash
npx wrangler deployments list --name covera-api
npx wrangler secret list --name covera-api
curl -s -o /dev/null -w "dev /users: %{http_code}\n" https://covera-api.josutic-sutic.workers.dev/users
```

Write the version id and the secret *names* down. This worker is not being changed, so this is a
baseline to compare against at the end, not a rollback record.

**Accept:** `dev /users` is `401` — the existing worker is healthy and stays that way throughout.

### E1 — Create the prod worker, migrate prod's schema, set prod's bindings

```bash
# 1. Deploy prod's worker. Adds covera-api-prod; covera-api is untouched.
npm run deploy:prod

# 2. Confirm which database you are about to migrate, by host only.
node -e "const u=new URL(process.env.DATABASE_URL); console.log('host:', u.hostname)"

# 3. Create prod's schema. This is the step that fills the empty project from Part A.
npx drizzle-kit migrate

# 4. Push prod's seven bindings. `--env prod` targets covera-api-prod.
node -e 'const k=["DATABASE_URL","SUPABASE_URL","SUPABASE_SERVICE_ROLE_KEY","R2_ENDPOINT_URL","R2_ACCESS_KEY_ID","R2_SECRET_ACCESS_KEY","R2_BUCKET_NAME"];const o={};for(const n of k){const v=process.env[n];if(!v){console.error("missing: "+n);process.exit(1);}o[n]=v;}process.stdout.write(JSON.stringify(o));' \
  | npx wrangler secret bulk --env prod
```

Step 2 is not optional. `drizzle.config.ts` reads `process.env.DATABASE_URL` and does not override an
exported variable, so step 3 migrates whichever database your shell points at. In this model dev's
database already has the schema, so migrating it is harmless — but confirm the host anyway, because
the failure it prevents (believing you migrated prod when you migrated dev) costs a prod deploy that
500s on every database read.

`npm run deploy:prod` attaches `api.coveralog.com` on the first run and may ask you to confirm it.

**Accept:**
- Step 2 prints prod's database host — **not** dev's. Record both hosts, redacted, if you are unsure.
- Step 3 exits 0.
- `psql "$DATABASE_URL" -c "\dt"` against **prod** now lists the tables (it listed none in Part A).
- `npx wrangler secret list --env prod --name covera-api-prod` lists all seven names.
- `npx wrangler secret list --name covera-api` is **unchanged** — dev's bindings were not touched.

### E2 — Verify prod before pointing anyone at it

```bash
BASE=https://api.coveralog.com
curl -s -o /dev/null -w "auth-missing  %{http_code}\n" "$BASE/users"
curl -s -H "Authorization: Bearer bogus" "$BASE/users" | head -c 200; echo
curl -s -o /dev/null -w "db-probe      %{http_code}\n" "$BASE/field/ingest/bogustoken"
curl -s "$BASE/openapi.json" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).servers))"
```

**Accept — all four:**

| Command | Expected | What it proves |
| --- | --- | --- |
| `GET /users` | `401` | the worker is reachable and the auth guard runs |
| `GET /users` with `Bearer bogus` | `401` with code `AUTH_SESSION_EXPIRED` | the `supabase` binding exists and reached Supabase |
| `GET /field/ingest/bogustoken` | `404` | the `db` binding exists **and** prod's schema is migrated |
| `GET /openapi.json` → `servers` | `[{ url: "https://api.coveralog.com" }]` | `API_PUBLIC_URL` is set for prod |

The R2 bindings are covered by the first three: `s3Middleware` is mounted on `*` and throws before
the handler if any `R2_*` value is missing, so a `401`/`404` is only possible when all four are
present.

A `500` with `meta.origin: "BOOTSTRAP"` means a binding is missing — `meta.missing` names it. Fix and
re-probe. Confirm dev is still `401` at the same time: prod coming up must not disturb it.

### E3 — Give prod its first admin, and record the frontend hand-off

Prod's API is live and its database has the schema, but it has no users — the API rejects every
request until an admin row exists.

- Supabase (prod) → Authentication → invite yourself / create the first admin user
- Then confirm prod is usable end to end with a real token: sign in against prod's Supabase project
  and call prod's API with that session's JWT (`GET /users` should be `200`, not `401`). This is the
  cross-project check from §2 in its real form — a `401` here means the JWT came from a different
  project than the API verifies against (D16).

**There is no prod frontend to point at prod yet** (D15 — a separate ticket). The dev frontend at
`covera.josutic-sutic.workers.dev` stays pointed at dev and keeps working; do not repoint it. What you
leave behind for that ticket is the recorded contract: `covera/docs/environments.md` (Part F3) holding
prod's five `VITE_*` values, the two pairing rules, and the instruction to regenerate the client from
prod's `/openapi.json`.

**Accept:**
- A `GET /users` from a browser or `curl` carrying a **prod** session's JWT returns `200`.
- Dev is unaffected: `https://covera-api.josutic-sutic.workers.dev/users` is still `401` without a
  token, and `https://covera.josutic-sutic.workers.dev` still loads and signs in against dev.

If the invite email is part of your flow, note that prod's Supabase project has the prod redirect
URLs from Part A4, so the link lands on `https://coveralog.com/update-password` — a URL the prod
frontend will serve once that ticket lands.

### E4 — Let the pipelines take over

From here, merges are the only way either environment changes.

- Merge the feature branch into `develop` → **Deploy development** runs against `covera-api` and
  dev's database. The result should be identical to the worker already serving there.
- Merge `develop` into `main` → **Deploy production** runs against `covera-api-prod` and prod's
  database.

**Accept:**
- The `develop` run's deploy step names the worker **`covera-api`**.
- The `main` run's deploy step names the worker **`covera-api-prod`**.
- `https://covera-api.josutic-sutic.workers.dev/users` is still `401` after both runs — dev's data
  and bindings were never touched.

### E5 — Confirm both environments, side by side

```bash
for BASE in https://covera-api.josutic-sutic.workers.dev https://api.coveralog.com; do
  echo "== $BASE"
  curl -s -o /dev/null -w "  /users           %{http_code}\n" "$BASE/users"
  curl -s -o /dev/null -w "  /field/ingest    %{http_code}\n" "$BASE/field/ingest/bogustoken"
  curl -s "$BASE/openapi.json" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log('  servers: '+JSON.parse(s).servers[0].url))"
done
```

**Accept:** the first host reports its own `covera-api.josutic-sutic.workers.dev` server URL and the
second reports `api.coveralog.com`. If they match, `API_PUBLIC_URL` reached only one of them.

Then the CORS separation, which is the check people skip and the one that catches a copy-pasted
`vars` block:

```bash
BASE=https://covera-api.josutic-sutic.workers.dev
curl -s -D - -o /dev/null -H "Origin: https://covera.josutic-sutic.workers.dev" "$BASE/users" | grep -i access-control-allow-origin
curl -s -D - -o /dev/null -H "Origin: https://coveralog.com" "$BASE/users" | grep -i access-control-allow-origin
```

**Accept:** the first prints `access-control-allow-origin: https://covera.josutic-sutic.workers.dev`
— dev's own web app must keep working, which is the whole reason it is in the allowlist; the second
prints **nothing** — prod's origin must be rejected by dev. The failure mode is silent (the request
still returns `401`, just without the header), and only a browser notices.

---

## 10. Verify both environments side by side

The §8 E5 loop is the check. Run it once more a day later, after both pipelines have deployed at
least once on their own, to confirm the separation survives a normal deploy:

```bash
for BASE in https://covera-api.josutic-sutic.workers.dev https://api.coveralog.com; do
  echo "== $BASE"
  curl -s -o /dev/null -w "  /users           %{http_code}\n" "$BASE/users"
  curl -s -o /dev/null -w "  /field/ingest    %{http_code}\n" "$BASE/field/ingest/bogustoken"
  curl -s "$BASE/openapi.json" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log('  servers:',JSON.parse(s).servers))"
done
```

Expected: dev reports `servers: [{"url":"https://covera-api.josutic-sutic.workers.dev"}]`; prod
reports `api.coveralog.com`. If they are the same, `API_PUBLIC_URL` is set on only one of them.

**The data-separation check that matters most:** create a row through the dev API, then

```bash
# with each DATABASE_URL exported in turn
psql "$DEV_DATABASE_URL"  -c "select count(*) from users;"
psql "$PROD_DATABASE_URL" -c "select count(*) from users;"
```

The dev count must have moved and the prod count must not have.

---

## 11. Rollback

Nothing existing is modified by this migration — no worker is renamed, re-pointed or deleted, and no
existing database or bucket is touched. So the only thing that can go wrong is **prod** being
misconfigured, and the undo for that is always the same: prod's worker is new and its resources are
new, so if it misbehaves you simply stop using it and keep serving from dev's worker while you fix it.

| Broke at | Undo |
| --- | --- |
| E1 (prod's schema migration) | it only ever ran against prod's own empty database; nothing to undo, re-run it after fixing |
| E1 (prod's bindings) | `npx wrangler secret bulk --env prod` again with corrected values — prod's worker has no other consumers |
| E2 (prod unhealthy) | nothing points at it yet. Fix and re-run; dev is unaffected throughout |
| E3 (web app broken on the custom domain) | revert the web app's API base URL. Dev's API is untouched |
| E4 (a bad prod deploy reaches `main`) | `npx wrangler rollback --name covera-api-prod`, or `git revert` on `main` |

Worker versions are immutable and listable, so a code regression on either environment is a
one-command rollback: `npx wrangler rollback --name <worker>`.

The existing worker has no rollback story *because it needs none*: it is not modified, so its
behaviour cannot regress as a result of this migration. If it ever does need one,
`npx wrangler rollback --name covera-api` is available.

---

## 12. Part F — The frontend (`covera`) — configuration only

**Automation for the frontend is deliberately out of scope** (your call — a separate ticket). Today it
deploys when you press "rebuild" on the worker in the Cloudflare dashboard, and that stays true after
this feature. What this part does is make sure that the frontend's **environment contract** (§2) is
satisfied, and that nothing in the repo would make a future prod build impossible.

### F1 — [covera] Declare the missing Vite env var

`VITE_R2_IMAGE_URL` is read in three components (`RoomPhotoItem`, `IncidentItemEvidence`,
`IncidentProofsPage`) and in their tests, but it is **not declared** in `src/vite-env.d.ts`, while the
other four `VITE_*` vars are. That is a pre-existing inconsistency, not a prod blocker — but it is the
variable most likely to be mis-set for prod (see §2), so declaring it makes the contract visible in
the repo.

Add to the `ImportMetaEnv` interface in `src/vite-env.d.ts`, alongside the existing four:

```ts
  readonly VITE_R2_IMAGE_URL: string;
```

**Accept:** `grep -c "VITE_R2_IMAGE_URL" src/vite-env.d.ts` → `1`, and `npm run gate` is green.

### F2 — [covera] Confirm the dev frontend's `.env`

The dev frontend already builds and works, so its `.env` is already correct for dev. Confirm — do not
change — that the five values in §2's dev column match what is in `.env`. The one to check with care
is `VITE_SUPABASE_URL`: it must be the **same project** whose URL is in the backend's `development`
GitHub Environment.

**Accept:** the five `VITE_*` values in `covera/.env` are the dev column of §2, and
`https://covera.josutic-sutic.workers.dev` still loads and can sign in.

### F3 — [covera] Record what a prod build will need

Do **not** build the prod frontend in this feature. Instead, write the requirements down where the
next ticket will find them — append to `covera/README.md` (or a short `docs/environments.md` in that
repo):

- prod's five `VITE_*` values, from §2's prod column
- that a prod build is a **separate build artifact** (Vite inlines them), so the dev frontend and the
  prod frontend cannot be the same bundle
- that prod's R2 bucket needs **public access** and its `pub-*.r2.dev` URL as `VITE_R2_IMAGE_URL`
- that this depends on the backend's prod environment existing first (Parts A–C here)

**Accept:** the notes exist in the `covera` repo and name all five prod values.

### F4 — [covera-hono] Confirm the generated client's default is harmless

`covera/src/api/generated/requests/client.gen.ts` bakes in
`baseUrl: 'https://covera-api.josutic-sutic.workers.dev'` — dev's API. Every call site overrides this
with `VITE_BASE_URL` (`covera/src/lib/api/api.ts`), so it is a default, not the value actually used.
**Do not edit the generated file** — it is regenerated from the OpenAPI document.

Confirm the override is universal rather than trusting it:

```bash
cd ../covera
grep -rn "publicApi\|withAuth" src --include=*.ts --include=*.tsx | grep -v "lib/api/api.ts" | head
```

Every API call should go through `publicApi()` / `withAuth()`, which set `baseUrl: BASE_URL`. If any
call constructs a client directly and inherits the baked-in dev URL, that call would hit dev even from
a prod build — note it for the frontend ticket.

**Accept:** the grep shows callers using `publicApi`/`withAuth`; any direct construction is recorded
as a finding for the frontend ticket. No file changes in this step.

### F5 — [covera] Regenerate the client after the backend's prod docs exist

Deferred to the frontend ticket on purpose: the generated client comes from `/openapi.json`, and prod's
document is not live until Part E. Note it as the first step of that ticket.

**Accept:** noted in F3's file.

---

## 13. What the code plan does, and when to run it

Order, stated plainly:

1. **Parts A–D** here — create prod's Supabase project, prod's R2 bucket, the Cloudflare token, and
   the GitHub Environments and rulesets. Nothing deploys yet.
2. **Code plan phases 1–3** — the `wrangler.toml` environments, the per-request config, and the two
   workflows. Phases 1–3 are what make `npm run deploy:prod` in E1 mean anything: before them,
   `wrangler.toml` has no `[env.prod]` block.
3. **Part E** — bring prod up and verify it.
4. **Part F** any time — it touches the other repo and changes no backend behaviour. Its step F5 is a
   note whose content depends on prod's API being live (step 3).

Once phases 1–3 are merged and Parts A–D are done, `develop` and `main` can both be deployed at any
time; there is no ordering constraint between them, because they write to different workers,
different databases and different buckets. That is the difference this model buys: the migration has
no critical moment.

The frontend keeps working throughout: nothing in this feature changes what dev points at, and prod's
frontend is a separate ticket.
