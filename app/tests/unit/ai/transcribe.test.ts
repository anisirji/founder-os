import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  NeedsKeyError,
  classifyError,
  createTranscriber,
  createTranscriberFromSettings,
  type UsageRecord,
} from '@core/ai/index.js';
import { mockFetch } from './helpers/mockFetch.js';

describe('transcription (always OpenAI)', () => {
  it('throws NeedsKeyError when there is no OpenAI key, even if provider = anthropic', async () => {
    const t = createTranscriberFromSettings({ provider: 'anthropic', keys: { anthropic: 'sk-ant' } });
    const err = await t({ source: new Uint8Array([1, 2, 3]), mime: 'audio/webm' }).catch((e) => e);
    expect(err).toBeInstanceOf(NeedsKeyError);
    expect(err.provider).toBe('openai');
    expect(classifyError(err).kind).toBe('needs_key');
  });

  it('uploads a buffer as multipart to /audio/transcriptions and logs duration cost', async () => {
    const m = mockFetch([
      { json: { text: ' Call recruiter at 4. ', usage: { type: 'duration', seconds: 90 } } },
    ]);
    const logged: UsageRecord[] = [];
    const t = createTranscriber({
      openaiApiKey: 'sk-oa',
      fetch: m.fetch,
      maxRetries: 0,
      logUsage: (r) => void logged.push(r),
    });
    const res = await t(
      { source: new Uint8Array([1, 2, 3]), mime: 'audio/webm', keywords: ['Learning'] },
      { mode: 'auto', requestId: 'r9' },
    );
    expect(res.text).toBe('Call recruiter at 4.');
    expect(res.model).toBe('gpt-transcribe');
    expect(res.audioSeconds).toBe(90);
    expect(res.est_cost_usd).toBeCloseTo(0.00675, 8);
    const req = m.requests[0]!;
    expect(req.url).toContain('/audio/transcriptions');
    expect(req.rawBody).toBeInstanceOf(FormData);
    const form = req.rawBody as FormData;
    expect(form.get('model')).toBe('gpt-transcribe');
    expect((form.get('file') as File).name).toBe('audio.webm');
    expect(logged[0]).toMatchObject({
      purpose: 'transcription',
      mode: 'auto',
      request_id: 'r9',
      provider: 'openai',
      audio_seconds: 90,
    });
  });

  it('reads from a file path', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'anios-'));
    const file = join(dir, 'dump.m4a');
    writeFileSync(file, Buffer.from([0, 1, 2]));
    const m = mockFetch([{ json: { text: 'hello' } }]);
    const t = createTranscriber({ openaiApiKey: 'k', fetch: m.fetch, maxRetries: 0 });
    const res = await t({ source: file, mime: 'audio/mp4', durationSec: 30 });
    expect(res.text).toBe('hello');
    expect(res.est_cost_usd).toBeCloseTo(0.00225, 8);
  });

  it('rejects unsupported audio types', async () => {
    const t = createTranscriber({ openaiApiKey: 'k' });
    await expect(t({ source: new Uint8Array([1]), mime: 'audio/flac-weird' })).rejects.toThrow(/Unsupported/);
  });
});
