/**
 * Which commands a web session may run (DECISIONS §34–35). The browser runs the same command bus as actor `user`,
 * except for these. Desktop-only window/recorder/Finder commands are replaced in the browser by the web bridge
 * (in-page check-in modal, MediaRecorder, downloads, browser clipboard), so the server refuses them: they must
 * never act on the Mac from a remote session. Secrets, restore and web-access settings stay on the Mac.
 */
export const WEB_BLOCKED: Readonly<Record<string, string>> = {
  // handled in the browser by the web bridge (src/ui/web/desktopOnly.ts)
  open_quick_checkin: 'Opens a window on the Mac; the web version shows the check-in in the page.',
  close_quick_checkin: 'Closes a window on the Mac.',
  start_voice_capture: 'Records with the Mac microphone; the web version records in the browser.',
  reveal_in_finder: 'Opens Finder on the Mac; the web version downloads the file.',
  copy_setup_guide_item: "Copies to the Mac's clipboard; the web version copies in the browser.",
  open_quick_capture: 'Opens a window on the Mac.',
  hide_quick_capture: 'Hides a window on the Mac.',
  // only on the Mac
  set_secret: 'API keys and other secrets are entered in Founder OS on your Mac.',
  delete_secret: 'API keys and other secrets are changed in Founder OS on your Mac.',
  restore_backup: 'Restore backups in Founder OS on your Mac.',
  regenerate_mcp_token: 'Regenerate the MCP token in Founder OS on your Mac.',
  copy_mcp_client_config: "Copies to the Mac's clipboard; do it in Founder OS on your Mac.",
  install_cloudflared: 'Install cloudflared in Founder OS on your Mac.',
  send_test_notification: 'Shows a notification on the Mac.',
};

/** Preference keys a web session may not change (they control web access itself). */
export const WEB_LOCKED_PREFERENCES = new Set(['web', 'mcp.remote']);

/** null = allowed; otherwise the user-facing reason. */
export function webBlockReason(name: string, input: unknown): string | null {
  if (Object.prototype.hasOwnProperty.call(WEB_BLOCKED, name)) return WEB_BLOCKED[name]!;
  if (name === 'set_preference') {
    const key = (input as { key?: unknown } | null)?.key;
    if (typeof key === 'string' && WEB_LOCKED_PREFERENCES.has(key))
      return 'Web access and remote access settings are changed in Founder OS on your Mac.';
  }
  return null;
}

/** Events the web clients do not get (desktop window / Mac-microphone plumbing). */
export const WEB_SKIPPED_EVENTS = new Set([
  'ui:navigate',
  'capture:voice',
  'chat:voice',
  'checkin:interpretation',
]);
