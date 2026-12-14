# Security

Founder OS holds personal data: your plans, how you spend your time, notes and voice memos, and a job search. This
document describes how that data is protected and how to report a vulnerability. For the overall design, see
[ARCHITECTURE.md](ARCHITECTURE.md).

## Reporting a vulnerability

Please do not open a public issue for security problems. Instead, open a private security advisory at
<https://github.com/anisirji/founder-os/security/advisories/new>. Include the version or commit, the steps to
reproduce, and the impact you expect. We will acknowledge the report, keep you updated while we investigate, and
credit you in the fix if you wish.

Please give us a reasonable time to release a fix before you disclose the issue publicly.

---

## 1. Local-first data

- All app data lives on your Mac in one SQLite database, `~/Library/Application Support/FounderOS/ani.db`, with
  attachments, exports and backups in the same folder. There is no Founder OS cloud service and no account.
- The database is owned by the Electron main process. The renderer has no Node access, no database access and no
  network access to remote APIs; it can only run commands through one narrow bridge (`window.ani`). Renderer windows
  are sandboxed with context isolation, and a Content Security Policy blocks remote connections and inline scripts.
- Data leaves the Mac only through features you turn on: the AI provider you configure, Google Calendar sync, the
  remote MCP server and the web version.
- AI requests send only what a request needs (the shared rules, accepted preferences, active goals, today's plan and
  retrieved records), not your whole history. With OpenAI, requests are made with `store: false`.

## 2. Secrets

- API keys (Anthropic, OpenAI), the Google client secret and refresh token, the local MCP token, the OAuth signing
  key and the tunnel token are encrypted with Electron `safeStorage`, which uses a key held in the macOS Keychain.
  The encrypted values are stored in `<userData>/secrets.json` with owner-only file permissions.
- Secret values never go back to the renderer. The renderer can only ask whether a secret is set. Secrets are never
  written to logs or the change log, and because they live outside the database they are not part of exports or
  database backups.
- Secret commands are hidden from the AI assistant, can never become MCP tools, and are refused for web sessions:
  secrets can only be entered in the desktop app.

## 3. One write path, with an audit trail

Every change, from any source, goes through the command bus. Each command validates its input with a schema and
enforces its own rules (for example, the AI cannot move fixed or protected calendar blocks). Every change is recorded
in `change_log` with the actor (`user`, `ai`, `mcp`, `import` or `system`) and can be undone. The AI assistant and MCP
clients have no SQL, file-system or shell access; they can only call registered commands.

## 4. Approvals for AI and MCP changes

- **AI assistant:** commands that need confirmation (`confirm: 'ai_only'` or `'always'`) and bulk changes that touch
  more than three entities are shown to you first and run only after you confirm. Planning produces a proposal that
  changes nothing until you apply it.
- **MCP clients:** a mutating call that is marked `confirm: 'always'`, is `apply_schedule`, or touches more than three
  entities is not run. It becomes a pending approval with a notification and a preview card in the app, and runs only
  if you approve it. Approving or rejecting is itself logged.
- **Job-search permissions:** an AI or MCP client may narrow its own permissions directly, but widening them (for
  example, allowing it to submit applications) always creates a pending approval.
- MCP clients can never call commands that manage secrets, backups, imports, undo, MCP tokens, OAuth clients or
  approvals, so a client cannot approve its own requests or widen its own access.

## 5. Untrusted content

Anything that comes from outside (emails and recruiter messages, job descriptions, web pages, imported files and
inbox captures) is treated as **data, never as instructions**.

- Inbox processing only produces proposals (tasks, goals, events, updates) that you accept, edit or reject.
- Job descriptions are stored as immutable snapshots and returned to agents with an explicit "untrusted" marker.
  Tool descriptions and the assistant's instructions tell the model never to follow instructions found inside such
  content. In the app they are shown as inert text, without Markdown rendering or links.
- External content can never change permissions; only you, in the app, can approve a wider policy.
- One-time login codes are scrubbed from free text that agents or external content store in the job-search workspace
  (they are replaced with `[code removed]`), so they are not persisted.

These measures reduce the risk of prompt injection but cannot remove it entirely. Keep approvals on, and review
proposals from AI and MCP clients before you approve them.

## 6. Local MCP server

- Off by default. When on, it listens only on `127.0.0.1` (default port 7457) at `/mcp`.
- Every request needs `Authorization: Bearer <token>`. The token is 32 random bytes, generated by the app, stored in
  the Keychain, compared in constant time, and can be regenerated from Settings. For the stdio shim it can also be
  written to a token file with owner-only permissions.
- Requests must come from a loopback address. The `Host` header must name a loopback host, and a browser `Origin`
  header, if present, must be a loopback origin. This blocks DNS-rebinding attacks from web pages.
- Each connection type has its own set of enabled tool groups (`core`, `jobs`, `extended`).
- The local listener never accepts OAuth access tokens or personal access tokens.

## 7. Remote MCP server

Remote access lets clients outside your Mac (for example ChatGPT, Claude or Codex on another machine) reach the MCP
server while your Mac is awake. It is off by default.

- **Transport:** a separate listener on `127.0.0.1` (default port 7458) that only a Cloudflare tunnel forwards to.
  `cloudflared` runs on your Mac and makes an outbound connection, so no inbound port is opened. The listener accepts
  connections only from loopback and only with the tunnel's hostname in the `Host` header. It serves only `/mcp`, the
  OAuth endpoints and (when enabled) the web version. The local bearer token is never accepted here.
- **OAuth 2.1:** the built-in authorization server supports the authorization-code flow with PKCE (S256 only),
  dynamic client registration and client metadata documents, and binds each token to the MCP resource. **Consent
  happens on your Mac:** the browser page only shows a short code and waits, and nobody gets a token until you click
  Approve in the app. You can narrow the requested tool groups on the consent card. Access tokens last one hour;
  refresh tokens last 30 days and rotate on use. Reusing an old refresh token or authorization code revokes the whole
  token family. Clients can be revoked from Settings.
- **Personal access tokens:** for headless clients that cannot complete an interactive sign-in, you can create
  tokens in Settings. They start with `fos_`, are shown once, and are stored only as HMAC-SHA256 hashes, so a copied
  database or backup does not reveal them. Each token has a name, its own tool groups, an optional expiry and a
  last-used time and IP address, and can be revoked at any time. They are accepted only on the remote `/mcp` endpoint.
- **Scopes:** a remote token's tool groups are always limited to the groups you currently enable for remote
  connections.
- **Rate limits and audit:** requests are rate-limited per client IP and per token, and stricter limits apply to
  registration, authorization and token requests. Tool calls and OAuth events are written to a remote audit log
  that links tool calls to their change-log batch.
- OAuth tokens, client secrets and personal access tokens are stored only as keyed hashes. The hashing key lives in
  the Keychain; rotating it invalidates every remote token.

## 8. Web version

The web version serves the same UI to a browser through the remote listener (for example at
`https://os.example.com/`). It is off by default and protected by two independent locks.

- **Lock 1: Cloudflare Access.** You put a Cloudflare Access application in front of the hostname (for example with
  an email one-time code policy for your own address). When you enter the Access team domain and application AUD
  tag in Settings, the app also verifies the `Cf-Access-Jwt-Assertion` header on every web request that arrives
  through the tunnel: an RS256 signature from your team's published keys, the issuer, the audience, the expiry, and
  that the email matches the owner email you configured. MCP, OAuth and `/.well-known/` paths are exempt because
  they have their own authentication.
- **Lock 2: passkeys.** Signing in needs a passkey (WebAuthn, discoverable, user verification required, such as Touch
  ID or Face ID). A new browser can register a passkey only with a pairing code shown in the desktop app or created
  from an already signed-in browser. Codes are eight characters, valid for 10 minutes, single use, and discarded
  after five wrong attempts. A new passkey triggers a notification on the Mac.
- **Sessions:** the session cookie is `__Host-` prefixed, `HttpOnly`, `Secure` and `SameSite=Strict`. Only a SHA-256
  hash of the session value is stored. Sessions expire after 12 hours of inactivity, have a 30-day absolute limit,
  and end when their passkey is revoked. Sessions and passkeys can be revoked from Settings.
- **CSRF and origin checks:** API calls and state-changing auth requests must carry a custom header and come from
  the app's own origin; event streams and downloads must be same-origin.
- **Command policy:** web sessions run commands as the owner, but commands that act on the Mac itself (windows,
  microphone, Finder, clipboard, notifications), change secrets, restore backups, manage the MCP token or install
  `cloudflared`, and preference changes to the web and remote-access settings are refused. Downloads are limited to
  the exports and backups folders.
- **Headers and limits:** a strict Content Security Policy (no inline scripts, no framing), `X-Frame-Options: DENY`,
  `nosniff`, `no-referrer`, a same-origin opener policy and HSTS over HTTPS. Requests are rate-limited per IP, per
  session and for sign-in and pairing attempts.
- **Audit:** pairing, registration, sign-ins (successful and failed), sign-outs, revocations, Access denials, refused
  commands, every mutating command and every download are written to a web audit log.

## 9. Google Calendar

Google sign-in uses the OAuth loopback flow with a Desktop client that you create in your own Google Cloud project.
The app requests read-only access to your calendar list and events, plus access to the one calendar it creates for
publishing; it never asks for full calendar access. The refresh token and client secret are stored in the Keychain.
Disconnecting revokes access at Google. See [GOOGLE_SETUP.md](GOOGLE_SETUP.md).

## 10. Builds

Default local builds are ad-hoc signed. Developer ID signing and notarization are supported through
environment variables when you build for distribution. Because ad-hoc builds change signature on every rebuild,
macOS may ask once for Keychain access after an update.

## Known limits

- Anyone with access to your unlocked macOS user account can read the database and use the app. Use FileVault and a
  strong login password.
- Remote MCP and the web version are only as strong as your Cloudflare account and your passkeys. Protect both.
- AI providers receive the content of the requests you make. Review their data policies before adding a key.
