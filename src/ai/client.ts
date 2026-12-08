// Minimal client for any chat completions API in the OpenAI format.
import type { Env } from '../types';

export const DEFAULT_AI_URL = 'https://api.openai.com/v1/chat/completions';
export const DEFAULT_AI_MODEL = 'gpt-4o-mini';

export const aiEnabled = (env: Env): boolean => !!env.AI_KEY;

export async function askJson<T>(env: Env, system: string, user: string): Promise<T | null> {
  if (!env.AI_KEY) return null;
  const res = await fetch(env.AI_URL || DEFAULT_AI_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${env.AI_KEY}` },
    body: JSON.stringify({
      model: env.AI_MODEL || DEFAULT_AI_MODEL,
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user }
      ]
    })
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const content = data.choices?.[0]?.message?.content;
  if (!content) return null;
  try {
    return JSON.parse(content.replace(/^```(?:json)?\s*|\s*```$/g, '')) as T;
  } catch {
    return null;
  }
}
