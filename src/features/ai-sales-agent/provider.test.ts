// [CUSTOM — Angkon's fork] AI Sales Agent provider tests
// (feature 6 of 8, 2026-12-27; registry row 28). Mocked fetch —
// no real provider is ever called in tests.

import { describe, expect, it, vi } from "vitest";
import {
  callProvider,
  DEFAULT_BASE_URL,
  resolveProviderConfig,
  validateBaseUrl,
  type ProviderConfig,
} from "./provider";

const CONFIG: ProviderConfig = {
  apiKey: "test-key-not-real",
  baseUrl: "https://provider.example/v1",
  model: "test-model",
  pricePer1kUsd: null,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("provider config (env names only)", () => {
  it("no key = null config (AI unavailable, nothing sends)", () => {
    expect(resolveProviderConfig({ model: null, baseUrl: null }, {})).toBeNull();
    expect(
      resolveProviderConfig({ model: null, baseUrl: null }, { AI_AGENT_API_KEY: "  " }),
    ).toBeNull();
  });
  it("defaults to Gemini OpenAI-compatible endpoint + model", () => {
    const config = resolveProviderConfig(
      { model: null, baseUrl: null },
      { AI_AGENT_API_KEY: "k" },
    );
    expect(config?.baseUrl).toBe(DEFAULT_BASE_URL);
    expect(config?.model).toBe("gemini-2.5-flash");
  });
  it("settings model/base URL win over env; key stays env-only", () => {
    const config = resolveProviderConfig(
      { model: "admin-model", baseUrl: "https://admin.example/v1/" },
      {
        AI_AGENT_API_KEY: "env-key",
        AI_AGENT_MODEL: "env-model",
        AI_AGENT_BASE_URL: "https://env.example/v1",
      },
    );
    expect(config?.model).toBe("admin-model");
    expect(config?.baseUrl).toBe("https://admin.example/v1");
    expect(config?.apiKey).toBe("env-key");
  });
  it("rejects SSRF-ish base URLs", () => {
    for (const bad of [
      "http://provider.example/v1",
      "https://localhost/v1",
      "https://127.0.0.1/v1",
      "https://10.0.0.5/v1",
      "https://192.168.1.1/v1",
      "https://169.254.169.254/latest",
      "https://user:pass@provider.example/v1",
      "not a url",
    ]) {
      expect(validateBaseUrl(bad)).toBeNull();
    }
    expect(validateBaseUrl("https://provider.example/v1/")).toBe(
      "https://provider.example/v1",
    );
  });
});

describe("callProvider (mocked)", () => {
  it("posts chat completions and returns text + usage", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        choices: [{ message: { content: '{"reply":"hi"}' } }],
        usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
      }),
    );
    const result = await callProvider({
      config: CONFIG,
      systemPrompt: "sys",
      messages: [{ role: "user", content: "dam koto?" }],
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(result.text).toContain("hi");
    expect(result.usage?.totalTokens).toBe(120);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://provider.example/v1/chat/completions");
    expect((init.headers as Record<string, string>).Authorization).toBe(
      "Bearer test-key-not-real",
    );
  });
  it("HTTP errors throw typed errors, never partial text", async () => {
    for (const status of [401, 429, 500]) {
      const fetchImpl = vi.fn(async () => jsonResponse({ error: "x" }, status));
      await expect(
        callProvider({
          config: CONFIG,
          systemPrompt: "sys",
          messages: [],
          fetchImpl: fetchImpl as unknown as typeof fetch,
        }),
      ).rejects.toThrow(/HTTP/);
    }
  });
  it("timeout aborts and throws", async () => {
    const fetchImpl = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => {
            const err = new Error("aborted");
            err.name = "AbortError";
            reject(err);
          });
        }),
    );
    await expect(
      callProvider({
        config: CONFIG,
        systemPrompt: "sys",
        messages: [],
        fetchImpl: fetchImpl as unknown as typeof fetch,
        timeoutMs: 10,
      }),
    ).rejects.toThrow(/timed out/);
  });
  it("empty/malformed provider body throws", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ choices: [] }));
    await expect(
      callProvider({
        config: CONFIG,
        systemPrompt: "sys",
        messages: [],
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/no text/);
  });
});
