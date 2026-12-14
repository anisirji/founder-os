# Google Calendar setup

Founder OS can read events from the Google calendars you choose and publish planned blocks to a calendar it creates
for itself. To do that it needs an OAuth client of type **Desktop app** in your own Google Cloud project. The steps
below create one (or check an existing one). They take about 5 minutes in <https://console.cloud.google.com>, with
your project selected.

## 1. Enable the Calendar API

**APIs & Services → Library → "Google Calendar API" → Enable.** If it says _Manage_, it is already enabled.

## 2. Create or check the client

**Google Auth Platform → Clients** (older consoles: _APIs & Services → Credentials_).

- If you have no client yet, click **Create client** and choose the application type **Desktop app**.
- The client's type must be **Desktop**. Founder OS signs in through `http://127.0.0.1:<random port>`. Desktop
  clients accept that redirect automatically, so you don't register a redirect URI.
- Copy the **Client ID** and **Client secret** into **Founder OS → Settings → Google Calendar**. Founder OS keeps the
  secret in the macOS Keychain (safeStorage).

## 3. Consent screen

**Google Auth Platform → Branding / Audience** (older consoles: _OAuth consent screen_).

- **User type:** _External_ is fine for a personal Google account.
- **Test users:** while the app is in _Testing_, add the Google account whose calendars you'll sync.
- **Publishing status:** while the app is in **Testing**, Google lets a refresh token live for only **7 days**. After
  that, Founder OS shows `Error — Reconnect` every week. To stop this, click **Publish app** so the status is
  _In production_. You don't need Google verification for personal use. When you sign in, Google shows
  _"Google hasn't verified this app"_: click **Advanced → Go to … (unsafe)** to continue. Unverified apps are limited
  to 100 users, which doesn't matter for a client only you use.

## 4. Scopes

**Google Auth Platform → Data Access → Add or remove scopes.** Add these three. They are all _sensitive_ scopes, and
none is _restricted_:

| Scope                                                            | Why                                                                              |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `https://www.googleapis.com/auth/calendar.calendarlist.readonly` | Show your calendars so you can choose which ones to import                       |
| `https://www.googleapis.com/auth/calendar.events.readonly`       | Read events from the calendars you chose. Read-only.                             |
| `https://www.googleapis.com/auth/calendar.app.created`           | Create the **"Founder OS"** calendar and write events **only on that calendar**  |

Founder OS asks for these three at sign-in even if this list is incomplete. Adding them here keeps the consent
screen accurate. Founder OS never asks for full `calendar` access, and it can't change your other calendars.

## 5. Connect

In **Founder OS → Settings → Google Calendar**, click **Connect**. Your browser opens. Choose the account and **keep
every box ticked**. If you untick one, Founder OS reports which permission is missing. The tab then says
_"Founder OS is connected"_ and you can close it.

## Troubleshooting

- **`Error — Reconnect` after about a week:** the app is still in _Testing_ (step 3).
- **`access_denied` / "app not available":** your account isn't listed as a test user (step 3).
- **`invalid_client`:** the client ID or secret is wrong, or the client was deleted (step 2).
- **"Calendar API has not been used in project …":** step 1.
- To remove access: **Founder OS → Settings → Google Calendar → Disconnect**, which also revokes access at Google. You
  can also go to <https://myaccount.google.com/connections>.
