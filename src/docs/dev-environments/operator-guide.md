# Operator guide — from here to both environments live

Click-level steps for everything between "Parts A and B are done" and "both pipelines deploy".
The runbook (`../dev-environments.md`) says *what* each part achieves; this file says *where to go,
what to click, and what you should see*. Where they disagree, the deltas in §0 win — they record
decisions you made on 2026-12-08.

**Ground rules for this file**

- Never paste a secret value into this file, a chat, a ticket or a PR. This file is only for public
  facts (hosts, bucket names, account ids, version ids) and for the "fill in" table in §15.
- Every value you need is already in `.env.prod` or `.env.dev`, and both are gitignored.
- Run commands from the repo root: `C:/Users/Jovan/Desktop/bets/covera-hono`.
- Bash snippets below are for Git Bash (the `! command` prefix in this session works). PowerShell
  equivalents are given where the syntax differs.

---

## 0. Where you are, and the four deltas from the runbook

| Part | State |
| --- | --- |
| A — prod Supabase project | ✅ created, verified reachable, **0 public tables** |
| B — prod R2 bucket | ✅ created (`prod-covera-photos`), empty |
| C — Cloudflare facts | ⏳ account id known, **deploy token not created yet** (§1), zone unconfirmed (§2) |
| D — GitHub | ❌ not started (§6, §7) |
| Phase 3 code | ✅ committed (`7ca3f85`), **not pushed** (§4, §5) |
| Phase 4 (prod bring-up) | ❌ not started (§8–§13) |

**Deltas from the runbook — these are decisions, not mistakes. Do not "fix" them back.**

1. **One account-wide R2 token, shared by beta and prod.** `R2_ACCESS_KEY_ID` and
   `R2_SECRET_ACCESS_KEY` are the same in `.env.dev` and `.env.prod`, and the token can read every
   bucket in the account. Runbook B2 says not to do this. Consequence: **`R2_BUCKET_NAME` is the only
   thing keeping a prod write out of beta's bucket** — always source `.env.prod` for a prod command.
2. **The prod bucket is `prod-covera-photos`**, not the runbook's `covera-prod`. Runbook B1/B4 and
   phase 4's step 4.6 accept still say `covera-prod`; read them as `prod-covera-photos`.
3. **prod's `DATABASE_URL` password has two literal `%` written as `%25`.** postgres.js
   `decodeURIComponent`s the password field, so a raw `%` throws `URIError: URI malformed` before any
   socket opens. Whenever you re-enter that URI — the dashboard, a GitHub secret, a shell export —
   keep it exactly as it is in `.env.prod`.
4. Dev is called **beta** in conversation; in the code and the runbook it is `dev` / `development`.

**Standing rule for the rest of this guide:** two files, two targets.

```bash
set -a; . ./.env.dev;  set +a    # beta's values into this shell
set -a; . ./.env.prod; set +a    # prod's values into this shell
```

A shell can only hold one set at a time. Re-source before every command whose target matters, and
for anything that writes, run the check in that step first (the DB host print in §9).

---

## 1. Step 1 — The Cloudflare deploy token (runbook C3)

It is account-scoped, not per-environment: **one token goes into both GitHub Environments.**

**You already have one — the `covera` build token.** Reusing it is fine: C3 needs a *working* deploy
credential, not a newly minted one. Check two things first, at
<https://dash.cloudflare.com/profile/api-tokens> (the list shows a Permissions column and an Expires
column per token):

- its **Permissions** must cover all five rows in step 4 below, and
- its **Expires** must be a far date or "No expiry".

If either is wrong, **create a new custom token** with steps 1–8 rather than editing the existing
one — editing it would change what the frontend's build authenticates with. If both are right, skip
to **step 9** (paste it into both env files) and **step 10** (verify).

**Settled 2026-12-08 — reuse, nothing to add.** The token in use is the `covera` build token. Its
account policy covers Workers Scripts (proven by 6 months of deploys), and its Zone policy is
*Workers Routes **Write** + SSL and Certificates Write*, scoped to **All zones**. "Write" is this UI's
name for the Edit level, so the custom-domain attach in §9 is covered — and that is the only Zone
operation this feature performs.

Two harmless consequences, so you do not chase them:

- There is no plain `Zone: Read`, so `npx wrangler zones list` in §2 may answer `403`. Expected —
  skip that check and let §9's deploy be the proof that the zone is reachable.
- `SSL and Certificates Write` is broader than this feature needs and is shared with the frontend's
  build. Optional tightening to remove later; leave it for now.

1. Open <https://dash.cloudflare.com/profile/api-tokens>.
2. **Create Token** → in the templates list, find **Custom token** → **Get started**.
3. **Token name**: `covera-deploy-dev-and-prod`.
4. **Permissions** — three dropdowns per row. Add exactly these five:

   | # | Group | Resource | Level |
   | --- | --- | --- | --- |
   | 1 | Account | Workers Scripts | Edit |
   | 2 | Account | Workers R2 Storage | Edit |
   | 3 | Account | Account Settings | Read |
   | 4 | Zone | Workers Routes | Edit |
   | 5 | Zone | Zone | Read |

5. **Account Resources**: Include → your account.
6. **Zone Resources**: Include → **Specific zone** → `coveralog.com`.
7. **Client IP Address Filtering** and **TTL**: leave at their defaults. (A TTL means the token
   silently expires and every deploy starts failing; if you set one, put the date in §15.)
8. **Continue to summary** → check the five rows read as above → **Create Token**.
9. **Copy the token now** — Cloudflare shows it once. Paste it into **both** files:

   ```
   CLOUDFLARE_API_TOKEN=<the token>      # in .env.prod AND .env.dev
   ```

10. **Verify** (runbook C3's accept). Git Bash:

    ```bash
    set -a; . ./.env.prod; set +a
    npx wrangler whoami
    ```

    PowerShell:

    ```powershell
    Get-Content .env.prod | ForEach-Object { $p = $_ -split '=', 2; if ($p.Count -eq 2 -and $p[0] -notmatch '^\s*#') { Set-Item "env:$($p[0])" $p[1].Trim('"') } }
    npx wrangler whoami
    ```

    ✅ It lists your account **without** prompting for a login. If it says "You are not
    authenticated", the token line did not load — check the sourcing command.

    ⚠️ Note: this token is now also live in your shell. Anything you run after sourcing gets prod's
    credentials; the host print in §9 is what keeps you honest about which database you are on.

---

## 2. Step 2 — Confirm the account id and the zone (runbook C1/C2)

1. `npx wrangler whoami` → the **Account ID** must be
   `8ec2783b6b3ceb67003d7f8e0980cfa1` (already in both `.env` files, read off the R2 endpoint).
   *If it differs*, that R2 bucket lives in a different account than the worker — stop and say so.
2. `npx wrangler zones list` → the output must contain **`coveralog.com`**.

   - ✅ present: nothing to do; `api.coveralog.com` can be attached by `wrangler deploy` in §9.
   - ❌ absent: the custom domain cannot be attached automatically. Continue anyway — after §9's
     deploy, attach it by hand: Cloudflare dashboard → **Workers & Pages** → `covera-api-prod` →
     **Settings** → **Domains & Routes** → **Add** → **Custom domain** → `api.coveralog.com`.

   ⚠️ **prod has no fallback URL.** `wrangler.toml` sets `workers_dev = false` for `[env.prod]`, so
   the worker is reachable **only** through `api.coveralog.com`. If the custom domain has not attached
   — wrong zone, missing route permission, or a certificate still provisioning — prod answers
   *nowhere* and every probe in §10 fails at once. That is the expected shape of a domain problem,
   not a broken deploy: check **Settings → Domains & Routes** on `covera-api-prod` and let the
   certificate finish before re-probing.

   **Before §9, glance at DNS → Records** for the zone: if a record named `api` already exists
   (an `A`/`CNAME` from some earlier experiment), remove it first. Attaching a Worker custom domain
   creates its own record, and a pre-existing one with that name makes the attach fail — with an
   error that reads like a wrangler problem rather than a DNS one.

---

## 3. Step 3 — Give prod's bucket public read access (runbook B4)

Required, not optional: the frontend renders photos as `${VITE_R2_IMAGE_URL}/${storageKey}` — a plain
public URL. Uploads keep working without this and every image renders broken, which looks like a
frontend bug.

1. Cloudflare dashboard → **R2** → **Object Storage** → click the **`prod-covera-photos`** bucket.
2. **Settings** tab → **Public access** section → **R2.dev subdomain** → **Allow access** / **Enable**.
3. Copy the URL it gives you: `https://pub-<hash>.r2.dev`. This is prod's `VITE_R2_IMAGE_URL`
   (phase 5). Put it in §15 — it is public, so it is safe to write down.
4. **Verify:**

   ```bash
   curl -s -o /dev/null -w "%{http_code}\n" https://pub-<hash>.r2.dev/
   ```

   ✅ any Cloudflare response — a `404` is the expected answer for a missing key and proves the public
   endpoint is answering.

   **Verified 2026-12-08** for prod: `https://pub-18ab2d3896e84d53a9956bf1b7d9d1df.r2.dev` answers,
   with a Cloudflare `404` page for a missing key. Two things not to mistake for faults later: the
   bucket is empty, so a `404` is all this endpoint *can* show; and `r2.dev` never exposes bucket
   listing, so `?list-type=2` also answers `404` by design.

> **Where this URL is used, and why it is not in the backend.** Nothing in `covera-hono` reads it —
> verified: no `VITE_R2_IMAGE_URL`, `pub-` or `r2.dev` anywhere in `src`. The API's whole R2 knowledge
> is `R2_ENDPOINT_URL`, the two keys and `R2_BUCKET_NAME`: it presigns with them
> (`apartments.service.ts`, `PutObjectCommand` + `getSignedUrl`) and stores a bare `storage_key`
> (`apartment-images`, `claim-evidence`). A bare key is environment-agnostic — the **prefix** is the
> frontend's job, and the frontend builds it as
> `${import.meta.env.VITE_R2_IMAGE_URL}/${storageKey}` in `RoomPhotoItem`, `IncidentItemEvidence` and
> `IncidentProofsPage`. Because Vite **inlines** `VITE_*` at build time, this value belongs to prod's
> **frontend build** and to `covera/docs/environments.md` (phase 5, F3) — nowhere else.
>
> One exception worth knowing: the field flow uses the backend's own signed `downloadUrl` as-is
> (`FieldBaselineReference` — a five-minute, asset-scoped URL that must *not* be prefixed). Those are
> signed with that environment's R2 credentials, so they point at the right bucket with no frontend
> configuration at all.

5. For parity, confirm beta's bucket (`apartment-photos`) has the same setting — it must, since beta's
   images render today.

> The `r2.dev` URL is rate-limited by Cloudflare and intended for development. It is fine at this
> scale. If you later want production-grade delivery, connect a custom domain to the bucket and
> change `VITE_R2_IMAGE_URL` — one value, in the frontend's prod build.

---

## 4. Step 4 — Commit the local housekeeping, then push the branch

The `.gitignore` fix (`.env.*` is now ignored — before it, `.env.prod` would have been committed) is
still uncommitted. Commit it, together with this guide, as one non-code commit:

```bash
git add .gitignore src/docs/dev-environments/operator-guide.md
git commit -m "docs(57): ignore .env.* and add the operator guide for parts C-E"
git push origin feature/57_dev-environment-setup
```

✅ **Nothing deploys from this push.** `deploy.yml` triggers on push to `main` only and
`deploy-dev.yml` on push to `develop` only, so a feature-branch push runs no workflow at all. Check
the repo's **Actions** tab: it should stay empty.

---

## 5. Step 5 — The guard probe: a deliberate PR into `main` (phase 3, step 3.5, part 1)

Do this **before** creating the rulesets (§7), because GitHub's required-check picker only offers
checks that have already reported at least once. The plan puts D before 3.5; the order is swapped
here for that reason, and the end state is identical.

1. Open
   <https://github.com/JovanSutic/covera-hono/compare/main...feature/57_dev-environment-setup>
   *(base `main`, compare `feature/57_dev-environment-setup` — this wrong-base PR is the point).*
2. **Create pull request**. Title: `DO NOT MERGE — guard probe`.
3. Wait ~2 minutes, then open the **Checks** section. Expect **two** checks:

   | Check | Expected | Why |
   | --- | --- | --- |
   | `CI / ci` | ✅ **passes** — `npm ci`, then `Gate` runs `gate:openapi` | the branch's own code is green |
   | `Guard main / source-branch` | ❌ **fails** | the head branch is not `develop` |

4. Open the failed check's log. It prints:

   ```
   PR head branch: feature/57_dev-environment-setup
   ::error::Pull requests into main must come from develop, not 'feature/57_dev-environment-setup'.
   ```

   (The runbook's step 3.5 accept quotes this as "PR head requests into main…" — the workflow is
   authoritative, and it says "Pull requests into main…".)

5. **Leave the PR open** until §7, where the ruleset makes its merge button go red.

**If `CI / ci` fails:** read the failing step. `npm ci` failing is an environment problem; the `Gate`
step failing is a real code problem — stop and report it rather than merging anything.

**If `Guard main / source-branch` passes:** the workflow did not trigger. Check that
`.github/workflows/guard-main.yml` is on the branch and that its `on.pull_request.branches` is `main`.

---

## 6. Step 6 — The two GitHub Environments (runbook D1)

Open <https://github.com/JovanSutic/covera-hono/settings/environments> → **New environment**.

### 6a. `development` — beta's values, from `.env.dev`

Name it exactly **`development`** → **Configure environment**. Under **Environment secrets** →
**Add secret**, add these eight, one at a time:

| Secret name | Value comes from |
| --- | --- |
| `DATABASE_URL` | `.env.dev` |
| `SUPABASE_URL` | `.env.dev` |
| `SUPABASE_SERVICE_ROLE_KEY` | `.env.dev` |
| `R2_ENDPOINT_URL` | `.env.dev` |
| `R2_ACCESS_KEY_ID` | `.env.dev` |
| `R2_SECRET_ACCESS_KEY` | `.env.dev` |
| `R2_BUCKET_NAME` | `.env.dev` — `apartment-photos` |
| `CLOUDFLARE_API_TOKEN` | §1's token |

**Typing eight values by hand is where mistakes happen.** To copy one without printing it to the
screen, use this and replace `NAME` with the secret's name (PowerShell):

```powershell
(Select-String '^NAME=' .env.dev).Line -replace '^NAME=','' -replace '"','' | Set-Clipboard
```

Then paste into the GitHub secret box. Quote-stripping is included on purpose: the values in both
files are wrapped in `"`, and the quotes must not travel.

### 6b. `production` — prod's values, from `.env.prod`

Same again, named exactly **`production`**, with the same eight names, taking each value from
`.env.prod`.

⚠️ **`DATABASE_URL` must be copied from the file, never retyped.** It contains `%25` in the password;
a plain `%` there reproduces the `URIError: URI malformed` failure that was already caught once, and
it will look like a prod outage rather than a typo.

### 6c. One repo-level secret

<https://github.com/JovanSutic/covera-hono/settings/secrets/actions> → **New repository secret**:

| Name | Value |
| --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | `8ec2783b6b3ceb67003d7f8e0980cfa1` |

(`CLOUDFLARE_ACCOUNT_ID` is repo-level, per D1. `CLOUDFLARE_API_TOKEN` is per-environment even though
the value is the same — those are the *data* credentials that differ, and that is the point of D1.)

### Accept

- Both environment pages list the same **eight** names.
- Spot-check that the two differ: `SUPABASE_URL` ends in a different project ref, `R2_BUCKET_NAME` is
  `apartment-photos` vs `prod-covera-photos`.
- Cross-check `development` against the live worker — it should be exactly what beta already uses:

  ```bash
  set -a; . ./.env.dev; set +a
  npx wrangler secret list --name covera-api
  ```

  ✅ Seven names, matching the seven non-Cloudflare names above.

---

## 7. Step 7 — The two rulesets (runbook D2/D3)

Open <https://github.com/JovanSutic/covera-hono/settings/rules> → **Rulesets** → **New branch ruleset**.

### 7a. `develop`

- **Ruleset Name**: `develop-protection`
- **Enforcement status**: **Active**
- **Target branches** → **Add target** → **Include by pattern** → `develop`
- Tick **Require a pull request before merging**
  - **Required approvals**: see the warning below.
- Tick **Require status checks to pass** → **Add checks** → search `ci` → add the `CI` workflow's
  `ci` job. *(It may render as `CI / ci`; what gets stored is the job name `ci`.)*
- Tick **Block force pushes**
- **Create**

### 7b. `main`

- **Ruleset Name**: `main-protection`
- **Enforcement status**: **Active**
- **Target branches** → **Include by pattern** → `main`
- Tick **Require a pull request before merging**
  - **Required approvals**: see the warning below.
- Tick **Require status checks to pass** → **Add checks** → add **both** `ci` **and** `source-branch`
- Tick **Require linear history**
- Tick **Block force pushes** and **Restrict deletions**
- **Create**

> ⚠️ **Required approvals — read before you save.** GitHub does not let you approve your own pull
> request. If you are the only person with write access to this repo, **1 required approval locks you
> out of ever merging into `develop` or `main`**, and therefore out of deploying. Two ways out, pick
> one:
> - set **Required approvals** to `0` (the PR requirement and the checks still apply), or
> - keep `1` and add yourself to the ruleset's **Bypass list** (Repository admin role).
>
> The runbook says 1 approval; that assumes a second reviewer exists. Set `0` now if it does not.

### Accept — and this is also step 3.5's last part

Go back to the open PR from §5 and refresh. The merge button must now be **disabled**, with one of:

- *"Required status check 'source-branch' is expected"*, or
- *"Some checks were not successful"*.

If the button is still green, the ruleset did not take effect: check that it is **Active**, that its
target pattern matches `main`, and that **both** checks were added — an unenforced guard is worse
than none, because you would believe it was enforced.

Then **close the pull request** (Comment → *Close pull request*). Do not merge it.

---

## 8. Step 8 — E0: record the baseline of the worker you are not touching

```bash
set -a; . ./.env.dev; set +a
npx wrangler deployments list --name covera-api
npx wrangler secret list --name covera-api
curl -s -o /dev/null -w "beta /users: %{http_code}\n" https://covera-api.josutic-sutic.workers.dev/users
```

✅ `beta /users` prints **401**. Write the version id and the seven secret *names* into §15 — they are
the comparison for §13. (Names and version ids are not secrets; the values are never shown by
Cloudflare anyway.)

---

## 9. Step 9 — E1: deploy prod, migrate prod's schema, push prod's bindings

**All four commands below run with `.env.prod` sourced.** Re-source at the start even if you sourced
it a moment ago.

```bash
set -a; . ./.env.prod; set +a
npx wrangler whoami                      # sanity: the right account
npm run deploy:prod                      # 1. creates covera-api-prod
node -e "const u=new URL(process.env.DATABASE_URL); console.log('host:', u.hostname)"   # 2. the guard
npx drizzle-kit migrate                  # 3. prod's schema
```

**1 — `npm run deploy:prod`.** Creates the new script `covera-api-prod`; the existing `covera-api` is
untouched. The first run attaches `api.coveralog.com` and wrangler may ask you to confirm the custom
domain once — answer yes. (If §2 found the zone is not in this account, this fails; attach the domain
manually as described there and re-run.)

**2 — the host print is not optional.** `drizzle.config.ts` does `import "dotenv/config"`, which loads
`.env` — and dotenv never overwrites a variable already present in the environment. So the exported
prod value wins, which is what you want; but if the export did not take, step 3 silently migrates
**beta**.

✅ Step 2 prints `host: aws-1-eu-west-1.pooler.supabase.com`. If it prints
`aws-0-eu-west-3.pooler.supabase.com`, that is **beta's** database — stop, re-source `.env.prod`, and
start again.

**3 — `npx drizzle-kit migrate`.** 18 migrations apply to prod's empty schema. ✅ exits 0.

> If it fails on the transaction-mode pooler (symptoms: `prepared statement "..." already exists`,
> or an error from drizzle's own `__drizzle_migrations` bookkeeping), get the **session** URL from
> Supabase → **Connect** → *Session pooler* (port `5432`) or *Direct connection*
> (`db.<ref>.supabase.co:5432`), export that as `DATABASE_URL` **with the password still `%25`-encoded**,
> and re-run. Same database, same result — different connection mode.

**4 — push prod's seven bindings** (a worker's first deploy has no secrets, so this is separate):

```bash
node -e 'const k=["DATABASE_URL","SUPABASE_URL","SUPABASE_SERVICE_ROLE_KEY","R2_ENDPOINT_URL","R2_ACCESS_KEY_ID","R2_SECRET_ACCESS_KEY","R2_BUCKET_NAME"];const o={};for(const n of k){const v=process.env[n];if(!v){console.error("missing: "+n);process.exit(1);}o[n]=v;}process.stdout.write(JSON.stringify(o));' \
  | npx wrangler secret bulk --env prod
```

### Accept

- Step 3 exits 0, and prod now has tables (`psql` is not on this machine's Git Bash PATH, so use
  this instead; the pooler supports it):

  ```bash
  node -e "import('postgres').then(async(m)=>{const s=m.default(process.env.DATABASE_URL,{max:1,prepare:false});const r=await s.unsafe('select count(*)::int as n from pg_tables');console.log('tables in prod:',r[0].n);await s.end()})"
  ```

  ✅ more than 0 (it was 0 before this step).
- `npx wrangler secret list --env prod --name covera-api-prod` → all **seven** names.
- `npx wrangler secret list --name covera-api` → **unchanged** from §8. Beta's bindings were not
  touched.

---

## 10. Step 10 — E2: verify prod before anyone points at it

```bash
BASE=https://api.coveralog.com
curl -s -o /dev/null -w "auth-missing  %{http_code}\n" "$BASE/users"
curl -s -H "Authorization: Bearer bogus" "$BASE/users" | head -c 200; echo
curl -s -o /dev/null -w "db-probe      %{http_code}\n" "$BASE/field/ingest/bogustoken"
curl -s "$BASE/openapi.json" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).servers))"
```

| Line | Expected | Proves |
| --- | --- | --- |
| `auth-missing` | `401` | reachable, and the auth guard runs |
| `Bearer bogus` | `401` with code `AUTH_SESSION_EXPIRED` | the `supabase` binding reached Supabase |
| `db-probe` | `404` | the `db` binding exists **and** prod's schema is migrated |
| `servers` | `[{ url: "https://api.coveralog.com" }]` | `API_PUBLIC_URL` reached this worker |

A **`500` with `meta.origin: "BOOTSTRAP"`** means a binding is missing — `meta.missing` names it.
Fix it and re-probe; do not continue while any line is wrong.

At the same time, confirm beta is still `401` on `/users`: prod coming up must not disturb it.

---

## 11. Step 11 — E3: prod's first admin (this is the step the runbook under-specifies)

Prod's database now has the schema but **no `users` row**, and `rolesGuard` looks up a row in `users`
by the Supabase auth id, requiring `role = 'admin'` and `status = 'confirmed'`. Nothing seeds one —
no migration inserts a row and there is no trigger on `auth.users` — and you cannot create it through
`POST /users`, because that endpoint is itself admin-only. So it is two steps: create the auth user,
then insert its row.

**11a. Create the auth user.** Supabase (the **prod** project) → **Authentication** → **Users** →
**Add user** → **Create new user**: your email, a password, tick **Auto Confirm User** → **Create**.
Copy the new user's **UID** (the UUID in the users list).

**11b. Insert its row.** In the same dashboard → **SQL Editor** → New query:

```sql
insert into users (auth_id, email, first_name, last_name, role, status)
values ('<the UID from 11a>', '<your email>', '<first name>', '<last name>', 'admin', 'confirmed');
```

Run it. ✅ "Success. 1 row inserted."

*(`id` and `created_at` fill themselves; `role` and `status` would default to `guest`/`created`, which
is exactly the 403 you would otherwise see.)*

**11c. Prove it end to end.** Sign in against prod's Supabase project (or mint a session however you
normally do), then call prod's API with that session's JWT:

```bash
curl -s -o /dev/null -w "%{http_code}\n" -H "Authorization: Bearer <prod session JWT>" https://api.coveralog.com/users
```

✅ `200`. A `401` here means the JWT came from a different Supabase project than the API verifies
against (runbook §2's silent pairing failure).

**No prod frontend exists yet** (D15 — separate ticket). Do not repoint the beta web app at prod;
leave `covera.josutic-sutic.workers.dev` pointed at beta.

---

## 12. Step 12 — E4: let the pipelines take over (= phase 3 step 3.6 and phase 4 step 4.4)

From here, merges are the only way either environment changes.

1. **PR `feature/57_dev-environment-setup` → `develop`**, merge it. Requires `ci` green (§7a).
   Watch **Actions → Deploy development**: the `Gate`, `Migrate database`, `Push secrets` and
   `Deploy` steps all succeed, and the deploy log names the worker **`covera-api`**, not
   `covera-api-prod`.
   - This run also applies migrations to **beta's** database using the `development` Environment's
     `DATABASE_URL`. Beta already has the schema, so expect "no migrations to apply" or a no-op.
2. **PR `develop` → `main`**, merge it (this is the PR shape `source-branch` allows).
   Watch **Actions → Deploy production**: the deploy log names **`covera-api-prod`**.

### Accept

- The two deploy logs name the two different workers.
- `https://covera-api.josutic-sutic.workers.dev/users` is still `401` after both runs.
- Both `/openapi.json` documents name their own host in `servers`:

  ```bash
  for BASE in https://covera-api.josutic-sutic.workers.dev https://api.coveralog.com; do
    echo "== $BASE"
    curl -s -o /dev/null -w "  /users         %{http_code}\n" "$BASE/users"
    curl -s -o /dev/null -w "  /field/ingest  %{http_code}\n" "$BASE/field/ingest/bogustoken"
    curl -s "$BASE/openapi.json" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log('  servers: '+JSON.parse(s).servers[0].url))"
  done
  ```

  ✅ the first reports `covera-api.josutic-sutic.workers.dev`, the second `api.coveralog.com`. If they
  match, `API_PUBLIC_URL` reached only one of them.

---

## 13. Step 13 — Confirm beta was never disturbed (phase 4 steps 4.5 and 4.6)

```bash
BASE=https://covera-api.josutic-sutic.workers.dev
npx wrangler secret list --name covera-api
curl -s -o /dev/null -w "auth-missing  %{http_code}\n" "$BASE/users"
curl -s -D - -o /dev/null -H "Origin: https://covera.josutic-sutic.workers.dev" "$BASE/users" | grep -i access-control-allow-origin
curl -s -D - -o /dev/null -H "Origin: https://coveralog.com" "$BASE/users" | grep -i access-control-allow-origin
```

✅ the seven secret names are the same as §8's list; `401`; the first CORS line prints
`access-control-allow-origin: https://covera.josutic-sutic.workers.dev`; the second prints
**nothing** (beta must reject prod's origin — the failure is silent, since the request still 401s
without the header, and only a browser notices).

Then the storage separation:

```bash
npx wrangler r2 bucket list      # shows beta's `apartment-photos` and prod's `prod-covera-photos`
```

**Data separation** — with each URL exported in turn, by host:

```bash
psql "$DEV_DATABASE_URL"  -c "select count(*) from users;"
psql "$PROD_DATABASE_URL" -c "select count(*) from users;"
```

if `psql` is not installed locally, the same check through the API: create a user via beta's API and
re-count both. Beta's count moves; prod's must not. Then create one through **prod's** API and repeat.

> **HALT if beta's `/openapi.json` reads `api.coveralog.com`**, or if `secret list --name covera-api`
> shows different names. Either means `--env dev` and `--env prod` resolved to the same worker — the
> one mistake this layout makes possible.

---

## 14. Step 14 — The doc follow-ups, then phase 5

Two documentation updates belong in their own commit, separate from any code:

- `README.md` — the branch model (`feature → develop → main`) and the two URLs.
- `src/docs/backend-blockers-details.md` §"the failure mode to rule out first" — record that there are
  now **two** databases and the host check matters twice as much.

**Phase 5** (the frontend's config, in `C:/Users/Jovan/Desktop/bets/covera`, on branch
`feature/57_develop-env-setup`) can be done any time — it changes no backend behaviour. It needs
§3's `pub-<hash>` URL for the prod column of `covera/docs/environments.md`.

---

## 15. Records — public values only

Fill this in as you go. **Never a secret value** (no keys, passwords, tokens, connection strings).

| Fact | Value |
| --- | --- |
| Cloudflare account id | `8ec2783b6b3ceb67003d7f8e0980cfa1` |
| prod bucket | `prod-covera-photos` |
| prod bucket public URL (`VITE_R2_IMAGE_URL`) | `https://pub-18ab2d3896e84d53a9956bf1b7d9d1df.r2.dev` |
| `coveralog.com` in this account? (C2) | ✅ yes — zone **Active** in this account (2026-12-08), so §9's deploy attaches `api.coveralog.com` itself |
| deploy token — reused (`covera` build token) or new, and its expiry | |
| beta worker `covera-api` version id (E0) | |
| beta secret names (E0) | |
| prod worker `covera-api-prod` first version id | |
| Guard probe PR number / closed | |
| Deploy development run URL | |
| Deploy production run URL | |
| prod `users` row auth_id created (E3) | |

---

## 16. Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `URIError: URI malformed` from postgres.js | `DATABASE_URL` password has a raw `%` | copy it from `.env.prod` unchanged — it carries `%25` |
| `500` with `meta.origin: "BOOTSTRAP"` | a binding is missing | `meta.missing` names it; re-run §9 step 4, then re-probe |
| Log says `You are not authenticated` | the env file was not sourced in *this* shell | re-run the `set -a; . …` line |
| Cloudflare error `10000` / "Authentication error" | the token lacks a permission, or a TTL expired | recheck the five permissions in §1 |
| `wrangler deploy` fails on the custom domain | `coveralog.com` is not in this account | attach the domain manually (§2) |
| migrate fails with `prepared statement … already exists` | transaction-mode pooler on 6543 | use the session/direct URL on 5432 (§9 step 3) |
| Migrated the wrong database | `.env` loaded because prod was not exported | the host print in §9 step 2 is the guard; re-run the migrate against prod |
| Check picker shows no `ci` / `source-branch` | neither check has ever run | do §5 first, then §7 |
| Merge button still green on the probe PR | the ruleset is inactive, mistargeted, or the check is not required | recheck §7's accept |
| Cannot merge your own PR into `develop`/`main` | 1 required approval with no second reviewer | set approvals to `0`, or add yourself to the bypass list (§7) |
| Images render broken in prod's frontend | bucket has no public access | §3 |
| Image URLs point at beta's bucket | `VITE_R2_IMAGE_URL` is beta's | use prod's `pub-<hash>` URL (§3) |
