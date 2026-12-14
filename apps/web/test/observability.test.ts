import { describe, expect, it } from "vitest";
import { handle } from "../src/api/http.js";
import { log, redact, reportError, setErrorReporter } from "../src/server/observability.js";

describe("observability", () => {
  it("logs one JSON line and redacts secrets and emails", () => {
    const lines: string[] = [];
    process.env.LOG_LEVEL = "info";
    log("info", "hello", { userId: "u1", email: "a@b.com", nested: { apiKey: "sk-1", ok: 1 } }, (l) => lines.push(l));
    delete process.env.LOG_LEVEL;
    const out = JSON.parse(lines[0]!);
    expect(out).toMatchObject({ level: "info", message: "hello", userId: "u1", email: "[redacted]", nested: { apiKey: "[redacted]", ok: 1 } });
    expect(redact({ authorization: "Bearer x" })).toEqual({ authorization: "[redacted]" });
  });

  it("filters below the minimum level", () => {
    const lines: string[] = [];
    process.env.LOG_LEVEL = "warn";
    log("info", "quiet", {}, (l) => lines.push(l));
    log("error", "loud", {}, (l) => lines.push(l));
    delete process.env.LOG_LEVEL;
    expect(lines).toHaveLength(1);
  });

  it("reports unexpected errors with a request id, but not expected ones", async () => {
    const seen: { error: unknown; ctx: Record<string, unknown> }[] = [];
    const prev = setErrorReporter((error, ctx) => void seen.push({ error, ctx }));
    try {
      const res = await handle(async () => { throw new Error("boom"); });
      expect(res.status).toBe(500);
      const id = res.headers.get("x-request-id")!;
      expect((await res.json()).error.message).toContain(id);
      expect(seen).toHaveLength(1);
      expect(seen[0]!.ctx.requestId).toBe(id);
    } finally {
      setErrorReporter(prev);
    }
  });

  it("a failing reporter never breaks the response", async () => {
    const prev = setErrorReporter(() => { throw new Error("reporter down"); });
    try {
      await expect(reportError(new Error("x"))).resolves.toBeUndefined();
      expect((await handle(async () => { throw new Error("boom"); })).status).toBe(500);
    } finally {
      setErrorReporter(prev);
    }
  });
});
