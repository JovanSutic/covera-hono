import { env } from "hono/adapter";
import type { Context } from "hono";
import { App } from "@/types";

/**
 * The per-environment runtime values, read per request.
 *
 * `env(c)` is Hono's multi-runtime adapter: on Cloudflare it returns `c.env` (the worker's
 * bindings, including `[vars]`), and on Node — where the test suite and any local run live — it
 * falls back to `process.env`. Both are correct for their runtime; that is the point of using it
 * rather than reading `c.env` directly, which is `undefined` under Node.
 *
 * Read per request, never at module load: a module-level snapshot would freeze whichever
 * environment happened to boot the isolate first.
 */
export const runtimeConfig = (c: Context<App>) => {
  const e = env<App["Bindings"]>(c);
  return {
    /** Comma-separated. Parsed and trimmed; empty entries dropped. */
    corsOrigins: (e.CORS_ORIGINS ?? "")
      .split(",")
      .map((o) => o.trim())
      .filter(Boolean),
    webOrigin: e.WEB_ORIGIN ?? "",
    /**
     * The public URL of *this* deployment, used as the OpenAPI `servers` entry. Falls back to
     * `"/"` (a relative server) rather than throwing: a missing value degrades the docs page,
     * it does not break the API, and a 500 on `/openapi.json` would be worse than a wrong link.
     */
    apiPublicUrl: e.API_PUBLIC_URL || "/",
  };
};
