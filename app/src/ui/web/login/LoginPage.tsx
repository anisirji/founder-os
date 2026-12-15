import { useEffect, useState, type FormEvent } from 'react';
import { KeyRound, Loader2, MonitorCheck, ShieldCheck, Smartphone } from 'lucide-react';
import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { authPost, authStatus, guessDeviceName, AuthError, type AuthStatus } from './api';

/**
 * Sign-in page of the web version (DECISIONS §35, lock 2 — passkeys). Two paths:
 * - "Sign in with passkey" (Touch ID / Face ID) when this site already has a passkey;
 * - "Add this device": the one-time code shown in Founder OS on the Mac (Settings → Web access, or from a browser
 *   that is already signed in), then a new passkey for this device — or, on a device that cannot make passkeys,
 *   "Use without a passkey": the same code remembers this browser (HttpOnly cookie, 90 days from last use).
 */
export function LoginPage() {
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'login' | 'pair' | 'trust' | null>(null);
  const [mode, setMode] = useState<'login' | 'pair'>('login');
  const [code, setCode] = useState('');
  const [deviceName, setDeviceName] = useState(guessDeviceName);
  const [grant, setGrant] = useState<string | null>(null);
  const supported = browserSupportsWebAuthn();

  useEffect(() => {
    authStatus()
      .then((s) => {
        if (s.signedIn) return window.location.replace('/');
        setStatus(s);
        if (!s.passkeys || !browserSupportsWebAuthn()) setMode('pair');
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  const done = () => window.location.replace('/');

  async function signIn() {
    setError(null);
    setBusy('login');
    try {
      const o = await authPost<{ ceremonyId: string; options: PublicKeyCredentialRequestOptionsJSON }>(
        '/auth/passkey/login/options',
        {},
      );
      const response = await startAuthentication({ optionsJSON: o.options });
      await authPost('/auth/passkey/login/verify', { ceremonyId: o.ceremonyId, response });
      done();
    } catch (e) {
      setError(friendly(e));
    } finally {
      setBusy(null);
    }
  }

  async function pair(e: FormEvent) {
    e.preventDefault();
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
      await authPost('/auth/passkey/register/verify', {
        ceremonyId: o.ceremonyId,
        grant: o.grant ?? grant,
        response,
      });
      done();
    } catch (err) {
      if (err instanceof AuthError && err.reason) setGrant(null);
      setError(friendly(err));
    } finally {
      setBusy(null);
    }
  }

  async function trust() {
    setError(null);
    setBusy('trust');
    try {
      await authPost('/auth/device/trust', grant ? { grant, deviceName } : { code, deviceName });
      done();
    } catch (err) {
      if (err instanceof AuthError && err.reason) setGrant(null);
      setError(friendly(err));
    } finally {
      setBusy(null);
    }
  }

  const codeReady = !!grant || code.replace(/[^A-Z0-9]/gi, '').length === 8;

  return (
    <main className="flex min-h-full items-center justify-center bg-background p-4 text-foreground">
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
              ) : (
                'Runs on your Mac. Sign in with a passkey.'
              )}
            </p>
          </div>
        </div>

        {mode === 'login' && supported ? (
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
          <form className="flex flex-col gap-3" onSubmit={(e) => void pair(e)}>
            <p className="text-sm text-muted-foreground">
              On your Mac, open Founder OS → Settings → Web access and choose{' '}
              <strong>Pair a new device</strong>. Enter the code it shows.
            </p>
            {grant ? (
              <p className="text-sm text-success">
                Code accepted. Create the passkey for this device, or use it without one.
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
            {supported ? (
              <Button
                size="lg"
                type="submit"
                disabled={busy !== null || !codeReady}
                data-testid="web-pair-submit"
              >
                {busy === 'pair' ? <Loader2 className="animate-spin" /> : <Smartphone />} Create passkey
              </Button>
            ) : null}
            <Button
              size="lg"
              type="button"
              variant={supported ? 'outline' : 'default'}
              disabled={busy !== null || !codeReady}
              onClick={() => void trust()}
              data-testid="web-pair-trust"
            >
              {busy === 'trust' ? <Loader2 className="animate-spin" /> : <MonitorCheck />} Use without a
              passkey
            </Button>
            <p className="text-xs text-muted-foreground">
              {supported
                ? 'No passkey option on this device? Use it without one: this browser stays signed in'
                : 'This browser cannot create passkeys, so it will be remembered instead: it stays signed in'}{' '}
              until you sign out, revoke it on your Mac, or leave it unused for 90 days. Only on your own
              device.
            </p>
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

function friendly(e: unknown): string {
  const err = e as Error & { name?: string };
  if (err?.name === 'NotAllowedError') return 'The passkey prompt was cancelled or timed out. Try again.';
  if (err?.name === 'InvalidStateError')
    return 'This device already has a Founder OS passkey. Sign in instead.';
  return err?.message || 'Something went wrong.';
}
