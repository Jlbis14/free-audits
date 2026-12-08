import { afterEach, describe, expect, it, vi } from 'vitest';
import { askJson } from '../../src/ai/client';
import { aiReview } from '../../src/ai/review';
import type { AuditItem, Env, StoredResult } from '../../src/types';
import { NOW, page } from '../helpers';

const item = { id: 'behaviour', title: 'Behaviour policy', maxAgeMonths: 12, fix: 'Publish it.' } as unknown as AuditItem;
const env = { AI_KEY: 'test' } as Env;

const warnResult = (): StoredResult => ({
  checkId: 'audit.behaviour.current', module: 'audit', category: 'documents', title: 'Behaviour policy: up to date',
  severity: 'high', status: 'warn', summary: 'No readable date.', urls: [{ url: 'https://school.example/policies' }]
});

const reply = (content: string, ok = true) =>
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: ok ? 200 : 500 }));

const pages = [page('<html><body><h1>Policies</h1><p>Behaviour policy reviewed in spring.</p></body></html>', 'https://school.example/policies')];

afterEach(() => vi.restoreAllMocks());

describe('AI review', () => {
  it('turns an unknown date into a pass when the model finds a current date', async () => {
    reply('{"state":"current","date":"2026-09-01","reason":"Reviewed September 2026."}');
    const [r] = await aiReview(env, [warnResult()], pages, {}, [item], NOW);
    expect(r.status).toBe('pass');
    expect(r.summary).toContain('Checked by AI');
  });

  it('turns an unknown date into a fail when the model finds it stale', async () => {
    reply('{"state":"stale","date":"2023-01-10","reason":"Last reviewed January 2023."}');
    const [r] = await aiReview(env, [warnResult()], pages, {}, [item], NOW);
    expect(r.status).toBe('fail');
  });

  it('keeps the rule result when the model is unsure or fails', async () => {
    reply('{"state":"unknown","date":null,"reason":"No date."}');
    expect((await aiReview(env, [warnResult()], pages, {}, [item], NOW))[0].status).toBe('warn');
    vi.restoreAllMocks();
    reply('', false);
    expect((await aiReview(env, [warnResult()], pages, {}, [item], NOW))[0].status).toBe('warn');
  });

  it('leaves passes and fails alone', async () => {
    const spy = reply('{"state":"current","date":null,"reason":"x"}');
    const done = { ...warnResult(), status: 'fail' as const };
    await aiReview(env, [done], pages, {}, [item], NOW);
    expect(spy).not.toHaveBeenCalled();
  });

  it('sends the key and model in OpenAI format', async () => {
    const spy = reply('{"a":1}');
    await askJson({ AI_KEY: 'k', AI_URL: 'https://ai.example/v1/chat/completions', AI_MODEL: 'm1' } as Env, 's', 'u');
    const [url, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://ai.example/v1/chat/completions');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer k');
    expect(JSON.parse(init.body as string).model).toBe('m1');
  });
});
