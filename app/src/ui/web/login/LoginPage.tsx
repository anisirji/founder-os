import { useEffect, useState, type FormEvent } from 'react';
import { KeyRound, Loader2, LockKeyhole, MonitorCheck, ShieldCheck, Smartphone } from 'lucide-react';
import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { authPost, authStatus, guessDeviceName, inlineStatus, AuthError, type AuthStatus } from './api';

const PASSWORD_MIN = 4;

/**
 * Sign-in page of the web version (DECISIONS §35, lock 2). Three paths:
 * - "Sign in with passkey" (Touch ID / Face ID) when this site already has a passkey;
 * - "Add this device": the one-time code shown in Founder OS on the Mac (Settings → Web access, or from a browser
 *   that is already signed in), then a new passkey for this device — or, on a device that cannot make passkeys,
 *   "Use a password instead": the same code plus a short password remembers this browser;
 * - a remembered browser coming back: its password (5 wrong tries → it must be paired again).
 * The status usually comes inlined in the page (no round trip); `onSignedIn` gets the sign-in response's boot data.
 */
export function LoginPage({
  onSignedIn = () => window.location.replace('/'),
}: {
  onSignedIn?: (boot: unknown) => void | Promise<void>;
}) {
  const supported = browserSupportsWebAuthn();
  const [initial] = useState(inlineStatus);
  const [status, setStatus] = useState<AuthStatus | null>(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'login' | 'pair' | 'trust' | 'unlock' | null>(null);
  const [mode, setMode] = useState<'login' | 'pair' | 'unlock'>(() =>
    initial ? modeFor(initial, supported) : 'login',
  );
  const [code, setCode] = useState('');
  const [deviceName, setDeviceName] = useState(guessDeviceName);
  const [grant, setGrant] = useState<string | null>(null);
  /** pairing without a passkey: choose this browser's password */
  const [noPasskey, setNoPasskey] = useState(!supported);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');

  useEffect(() => {
    if (initial?.signedIn) return window.location.replace('/');
    if (initial) return;
    authStatus()
      .then((s) => {
        if (s.signedIn) return window.location.replace('/');
        setStatus(s);
        setMode(modeFor(s, browserSupportsWebAuthn()));
      })
      .catch((e: Error) => setError(e.message));
  }, [initial]);

  /** signed in: the session cookie is set; start the app (keeps the button busy until it takes over) */
  const done = (r: { boot?: unknown }) => onSignedIn(r.boot);

  async function signIn() {
    setError(null);
    setBusy('login');
    try {
      const o = await authPost<{ ceremonyId: string; options: PublicKeyCredentialRequestOptionsJSON }>(
        '/auth/passkey/login/options',
        {},
      );
      const response = await startAuthentication({ optionsJSON: o.options });
      await done(await authPost('/auth/passkey/login/verify', { ceremonyId: o.ceremonyId, response }));
    } catch (e) {
      setError(friendly(e));
    } finally {
      setBusy(null);
    }
  }

  async function pair() {
    setError(null);
    setBusy('pair');
    try {
      const o = await authPost<{
        ceremonyId: string;
        options: PublicKeyCredentialCreationOptionsJSON;
        grant: string | null;
      }>('/auth/passkey/register/options', grant ? { grant, deviceName } : { code, deviceName });
      if (o.grant) setGrant(o.grant);
      const response = await startRegistration({ optionsJSON: o.options });
      await done(
        await authPost('/auth/passkey/register/verify', {
          ceremonyId: o.ceremonyId,
          grant: o.grant ?? grant,
          response,
        }),
      );
    } catch (err) {
      if (err instanceof AuthError && err.reason) setGrant(null);
      setError(friendly(err));
    } finally {
      setBusy(null);
    }
  }

  async function trust() {
    setError(null);
    if (password !== confirm) return setError('The two passwords do not match.');
    setBusy('trust');
    try {
      await done(
        await authPost(
          '/auth/device/trust',
          grant ? { grant, deviceName, password } : { code, deviceName, password },
        ),
      );
    } catch (err) {
      if (err instanceof AuthError && err.reason) setGrant(null);
      setError(friendly(err));
    } finally {
      setBusy(null);
    }
  }

  async function unlock(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy('unlock');
    try {
      await done(await authPost('/auth/device/unlock', { password }));
    } catch (err) {
      setPassword('');
      if (err instanceof AuthError && (err.reason === 'locked' || err.reason === 'not_remembered')) {
        setStatus((s) => (s ? { ...s, browser: null } : s));
        setMode('pair');
      }
      setError(friendly(err));
    } finally {
      setBusy(null);
    }
  }

  async function forget() {
    setError(null);
    try {
      await authPost('/auth/device/forget', {});
    } catch {
      /* nothing to undo: pairing again replaces the cookie */
    }
    setStatus((s) => (s ? { ...s, browser: null } : s));
    setPassword('');
    setMode(status?.passkeys && supported ? 'login' : 'pair');
  }

  function submitPair(e: FormEvent) {
    e.preventDefault();
    void (noPasskey ? trust() : pair());
  }

  const codeReady = !!grant || code.replace(/[^A-Z0-9]/gi, '').length === 8;
  const passwordReady = password.length >= PASSWORD_MIN && confirm.length >= PASSWORD_MIN;

  return (
    <main className="flex min-h-full items-center justify-center bg-background p-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] text-foreground">
      <div className="w-full max-w-[400px] rounded-2xl border bg-card p-6 shadow-sm" data-testid="web-login">
        <div className="mb-5 flex items-center gap-3">
          <img src="./pwa/icon-192.png" alt="" className="size-10" />
          <div>
            <h1 className="text-lg font-semibold tracking-tight">Founder OS</h1>
            <p className="text-xs text-muted-foreground">
              {status?.accessEmail ? (
                <span className="inline-flex items-center gap-1">
                  <ShieldCheck className="size-3.5 text-success" /> {status.accessEmail}
                </span>
              ) : mode === 'unlock' ? (
                'Runs on your Mac. Enter this browser’s password.'
              ) : (
                'Runs on your Mac. Sign in with a passkey.'
              )}
            </p>
          </div>
        </div>

        {mode === 'unlock' ? (
          <form className="flex flex-col gap-3" onSubmit={(e) => void unlock(e)}>
            <p className="text-sm text-muted-foreground">
              This browser is remembered as <strong>{status?.browser?.deviceName}</strong>.
            </p>
            <label className="flex flex-col gap-1 text-sm">
              Password
              <Input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                autoFocus
                data-testid="web-unlock-password"
              />
            </label>
            <Button
              size="lg"
              type="submit"
              disabled={busy !== null || password.length < PASSWORD_MIN}
              data-testid="web-unlock-submit"
            >
              {busy === 'unlock' ? <Loader2 className="animate-spin" /> : <LockKeyhole />} Sign in
            </Button>
            {status?.passkeys && supported ? (
              <button
                type="button"
                className="text-sm text-muted-foreground hover:text-foreground"
                onClick={() => setMode('login')}
              >
                Sign in with a passkey instead
              </button>
            ) : null}
            <button
              type="button"
              className="text-sm text-muted-foreground hover:text-foreground"
              onClick={() => void forget()}
              data-testid="web-unlock-forget"
            >
              Forget this browser
            </button>
          </form>
        ) : mode === 'login' && supported ? (
          <div className="flex flex-col gap-3">
            <Button
              size="lg"
              onClick={() => void signIn()}
              disabled={!status || busy !== null}
              data-testid="web-login-passkey"
            >
              {busy === 'login' ? <Loader2 className="animate-spin" /> : <KeyRound />} Sign in with passkey
            </Button>
            <button
              type="button"
              className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
              onClick={() => setMode('pair')}
              data-testid="web-login-add-device"
            >
              Add this device
            </button>
          </div>
        ) : (
          <form className="flex flex-col gap-3" onSubmit={submitPair}>
            <p className="text-sm text-muted-foreground">
              On your Mac, open Founder OS → Settings → Web access and choose{' '}
              <strong>Pair a new device</strong>. Enter the code it shows.
            </p>
            {grant ? (
              <p className="text-sm text-success">
                Code accepted.{' '}
                {noPasskey ? 'Choose a password for this browser.' : 'Create the passkey for this device.'}
              </p>
            ) : (
              <label className="flex flex-col gap-1 text-sm">
                Pairing code
                <Input
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="XXXX-XXXX"
                  autoComplete="one-time-code"
                  autoCapitalize="characters"
                  spellCheck={false}
                  className="font-mono tracking-widest"
                  data-testid="web-pair-code"
                />
              </label>
            )}
            <label className="flex flex-col gap-1 text-sm">
              Device name
              <Input
                value={deviceName}
                onChange={(e) => setDeviceName(e.target.value)}
                maxLength={80}
                data-testid="web-pair-device"
              />
            </label>

            {noPasskey ? (
              <>
                <label className="flex flex-col gap-1 text-sm">
                  Password for this browser
                  <Input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="new-password"
                    maxLength={64}
                    placeholder={`At least ${PASSWORD_MIN} characters`}
                    data-testid="web-trust-password"
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  Repeat password
                  <Input
                    type="password"
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    autoComplete="new-password"
                    maxLength={64}
                    data-testid="web-trust-confirm"
                  />
                </label>
                <Button
                  size="lg"
                  type="submit"
                  disabled={busy !== null || !codeReady || !passwordReady}
                  data-testid="web-pair-trust"
                >
                  {busy === 'trust' ? <Loader2 className="animate-spin" /> : <MonitorCheck />} Remember this
                  browser
                </Button>
                <p className="text-xs text-muted-foreground">
                  {supported ? '' : 'This browser cannot create passkeys. '}It will ask for this password when
                  you sign in again. After 5 wrong tries it is locked out and needs a new code from your Mac.
                </p>
                {supported ? (
                  <button
                    type="button"
                    className="text-sm text-muted-foreground hover:text-foreground"
                    onClick={() => setNoPasskey(false)}
                  >
                    Create a passkey instead
                  </button>
                ) : null}
              </>
            ) : (
              <>
                <Button
                  size="lg"
                  type="submit"
                  disabled={busy !== null || !codeReady}
                  data-testid="web-pair-submit"
                >
                  {busy === 'pair' ? <Loader2 className="animate-spin" /> : <Smartphone />} Create passkey
                </Button>
                <Button
                  size="lg"
                  type="button"
                  variant="outline"
                  disabled={busy !== null}
                  onClick={() => {
                    setError(null);
                    setNoPasskey(true);
                  }}
                  data-testid="web-pair-no-passkey"
                >
                  <LockKeyhole /> Use a password instead
                </Button>
                <p className="text-xs text-muted-foreground">
                  No passkey option on this device? Use a short password for this browser instead.
                </p>
              </>
            )}

            {status?.passkeys && supported ? (
              <button
                type="button"
                className="text-sm text-muted-foreground hover:text-foreground"
                onClick={() => setMode('login')}
              >
                I already have a passkey
              </button>
            ) : null}
          </form>
        )}

        {error ? (
          <p
            className="mt-4 rounded-md bg-danger/10 px-3 py-2 text-sm text-danger"
            role="alert"
            data-testid="web-login-error"
          >
            {error}
          </p>
        ) : null}
      </div>
    </main>
  );
}

/** The form for a sign-in status: password for a remembered browser, pairing when no passkey can be used. */
function modeFor(s: AuthStatus, supported: boolean): 'login' | 'pair' | 'unlock' {
  if (s.browser) return 'unlock';
  return !s.passkeys || !supported ? 'pair' : 'login';
}

function friendly(e: unknown): string {
  const err = e as Error & { name?: string };
  if (err?.name === 'NotAllowedError') return 'The passkey prompt was cancelled or timed out. Try again.';
  if (err?.name === 'InvalidStateError')
    return 'This device already has a Founder OS passkey. Sign in instead.';
  return err?.message || 'Something went wrong.';
}
