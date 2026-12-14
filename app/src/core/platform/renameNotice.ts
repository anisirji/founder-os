import { appendRenameLog, readRenameMarker, writeRenameMarker } from './dataDir';
import type { NotifyOptions } from './index';

/** Friendly labels for the secrets Settings asks for again. Unknown names fall back to the raw name. */
const SECRET_LABELS: Record<string, string> = {
  'anthropic.api_key': 'Claude API key',
  'openai.api_key': 'OpenAI API key',
  'google.client_secret': 'Google client secret',
  'google.refresh_token': 'Google Calendar connection',
  'mcp.tunnel_token': 'Cloudflare tunnel token',
};
/** Regenerated automatically by the MCP controller, so they never need typing in again. */
const AUTO_RENEWED = new Set(['mcp.token', 'mcp.oauth_key']);

export interface RenameFollowUpDeps {
  userData: string;
  secrets: { verifyAll(): string[] };
  notify(opts: NotifyOptions): void;
  now?: () => Date;
}

/**
 * Runs at every boot; does something only after the data folder was moved from the pre-rename location
 * (the marker written by resolveDataDir). Once: test-decrypt the stored secrets under the new Keychain item
 * and mark the failures "needs re-entry" (nothing is deleted). Once: show a notice saying what to redo.
 * Returns the notice that was shown, or null.
 */
export function runRenameFollowUp(d: RenameFollowUpDeps): NotifyOptions | null {
  const marker = readRenameMarker(d.userData);
  if (!marker) return null;
  const now = d.now ?? (() => new Date());
  if (marker.secretsCheckPending) {
    const bad = d.secrets.verifyAll();
    marker.secretsNeedingReentry = bad;
    marker.secretsCheckPending = false;
    writeRenameMarker(d.userData, marker);
    appendRenameLog(
      d.userData,
      bad.length ? `secrets needing re-entry: ${bad.join(', ')}` : 'all stored secrets decrypt',
      now(),
    );
  }
  if (marker.noticeShown) return null;
  const toRetype = (marker.secretsNeedingReentry ?? []).filter((n) => !AUTO_RENEWED.has(n));
  const mcpRenewed = (marker.secretsNeedingReentry ?? []).some((n) => AUTO_RENEWED.has(n));
  const parts = ['Your plans, history and files moved over from Ani OS.'];
  if (toRetype.length)
    parts.push(
      `Enter again in Settings: ${toRetype.map((n) => SECRET_LABELS[n] ?? n).join(', ')} (marked “Needs re-entry”).`,
    );
  if (mcpRenewed) parts.push('MCP clients need the client config copied again from Settings → MCP.');
  const notice: NotifyOptions = { title: 'Welcome to Founder OS', body: parts.join(' ') };
  d.notify(notice);
  marker.noticeShown = true;
  writeRenameMarker(d.userData, marker);
  return notice;
}
