-- DECISIONS §28: move the Goals job tracker (DECISIONS §20) rows into the job-search model. Every tracker row
-- keeps its id (goal progress evidence and follow-up tasks stay attached) and gets its own opportunity. Tracker
-- rows were logged by the owner after applying, so they count as submitted with the owner's entry as evidence.
CREATE TEMP TABLE `_job_tracker_map` AS
  SELECT `id` AS `app_id`, substr(`id`, 1, 10) || upper(hex(randomblob(8))) AS `opp_id`
  FROM `job_applications` WHERE `opportunity_id` IS NULL;
--> statement-breakpoint
INSERT INTO `job_opportunities` (
  `id`, `created_at`, `updated_at`, `deleted_at`, `company`, `role`, `links`, `remote_mode`,
  `location_eligibility`, `status`, `found_by`
)
SELECT m.`opp_id`, a.`created_at`, a.`updated_at`, a.`deleted_at`, a.`company`, a.`role`,
  CASE WHEN a.`link` IS NOT NULL AND trim(a.`link`) <> ''
    THEN json_array(json_object('url', trim(a.`link`), 'board', NULL, 'addedAt', a.`created_at`))
    ELSE '[]' END,
  'unknown', 'unknown',
  CASE WHEN a.`stage` IN ('rejected', 'withdrawn') THEN 'closed' ELSE 'applied' END,
  'goals-job-tracker'
FROM `_job_tracker_map` m JOIN `job_applications` a ON a.`id` = m.`app_id`;
--> statement-breakpoint
UPDATE `job_applications` SET
  `opportunity_id` = (SELECT m.`opp_id` FROM `_job_tracker_map` m WHERE m.`app_id` = `job_applications`.`id`),
  `submission_status` = 'submitted',
  `submitted_at` = COALESCE(`submitted_at`, `created_at`),
  `last_event_at` = COALESCE(`last_event_at`, `updated_at`),
  `last_event` = COALESCE(`last_event`, 'Logged in the Goals job tracker (stage: ' || `stage` || ')'),
  `evidence` = json_array(json_object(
    'kind', 'user_instruction', 'ref', 'goals-job-tracker',
    'note', 'Logged by the owner in the Goals job tracker', 'at', `created_at`))
WHERE `id` IN (SELECT `app_id` FROM `_job_tracker_map`);
--> statement-breakpoint
DROP TABLE `_job_tracker_map`;
