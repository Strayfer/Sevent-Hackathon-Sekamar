const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const GROQ_MODELS_URL = "https://api.groq.com/openai/v1/models";

export const PRIMARY_TEXT_MODEL = "openai/gpt-oss-120b";
const MODEL_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const EXCLUDED_MODEL_RE =
  /whisper|tts|audio|speech|guard|safeguard|embed|moderation|orpheus|playai|vision|llava|compound/i;

let cachedOrgModels: { fetchedAt: number; models: string[] } | null = null;

export interface GroqMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface GroqJsonCallOptions {
  apiKey: string;
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>;
  maxCompletionTokens: number;
  temperature?: number;
  timeoutMs?: number;
  tag: string;
}

export interface GroqJsonCallResult {
  ok: boolean;
  status: number;
  model?: string;
  parsed: Record<string, unknown> | null;
  error?: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Parses retry delay from Retry-After header or Groq's "try again in X.Xs" error text (capped at 5s + 200ms buffer). */
function parseRateLimitWaitMs(retryAfterHeader: string | null, errBody: string): number {
  let rawMs: number | null = null;

  if (retryAfterHeader) {
    const secs = parseFloat(retryAfterHeader);
    if (Number.isFinite(secs) && secs > 0) {
      rawMs = Math.round(secs * 1000);
    }
  }

  if (rawMs === null && errBody) {
    const match = errBody.match(/try again in\s+(\d+(?:\.\d+)?)\s*(ms|s)/i);
    if (match) {
      const val = parseFloat(match[1]);
      if (Number.isFinite(val) && val > 0) {
        rawMs = match[2].toLowerCase() === "ms" ? Math.round(val) : Math.round(val * 1000);
      }
    }
  }

  const clamped = Math.min(5000, Math.max(400, rawMs ?? 2500));
  return clamped + 200;
}

/** Lazily fetches and caches (30m) live active text chat models available on this Groq org. */
async function discoverFallbackModels(apiKey: string, excludeModel: string, tag: string): Promise<string[]> {
  const now = Date.now();
  if (!cachedOrgModels || now - cachedOrgModels.fetchedAt >= MODEL_CACHE_TTL_MS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(GROQ_MODELS_URL, {
        method: "GET",
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) {
        console.error(`[${tag}] Model discovery failed with HTTP ${res.status}`);
        return [];
      }
      const json = (await res.json()) as {
        data?: Array<{ id?: string; active?: boolean }>;
      };
      const candidates = (json.data ?? [])
        .filter((m) => typeof m.id === "string" && m.id.trim() && m.active !== false && !EXCLUDED_MODEL_RE.test(m.id))
        .map((m) => m.id!.trim());

      // Rank fast reliable text chat models first (preferring openai/gpt-oss-20b)
      const rank = (id: string): number => {
        if (id === "openai/gpt-oss-20b") return 0;
        if (id.startsWith("openai/gpt-oss")) return 1;
        if (id.includes("qwen3-32b") || id.includes("qwen")) return 2;
        if (id.includes("llama-4")) return 3;
        if (id.includes("kimi") || id.includes("deepseek")) return 4;
        if (id.includes("llama")) return 5;
        return 6;
      };
      candidates.sort((a, b) => rank(a) - rank(b));
      cachedOrgModels = { fetchedAt: now, models: candidates };
    } catch (err) {
      clearTimeout(timer);
      console.error(`[${tag}] Model discovery error:`, err);
      return [];
    }
  }

  return cachedOrgModels.models.filter((id) => id !== excludeModel).slice(0, 2);
}

/**
 * Bulletproof JSON object extractor:
 * strips <think>...</think> blocks, removes markdown fences, slices outermost {...},
 * and parses safely without throwing.
 */
export function safeExtractJson(rawText: string, tag = "groq"): Record<string, unknown> | null {
  if (!rawText || typeof rawText !== "string") return null;
  const cleaned = rawText
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/```(?:json)?\s*/gi, "")
    .replace(/```/g, "")
    .trim();

  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    console.error(`[${tag}] No JSON object boundaries found. Raw snippet:`, cleaned.slice(0, 350));
    return null;
  }

  const candidate = cleaned.slice(start, end + 1);
  try {
    const parsed = JSON.parse(candidate) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    console.error(`[${tag}] Parsed JSON was not a plain object.`);
    return null;
  } catch (err) {
    console.error(`[${tag}] JSON.parse failed:`, err, "Candidate snippet:", candidate.slice(0, 350));
    return null;
  }
}

async function runSingleModelAttempt(
  apiKey: string,
  model: string,
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>,
  maxCompletionTokens: number,
  temperature: number,
  timeoutMs: number,
  tag: string,
): Promise<{ ok: boolean; status: number; parsed: Record<string, unknown> | null; error: string; retryWaitMs?: number }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(GROQ_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature,
        max_completion_tokens: maxCompletionTokens,
        response_format: { type: "json_object" },
        messages,
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      const error = `Groq HTTP ${res.status} on ${model}`;
      console.error(`[${tag}] ${error}:`, errBody.slice(0, 400));
      if (res.status === 429) {
        const retryWaitMs = parseRateLimitWaitMs(res.headers.get("retry-after"), errBody);
        return { ok: false, status: 429, parsed: null, error, retryWaitMs };
      }
      return { ok: false, status: res.status, parsed: null, error };
    }

    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string }; finish_reason?: string }>;
    };
    const rawContent = json.choices?.[0]?.message?.content ?? "";
    if (!rawContent.trim()) {
      const error = `Empty content from ${model} (finish_reason=${json.choices?.[0]?.finish_reason ?? "unknown"})`;
      console.error(`[${tag}] ${error}`);
      return { ok: false, status: 502, parsed: null, error };
    }

    const parsed = safeExtractJson(rawContent, `${tag}:${model}`);
    if (!parsed) {
      return { ok: false, status: 502, parsed: null, error: `Invalid JSON from ${model}` };
    }

    return { ok: true, status: 200, parsed, error: "" };
  } catch (err) {
    clearTimeout(timer);
    const isAbort = err instanceof Error && err.name === "AbortError";
    const error = isAbort ? `Timeout ${timeoutMs}ms on ${model}` : `Fetch error on ${model}`;
    console.error(`[${tag}] ${error}:`, err);
    return { ok: false, status: isAbort ? 504 : 502, parsed: null, error };
  }
}

/**
 * Resilient Groq JSON text caller:
 * 1) Tries PRIMARY_TEXT_MODEL (openai/gpt-oss-120b) with auto-wait & up to 2 retries on HTTP 429.
 * 2) If primary still fails, lazily discovers live active text models from GET /openai/v1/models (30m cache)
 *    without ever letting a dead fallback's 404 overwrite the real primary error.
 */
export async function callGroqJson({
  apiKey,
  messages,
  maxCompletionTokens,
  temperature = 0.25,
  timeoutMs = 15000,
  tag,
}: GroqJsonCallOptions): Promise<GroqJsonCallResult> {
  // 1. Primary model with up to 2 automatic 429 wait-and-retry attempts
  let primaryStatus = 502;
  let primaryError = "Primary model failed";

  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await runSingleModelAttempt(
      apiKey,
      PRIMARY_TEXT_MODEL,
      messages,
      maxCompletionTokens,
      temperature,
      timeoutMs,
      tag,
    );
    if (res.ok && res.parsed) {
      return { ok: true, status: 200, model: PRIMARY_TEXT_MODEL, parsed: res.parsed };
    }
    primaryStatus = res.status;
    primaryError = res.error;

    if (res.status === 429 && attempt < 2) {
      const waitMs = res.retryWaitMs ?? 2700;
      console.error(`[${tag}] Rate-limited on ${PRIMARY_TEXT_MODEL}, waiting ${waitMs}ms (retry ${attempt + 1}/2)`);
      await sleep(waitMs);
      continue;
    }
    break;
  }

  // 2. Lazy live fallback discovery on this Groq org (cached 30m)
  const fallbacks = await discoverFallbackModels(apiKey, PRIMARY_TEXT_MODEL, tag);
  for (const fallbackModel of fallbacks) {
    const res = await runSingleModelAttempt(
      apiKey,
      fallbackModel,
      messages,
      maxCompletionTokens,
      temperature,
      timeoutMs,
      tag,
    );
    if (res.ok && res.parsed) {
      return { ok: true, status: 200, model: fallbackModel, parsed: res.parsed };
    }
    // Never overwrite the real primary error with a 404 from a fallback
    if (res.status !== 404 && primaryStatus === 404) {
      primaryStatus = res.status;
      primaryError = res.error;
    }
  }

  return { ok: false, status: primaryStatus, parsed: null, error: primaryError };
}
