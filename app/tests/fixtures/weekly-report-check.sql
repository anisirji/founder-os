-- =====================================================================================================
-- Founder OS — manual SQL check of the weekly report (SPEC §9, Stage 4 "numbers match a manual SQL check")
-- =====================================================================================================
-- Runs directly against the app database (SPEC §3 schema, UTC ISO text timestamps). Read-only.
--
--   sqlite3 -header -column "$HOME/Library/Application Support/FounderOS/ani.db" < weekly-report-check.sql
--
-- Edit the two values in `params` for another week. They are the UTC instants of local Monday 00:00 and
-- the following Monday 00:00. Asia/Kolkata has no DST, so the local offset is a constant +330 min
-- (tz_offset_min). For a DST zone, compute day boundaries outside SQL.
--
-- Definitions used (identical to fixtures/golden-week.expected.json → _meta.interpretations):
--   recorded      = activity_intervals, source IN ('timer','confirmed'), is_work = 1, not deleted
--   planned work  = current plan_blocks (superseded_by IS NULL, deleted_at IS NULL), kind <> 'break'
--   match         = same project AND (block.task_id IS NULL OR same task)
--   untracked     = planned work − recorded minutes inside planned work blocks
--   deviation     = contiguous mismatched minutes inside one block with the same project/task, ≥ 10 min
--   goal effort   = task.goal_id = goal, else (task has no goal / no task) interval.project_id = goal.project_id
-- Correctness relies on two SPEC invariants: timer/confirmed intervals never overlap each other, and
-- current planned work blocks do not overlap each other. The last query below checks both.
--
-- Output: one result set (period, metric, value). period = 'week' or the local date 'YYYY-MM-DD'.
-- =====================================================================================================

WITH RECURSIVE
params AS (
  SELECT julianday('2026-12-06T18:30:00Z') AS ws,      -- Mon 2026-12-07 00:00 Asia/Kolkata
         julianday('2026-12-13T18:30:00Z') AS we,      -- Mon 2026-12-14 00:00 Asia/Kolkata
         330                                AS tz_offset_min
),
days(ps) AS (
  SELECT ws FROM params
  UNION ALL SELECT ps + 1 FROM days, params WHERE ps + 1 < we
),
periods AS (
  SELECT date(ps + tz_offset_min / 1440.0) AS period, ps, ps + 1 AS pe FROM days, params
  UNION ALL
  SELECT 'week', ws, we FROM params
),
rec AS (
  SELECT a.id, a.project_id, a.task_id, a.checkin_id, julianday(a.start_at) AS s, julianday(a.end_at) AS e
  FROM activity_intervals a
  WHERE a.deleted_at IS NULL AND a.is_work = 1 AND a.source IN ('timer', 'confirmed')
),
blk AS (
  SELECT b.id, b.project_id, b.task_id, julianday(b.start_at) AS s, julianday(b.end_at) AS e
  FROM plan_blocks b
  WHERE b.deleted_at IS NULL AND b.superseded_by IS NULL AND b.kind IN ('fixed', 'flexible', 'meeting')
),
rec_p AS (   -- recorded intervals clipped to each period
  SELECT p.period, r.id, r.project_id, r.task_id, r.checkin_id, max(r.s, p.ps) AS s, min(r.e, p.pe) AS e
  FROM periods p JOIN rec r ON r.s < p.pe AND r.e > p.ps
),
blk_p AS (   -- planned work blocks clipped to each period
  SELECT p.period, b.id, b.project_id, b.task_id, max(b.s, p.ps) AS s, min(b.e, p.pe) AS e
  FROM periods p JOIN blk b ON b.s < p.pe AND b.e > p.ps
),
ov AS (      -- recorded ∩ planned, per period
  SELECT r.period, r.id AS rid, b.id AS bid, r.project_id, r.task_id, r.checkin_id,
         max(r.s, b.s) AS s, min(r.e, b.e) AS e,
         (r.project_id = b.project_id AND (b.task_id IS NULL OR r.task_id = b.task_id)) AS is_match
  FROM rec_p r JOIN blk_p b ON b.period = r.period AND r.s < b.e AND b.s < r.e
),
mins AS (SELECT 1440.0 AS k),
agg AS (
  SELECT p.period,
    (SELECT coalesce(round(sum((e - s) * k)), 0) FROM blk_p, mins WHERE blk_p.period = p.period) AS planned,
    (SELECT coalesce(round(sum((e - s) * k)), 0) FROM ov, mins WHERE ov.period = p.period) AS in_plan,
    (SELECT coalesce(round(sum((e - s) * k)), 0) FROM ov, mins WHERE ov.period = p.period AND is_match) AS matched,
    (SELECT coalesce(round(sum((e - s) * k)), 0) FROM rec_p, mins WHERE rec_p.period = p.period) AS recorded,
    (SELECT coalesce(round(sum((r.e - r.s) * k)), 0) FROM rec_p r JOIN projects pr ON pr.id = r.project_id, mins
       WHERE r.period = p.period AND pr.area = 'career') AS career
  FROM periods p
),
-- deviation events: gaps-and-islands over mismatched pieces (week period only)
mis AS (
  SELECT bid, project_id, task_id, checkin_id, s, e,
         lag(e) OVER (PARTITION BY bid, project_id, coalesce(task_id, '') ORDER BY s) AS prev_e
  FROM ov WHERE period = 'week' AND NOT is_match
),
islands AS (
  SELECT *, sum(CASE WHEN prev_e IS NOT NULL AND abs(prev_e - s) * 1440 < 0.5 THEN 0 ELSE 1 END)
              OVER (PARTITION BY bid, project_id, coalesce(task_id, '') ORDER BY s) AS grp
  FROM mis
),
dev AS (
  SELECT bid, project_id, task_id, min(s) AS s, max(e) AS e, round((max(e) - min(s)) * 1440) AS minutes,
         min(checkin_id) AS checkin_id
  FROM islands GROUP BY bid, project_id, coalesce(task_id, ''), grp
  HAVING round((max(e) - min(s)) * 1440) >= 10
),
-- goal effort (week)
goal_eff AS (
  SELECT g.id AS goal_id, g.weekly_commit_minutes AS commit_min,
    coalesce(round(sum(CASE WHEN t.goal_id = g.id THEN (r.e - r.s) * 1440 END)), 0) AS via_task,
    coalesce(round(sum(CASE WHEN (t.id IS NULL OR t.goal_id IS NULL) AND r.project_id = g.project_id
                            THEN (r.e - r.s) * 1440 END)), 0) AS via_project
  FROM goals g
  LEFT JOIN rec_p r ON r.period = 'week'
  LEFT JOIN tasks t ON t.id = r.task_id
  WHERE g.deleted_at IS NULL AND g.status = 'active'
  GROUP BY g.id
),
-- estimate accuracy (all history)
task_actual AS (
  SELECT t.id, t.project_id, t.estimate_min,
         sum((julianday(s.ended_at) - julianday(s.started_at)) * 1440 - s.paused_ms / 60000.0) AS actual
  FROM tasks t JOIN sessions s ON s.task_id = t.id AND s.state = 'stopped' AND s.deleted_at IS NULL
  WHERE t.deleted_at IS NULL AND t.status = 'done' AND t.estimate_min IS NOT NULL
  GROUP BY t.id
),
est AS (
  SELECT project_id, count(*) AS n, round(sum(actual)) AS actual_min, sum(estimate_min) AS estimate_min,
         round(sum(actual) / sum(estimate_min), 4) AS ratio
  FROM task_actual GROUP BY project_id
)
SELECT period, metric, value FROM (
  SELECT period, 1 AS o, 'planned_work_min' AS metric, planned AS value FROM agg
  UNION ALL SELECT period, 2, 'recorded_in_plan_min', in_plan FROM agg
  UNION ALL SELECT period, 3, 'matched_min', matched FROM agg
  UNION ALL SELECT period, 4, 'untracked_min', planned - in_plan FROM agg
  UNION ALL SELECT period, 5, 'tracking_coverage_pct', CASE WHEN planned > 0 THEN round(100.0 * in_plan / planned, 2) END FROM agg
  UNION ALL SELECT period, 6, 'plan_match_pct', CASE WHEN in_plan > 0 THEN round(100.0 * matched / in_plan, 2) END FROM agg
  UNION ALL SELECT period, 7, 'recorded_work_min', recorded FROM agg
  UNION ALL SELECT period, 8, 'unplanned_work_min', recorded - in_plan FROM agg
  UNION ALL SELECT period, 9, 'career_min', career FROM agg
  UNION ALL SELECT period, 10, 'business_min', recorded - career FROM agg
  UNION ALL SELECT period, 11, 'career_share_pct', CASE WHEN recorded > 0 THEN round(100.0 * career / recorded, 2) END FROM agg
  UNION ALL SELECT 'week', 20, 'deviation_events_count', count(*) FROM dev
  UNION ALL SELECT 'week', 21, 'deviation_events_total_min', coalesce(sum(minutes), 0) FROM dev
  UNION ALL SELECT 'week', 22, 'deviation:' || strftime('%Y-%m-%dT%H:%M', s, '+330 minutes') || '|' || bid || '|' || project_id
                              || '|' || coalesce(checkin_id, '-'), minutes FROM dev
  UNION ALL SELECT 'week', 30, 'goal_effort_min:' || goal_id, via_task + via_project FROM goal_eff
  UNION ALL SELECT 'week', 31, 'goal_effort_pct:' || goal_id,
                   CASE WHEN commit_min > 0 THEN round(100.0 * (via_task + via_project) / commit_min, 2) END FROM goal_eff
  UNION ALL SELECT 'week', 40, 'goal_result_pct:' || id, round(100.0 * current_value / target_value, 2)
            FROM goals WHERE deleted_at IS NULL AND status = 'active' AND kind = 'numeric'
  -- binary indicators: x_indicator_id is NOT in SPEC §3 (ambiguity A-07); drop this line if the app links differently
  UNION ALL SELECT 'week', 41, 'indicator_actual:' || i.id, coalesce(sum(gp.value_delta), 0)
            FROM goal_indicators i
            LEFT JOIN goal_progress gp ON gp.x_indicator_id = i.id AND gp.deleted_at IS NULL
                                       AND gp.date BETWEEN '2026-12-07' AND '2026-12-13'
            WHERE i.deleted_at IS NULL GROUP BY i.id
  UNION ALL SELECT 'week', 50, 'estimate_n:' || project_id, n FROM est
  UNION ALL SELECT 'week', 51, 'estimate_ratio:' || project_id, CASE WHEN n >= 5 THEN ratio END FROM est
  UNION ALL SELECT 'week', 90, 'invariant_overlapping_recorded_pairs',
            (SELECT count(*) FROM rec a JOIN rec b ON a.id < b.id AND a.s < b.e AND b.s < a.e)
  UNION ALL SELECT 'week', 91, 'invariant_overlapping_work_block_pairs',
            (SELECT count(*) FROM blk a JOIN blk b ON a.id < b.id AND a.s < b.e AND b.s < a.e)
)
ORDER BY CASE WHEN period = 'week' THEN 1 ELSE 0 END, period, o, metric;
