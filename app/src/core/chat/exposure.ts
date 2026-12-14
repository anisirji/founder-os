/**
 * DECISIONS §24 "the AI can do everything the UI can": every command states `exposeToAi` explicitly
 * (tests/unit/chat/exposure.test.ts fails otherwise). Commands hidden from the AI are listed here with the
 * reason, so a new hidden command needs a deliberate entry too.
 */
export type HiddenReason =
  | 'settings' // backup / restore / import / secrets: the user does it in Settings (the AI links there)
  | 'internal' // background / system bookkeeping, not a user action
  | 'ai' // runs the AI itself (no AI → AI recursion)
  | 'binary' // needs raw bytes the model cannot produce
  | 'window' // opens or hides an Electron window the user drives directly
  | 'agent'; // external-agent job-search plumbing (MCP group 'jobs'); the in-app AI uses the high-level jobs commands

export const AI_HIDDEN: Record<string, HiddenReason> = {
  // Settings-only (DECISIONS §24: backup/restore/import-apply/secrets → "do it in Settings" card)
  backup_now: 'settings',
  restore_backup: 'settings',
  list_backups: 'settings',
  import_anios: 'settings',
  apply_import: 'settings',
  preview_import: 'settings',
  seed_import: 'settings',
  apply_seed_extras: 'settings',
  import_day_templates: 'settings',
  export_anios: 'settings',
  set_secret: 'settings',
  delete_secret: 'settings',
  get_secret_status: 'settings',
  regenerate_mcp_token: 'settings',
  copy_mcp_client_config: 'settings',
  calendar_action: 'settings',
  send_test_notification: 'settings',
  reveal_in_finder: 'settings',
  decide_mcp_approval: 'settings',
  // remote MCP (DECISIONS §32): OAuth consent, clients, audit, cloudflared install — the owner does it in Settings
  list_mcp_oauth_requests: 'settings',
  decide_mcp_oauth_request: 'settings',
  list_mcp_oauth_clients: 'settings',
  revoke_mcp_oauth_client: 'settings',
  list_mcp_remote_audit: 'settings',
  install_cloudflared: 'settings',
  // web version (DECISIONS §35): devices, sessions and the audit log are managed by the owner in Settings
  get_web_status: 'settings',
  create_web_pairing_code: 'settings',
  cancel_web_pairing_code: 'settings',
  revoke_web_session: 'settings',
  revoke_web_passkey: 'settings',
  list_web_audit: 'settings',
  copy_setup_guide_item: 'settings',
  // per-device MCP access tokens (DECISIONS §36) and the MCP-only connection check
  create_mcp_access_token: 'settings',
  list_mcp_access_tokens: 'settings',
  revoke_mcp_access_token: 'settings',
  get_server_info: 'agent',
  // background / system
  scheduler_tick: 'internal',
  reconcile_gap: 'internal',
  set_checkin_feedback: 'internal',
  inbox_set_status: 'internal',
  inbox_set_transcript: 'internal',
  inbox_save_extractions: 'internal',
  calendar_upsert_google_block: 'internal',
  calendar_delete_google_block: 'internal',
  calendar_set_external_event_id: 'internal',
  calendar_upsert_link: 'internal',
  calendar_remove_link: 'internal',
  create_mcp_approval: 'internal',
  mark_mcp_approval: 'internal',
  apply_job_policy_change: 'internal', // only via the owner's approval (DECISIONS §29)
  set_job_document_rendered: 'internal', // written by render_resume_pdf
  sync_job_setup_steps: 'internal', // startup seeding of the bundled setup guide
  get_reminder_context: 'internal',
  get_capture_status: 'internal',
  save_review: 'internal',
  parse_palette: 'internal',
  ping: 'internal',
  undo: 'internal',
  chat_send: 'internal',
  chat_get_thread: 'internal',
  chat_list_threads: 'internal',
  chat_thread_action: 'internal',
  chat_card_action: 'internal',
  chat_write: 'internal',
  chat_attach: 'internal',
  // the AI itself
  ai_chat: 'ai',
  ai_resolve_confirmation: 'ai',
  plan_my_day: 'ai',
  interpret_checkin: 'ai',
  confirm_checkin_interpretation: 'ai',
  checkin_feedback: 'ai',
  narrate_review: 'ai',
  transcribe_audio: 'ai',
  // bytes
  capture_audio: 'binary',
  capture_image: 'binary',
  capture_file: 'binary',
  get_inbox_attachment: 'binary',
  upload_job_document: 'binary',
  get_job_document_file: 'binary',
  // windows
  open_quick_capture: 'window',
  hide_quick_capture: 'window',
  close_quick_checkin: 'window',
  // job-search agent workflow over MCP (DECISIONS §29): claims, submissions, message sending, handoffs, connection
  // checks, email import. Hidden from the in-app AI to keep its tool list focused (OpenAI allows at most 128 tools).
  claim_job_task: 'agent',
  renew_job_claim: 'agent',
  release_job_claim: 'agent',
  list_job_claims: 'agent',
  start_job_submission: 'agent',
  prepare_job_submission: 'agent',
  record_submission_result: 'agent',
  record_outgoing_job_message: 'agent',
  record_job_handoff: 'agent',
  resolve_job_activity: 'agent',
  log_job_activity: 'agent',
  record_job_connection_check: 'agent',
  upsert_job_connection: 'agent',
  delete_job_connection: 'agent',
  list_job_connections: 'agent',
  check_job_duplicate: 'agent',
  list_job_policy_versions: 'agent',
  import_job_message: 'agent',
  update_job_conversation: 'agent',
  check_action_allowed: 'agent',
  add_job_needs_you: 'agent',
  set_job_setup_step: 'agent',
  delete_job_setup_step: 'agent',
  replace_job_profile: 'agent',
  save_job_description: 'agent',
  get_job_description: 'agent',
  confirm_job_answer: 'agent',
};

/** Settings section to link to when the user asks for a Settings-only action. */
export const SETTINGS_SECTION_FOR: Record<string, { section: string; title: string }> = {
  backup: { section: 'backups', title: 'Backups' },
  restore: { section: 'backups', title: 'Backups' },
  import: { section: 'import-export', title: 'Import / Export' },
  export: { section: 'import-export', title: 'Import / Export' },
  key: { section: 'ai', title: 'AI keys' },
  calendar: { section: 'google-calendar', title: 'Google Calendar' },
  mcp: { section: 'mcp', title: 'MCP server' },
};
