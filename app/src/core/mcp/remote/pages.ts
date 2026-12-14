/** Minimal, script-free HTML pages for the browser side of the OAuth consent (served on the tunnel URL). */
const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function page(title: string, body: string, refreshUrl?: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
${refreshUrl ? `<meta http-equiv="refresh" content="2;url=${esc(refreshUrl)}">` : ''}
<title>${esc(title)}</title>
<style>
:root{color-scheme:light dark;--bg:#faf7f2;--fg:#2a2522;--muted:#7a6f66;--card:#fff;--accent:#c2410c}
@media (prefers-color-scheme:dark){:root{--bg:#1c1917;--fg:#f5f0eb;--muted:#a8a29e;--card:#292524;--accent:#fb923c}}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;
display:flex;min-height:100vh;align-items:center;justify-content:center;padding:16px;box-sizing:border-box}
main{background:var(--card);border-radius:14px;padding:28px;max-width:440px;width:100%;box-shadow:0 2px 16px rgba(0,0,0,.08)}
h1{font-size:20px;margin:0 0 12px}p{margin:8px 0;color:var(--muted)}
.code{font:600 28px ui-monospace,Menlo,monospace;letter-spacing:.12em;color:var(--accent);margin:16px 0}
</style></head><body><main>${body}</main></body></html>`;
}

export function waitPage(o: { clientName: string; displayCode: string; refreshUrl: string }): string {
  return page(
    'Approve on your Mac',
    `<h1>Approve this connection on your Mac</h1>
<p><strong>${esc(o.clientName)}</strong> wants to use your Founder OS tools.</p>
<p>Open Founder OS → Settings → MCP and approve the request showing this code:</p>
<div class="code">${esc(o.displayCode)}</div>
<p>This page continues by itself after you approve. If you did not start this, choose Deny in the app.</p>`,
    o.refreshUrl,
  );
}

export function errorPage(message: string): string {
  return page('Connection failed', `<h1>Could not connect</h1><p>${esc(message)}</p>`);
}

export const PAGE_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'content-security-policy':
    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
};
