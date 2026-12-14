-- DECISIONS §23 (owner answers 2026-12-14): new preference defaults.
-- New databases get them from the preference registry (core.prefs.ts, allocation.prefs.ts) at seed time.
-- This migration moves databases seeded earlier, but only rows still holding the old untouched default;
-- any value the user changed is left alone. Seeded preferences are system bookkeeping (not change-logged).

-- Working hours 09:00–19:00 Mon–Sat → 09:00–20:00 Mon–Sat.
UPDATE preferences
SET value = json_set(value,
      '$.mon.end', '20:00', '$.tue.end', '20:00', '$.wed.end', '20:00',
      '$.thu.end', '20:00', '$.fri.end', '20:00', '$.sat.end', '20:00'),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE key = 'work.hours' AND deleted_at IS NULL
  AND json_extract(value, '$.mon.start') = '09:00' AND json_extract(value, '$.mon.end') = '19:00'
  AND json_extract(value, '$.tue.start') = '09:00' AND json_extract(value, '$.tue.end') = '19:00'
  AND json_extract(value, '$.wed.start') = '09:00' AND json_extract(value, '$.wed.end') = '19:00'
  AND json_extract(value, '$.thu.start') = '09:00' AND json_extract(value, '$.thu.end') = '19:00'
  AND json_extract(value, '$.fri.start') = '09:00' AND json_extract(value, '$.fri.end') = '19:00'
  AND json_extract(value, '$.sat.start') = '09:00' AND json_extract(value, '$.sat.end') = '19:00'
  AND json_type(value, '$.sun') = 'null';

-- Model ids: Claude Sonnet 5.5 for everything; OpenAI ids aligned with core/ai/models.ts.
UPDATE preferences
SET value = json_set(value,
      '$.anthropic.main', 'claude-sonnet-5-5',
      '$.openai.main', 'gpt-6.2-sol',
      '$.openai.transcribe', 'gpt-transcribe'),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE key = 'ai.models' AND deleted_at IS NULL
  AND json_extract(value, '$.anthropic.main') = 'claude-opus-5-5'
  AND json_extract(value, '$.openai.main') = 'gpt-5'
  AND json_extract(value, '$.openai.transcribe') = 'gpt-4o-transcribe';
