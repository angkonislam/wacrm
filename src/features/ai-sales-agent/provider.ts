// [CUSTOM — Angkon's fork] AI Sales Agent provider call
// (feature 6 of 8, 2026-12-27; registry row 28).
//
// Provider-agnostic: any OpenAI-compatible chat-completions
// endpoint. Configuration is ENV NAMES ONLY for the key:
//   AI_AGENT_API_KEY   (required for any AI call; never stored
//                       in the DB, never shown in Settings)
//   AI_AGENT_BASE_URL  (optional; default = Gemini's
//                       OpenAI-compatible endpoint below)
//   AI_AGENT_MODEL     (optional; admin can override model +
//                       base URL in Settings, key stays env-only)
//   AI_AGENT_PRICE_PER_1K_TOKENS_USD (optional, cost estimate)
//
// Timeout + fail-safe: any error throws AiProviderError and the
// caller sends NOTHING — the human flow is unaffected and a
// webhook ack never breaks because of the AI.

import type { AiAgentSettings } from "./logic";

/** Gemini OpenAI-compatible endpoint (documented default). */
export const DEFAULT_BASE_URL =
  "https://generativelanguage.googleapis.com/v1beta/openai";
export const DEFAULT_MODEL = "gemini-2.5-flash";
export const PROVIDER_TIMEOUT_MS = 15_000;

export class AiProviderError extends Error {
  readonly code: string;
  constructor(message: string, code = "provider_error") {
    super(message);
    this.name = "AiProviderError";
    this.code = code;
  }
}

export interface ProviderConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  pricePer1kUsd: number | null;
}

/**
 * SSRF guard for admin/env-supplied base URLs: https only, no
 * localhost / private / link-local IP literals, no credentials
 * in the URL. (DNS rebinding is out of scope — the URL is set
 * by the account admin or the deploy env, both trusted, this
 * just stops obvious internal targets.)
 */
export function validateBaseUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".local")) return null;
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254)
    ) {
      return null;
    }
  }
  if (host === "::1" || host.startsWith("[::1")) return null;
  return url.toString().replace(/\/+$/, "");
}

/**
 * Resolve provider config. Settings (model/baseUrl) win over
 * env, env wins over defaults. Returns null when no key is
 * configured — callers treat that as "AI unavailable", which
 * with the OFF defaults means nothing happens at all.
 */
export function resolveProviderConfig(
  settings: Pick<AiAgentSettings, "model" | "baseUrl">,
  env: Record<string, string | undefined> = process.env,
): ProviderConfig | null {
  const apiKey = env.AI_AGENT_API_KEY?.trim();
  if (!apiKey) return null;
  const baseUrl = validateBaseUrl(
    settings.baseUrl || env.AI_AGENT_BASE_URL || DEFAULT_BASE_URL,
  );
  if (!baseUrl) return null;
  const model =
    settings.model?.trim() || env.AI_AGENT_MODEL?.trim() || DEFAULT_MODEL;
  const price = Number(env.AI_AGENT_PRICE_PER_1K_TOKENS_USD);
  return {
    apiKey,
    baseUrl,
    model,
    pricePer1kUsd: Number.isFinite(price) && price > 0 ? price : null,
  };
}

/** True when a key exists (Settings shows configured/not, never
 *  the value). */
export function providerKeyConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return Boolean(env.AI_AGENT_API_KEY?.trim());
}

export interface ProviderUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

/**
 * One chat-completions call. `fetchImpl` is injectable for
 * tests (mocked provider). Throws AiProviderError on timeout,
 * HTTP error, or a malformed response — never returns partial
 * text.
 */
export async function callProvider(args: {
  config: ProviderConfig;
  systemPrompt: string;
  messages: ChatTurn[];
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<{ text: string; usage: ProviderUsage | null }> {
  const fetchImpl = args.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    args.timeoutMs ?? PROVIDER_TIMEOUT_MS,
  );
  let res: Response;
  try {
    res = await fetchImpl(`${args.config.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${args.config.apiKey}`,
      },
      body: JSON.stringify({
        model: args.config.model,
        temperature: 0.2,
        max_tokens: 700,
        messages: [
          { role: "system", content: args.systemPrompt },
          ...args.messages,
        ],
      }),
      signal: controller.signal,
    });
  } catch (err) {
    const aborted =
      err instanceof Error &&
      (err.name === "AbortError" || err.name === "TimeoutError");
    throw new AiProviderError(
      aborted ? "AI provider timed out" : "AI provider unreachable",
      aborted ? "timeout" : "unreachable",
    );
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    // Never echo the provider body (may contain key hints).
    throw new AiProviderError(
      `AI provider returned HTTP ${res.status}`,
      res.status === 401 || res.status === 403
        ? "invalid_key"
        : res.status === 429
          ? "rate_limited"
          : "provider_error",
    );
  }
  let data: unknown;
  try {
    data = await res.json();
  } catch {
    throw new AiProviderError("AI provider returned invalid JSON", "bad_response");
  }
  const root = (data ?? {}) as Record<string, unknown>;
  const choices = Array.isArray(root.choices) ? root.choices : [];
  const first = (choices[0] ?? {}) as Record<string, unknown>;
  const message = (first.message ?? {}) as Record<string, unknown>;
  const text = typeof message.content === "string" ? message.content : "";
  if (!text.trim()) {
    throw new AiProviderError("AI provider returned no text", "bad_response");
  }
  let usage: ProviderUsage | null = null;
  if (root.usage && typeof root.usage === "object") {
    const u = root.usage as Record<string, unknown>;
    const prompt = Number(u.prompt_tokens ?? u.input_tokens ?? 0);
    const completion = Number(u.completion_tokens ?? u.output_tokens ?? 0);
    const total = Number(u.total_tokens ?? prompt + completion);
    if ([prompt, completion, total].every(Number.isFinite)) {
      usage = {
        promptTokens: Math.max(0, Math.round(prompt)),
        completionTokens: Math.max(0, Math.round(completion)),
        totalTokens: Math.max(0, Math.round(total)),
      };
    }
  }
  return { text, usage };
}
