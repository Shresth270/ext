// Provider-agnostic wrapper around an LLM. Configure with LLM_PROVIDER
// (gemini | openai | none), LLM_API_KEY and optionally LLM_MODEL / LLM_BASE_URL.
//
// The rest of the app only calls `generateJson(prompt, schemaHint)`. When no
// provider is configured, `isEnabled()` is false and callers fall back to
// deterministic heuristics, so the app works without any AI key.
const env = require('../../config/env');
const logger = require('../../config/logger');

const TIMEOUT_MS = 45000;

function isEnabled() {
  return env.LLM_PROVIDER !== 'none' && Boolean(env.LLM_API_KEY);
}

function providerName() {
  return isEnabled() ? env.LLM_PROVIDER : 'heuristic';
}

async function postJson(url, body, headers) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`LLM HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function extractJson(text) {
  if (!text) return null;
  const cleaned = text.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const m = cleaned.match(/\{[\s\S]*\}/);
    return m ? JSON.parse(m[0]) : null;
  }
}

async function generateJson(systemPrompt, userPrompt) {
  if (!isEnabled()) return null;
  try {
    if (env.LLM_PROVIDER === 'gemini') {
      const model = env.LLM_MODEL || 'gemini-2.5-flash';
      const base = env.LLM_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta';
      const data = await postJson(
        `${base}/models/${encodeURIComponent(model)}:generateContent`,
        {
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
        },
        { 'x-goog-api-key': env.LLM_API_KEY }
      );
      return extractJson(data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || '');
    }
    // OpenAI-compatible chat completions API
    const model = env.LLM_MODEL || 'gpt-4o-mini';
    const base = env.LLM_BASE_URL || 'https://api.openai.com/v1';
    const data = await postJson(
      `${base}/chat/completions`,
      {
        model,
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      },
      { Authorization: `Bearer ${env.LLM_API_KEY}` }
    );
    return extractJson(data?.choices?.[0]?.message?.content || '');
  } catch (err) {
    // Never fatal: callers fall back to heuristics.
    logger.warn('LLM call failed; using heuristic fallback', { provider: env.LLM_PROVIDER, err: err.message });
    return null;
  }
}

module.exports = { isEnabled, providerName, generateJson };
