import { describe, it, expect, afterEach } from "vitest";
import { OpenAPIHono } from "@hono/zod-openapi";
import { runtimeConfig } from "./environment";
import { App } from "@/types";

/**
 * `env(c)` reads `process.env` under Node, which is why these tests set and clear real variables
 * rather than passing a binding object. `bootstrap.test.ts` documents the same behaviour.
 */
const appWith = () => {
  const app = new OpenAPIHono<App>();
  app.get("/config", (c) => c.json(runtimeConfig(c)));
  return app;
};

const saved: Record<string, string | undefined> = {};
const set = (key: string, value: string) => {
  saved[key] ??= process.env[key];
  process.env[key] = value;
};

afterEach(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
    delete saved[key];
  }
});

describe("runtimeConfig", () => {
  it("splits, trims and drops empty CORS entries", async () => {
    set("CORS_ORIGINS", "http://localhost:5173, https://coveralog.com ,");
    set("WEB_ORIGIN", "https://coveralog.com");
    set("API_PUBLIC_URL", "https://api.coveralog.com");

    const res = await appWith().request("/config");

    expect(await res.json()).toEqual({
      corsOrigins: ["http://localhost:5173", "https://coveralog.com"],
      webOrigin: "https://coveralog.com",
      apiPublicUrl: "https://api.coveralog.com",
    });
  });

  it("yields no origins and a relative server when nothing is bound", async () => {
    set("CORS_ORIGINS", "");
    set("WEB_ORIGIN", "");
    set("API_PUBLIC_URL", "");

    const res = await appWith().request("/config");

    expect(await res.json()).toEqual({
      corsOrigins: [],
      webOrigin: "",
      apiPublicUrl: "/",
    });
  });
});
