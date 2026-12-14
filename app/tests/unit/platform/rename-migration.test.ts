import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readRenameMarker, RENAME_LOG_FILE, resolveDataDir } from '@core/platform/dataDir';
import { createFileSecretsStore, type SecretCipher } from '@core/platform/secretsFile';
import { runRenameFollowUp } from '@core/platform/renameNotice';

let appData: string;
beforeEach(() => {
  appData = mkdtempSync(join(tmpdir(), 'founderos-rename-'));
});
afterEach(() => rmSync(appData, { recursive: true, force: true }));

const quiet = { log: () => {} };

/** Fake Keychain: values "encrypted" under one key only decrypt with the same key. */
function cipher(key: string): SecretCipher {
  return {
    isAvailable: () => true,
    encrypt: (v) => Buffer.from(`${key}:${v}`),
    decrypt: (b) => {
      const s = b.toString();
      if (!s.startsWith(`${key}:`)) throw new Error('Error while decrypting the ciphertext');
      return s.slice(key.length + 1);
    },
  };
}

function seedOldFolder(name = 'AniOS') {
  const old = join(appData, name);
  mkdirSync(join(old, 'attachments', '2026-12'), { recursive: true });
  mkdirSync(join(old, 'backups'), { recursive: true });
  writeFileSync(join(old, 'ani.db'), 'db-bytes');
  writeFileSync(join(old, 'ani.db-wal'), 'wal-bytes');
  writeFileSync(join(old, 'attachments', '2026-12', 'note.m4a'), 'audio');
  writeFileSync(join(old, 'backups', 'ani-2026-12-13.db'), 'backup');
  const oldStore = createFileSecretsStore(join(old, 'secrets.json'), cipher('ani-os-keychain'));
  oldStore.set('anthropic.api_key', 'sk-ant');
  oldStore.set('mcp.token', 'tok');
  return old;
}

describe('data folder rename (AniOS → FounderOS)', () => {
  it('fresh install: uses FounderOS and moves nothing', () => {
    const r = resolveDataDir({ appData, packaged: true, ...quiet });
    expect(r).toEqual({ status: 'fresh', dir: join(appData, 'FounderOS') });
    expect(existsSync(r.dir)).toBe(false);
  });

  it('moves the whole old folder (db, WAL, attachments, backups, secrets) and logs it', () => {
    const old = seedOldFolder();
    const log = vi.fn();
    const r = resolveDataDir({ appData, packaged: true, log, now: () => new Date('2026-12-14T10:00:00Z') });
    const dir = join(appData, 'FounderOS');
    expect(r).toEqual({ status: 'moved', dir, from: old });
    expect(existsSync(old)).toBe(false);
    expect(readFileSync(join(dir, 'ani.db'), 'utf8')).toBe('db-bytes');
    expect(readFileSync(join(dir, 'ani.db-wal'), 'utf8')).toBe('wal-bytes');
    expect(readFileSync(join(dir, 'attachments', '2026-12', 'note.m4a'), 'utf8')).toBe('audio');
    expect(readFileSync(join(dir, 'backups', 'ani-2026-12-13.db'), 'utf8')).toBe('backup');
    expect(existsSync(join(dir, 'secrets.json'))).toBe(true);
    expect(readRenameMarker(dir)).toMatchObject({
      from: old,
      to: dir,
      movedAt: '2026-12-14T10:00:00.000Z',
      secretsCheckPending: true,
      noticeShown: false,
    });
    expect(readFileSync(join(dir, RENAME_LOG_FILE), 'utf8')).toContain(`moved data folder ${old} -> ${dir}`);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('moved data folder'));
  });

  it('dev builds move AniOS-dev → FounderOS-dev and leave the packaged folder alone', () => {
    seedOldFolder('AniOS');
    const oldDev = seedOldFolder('AniOS-dev');
    const r = resolveDataDir({ appData, packaged: false, ...quiet });
    expect(r).toEqual({ status: 'moved', dir: join(appData, 'FounderOS-dev'), from: oldDev });
    expect(existsSync(join(appData, 'AniOS'))).toBe(true);
  });

  it('runs once: the next launch just uses FounderOS', () => {
    seedOldFolder();
    resolveDataDir({ appData, packaged: true, ...quiet });
    expect(resolveDataDir({ appData, packaged: true, ...quiet }).status).toBe('current');
  });

  it('never touches the old folder when FounderOS already exists', () => {
    const old = seedOldFolder();
    mkdirSync(join(appData, 'FounderOS'));
    const log = vi.fn();
    const r = resolveDataDir({ appData, packaged: true, log });
    expect(r.status).toBe('current');
    expect(readFileSync(join(old, 'ani.db'), 'utf8')).toBe('db-bytes');
    expect(log).toHaveBeenCalledWith(expect.stringContaining('leaving'));
  });

  it('does not move while the old app still holds the folder (live SingletonLock)', () => {
    const old = seedOldFolder();
    symlinkSync('my-mac.local-4242', join(old, 'SingletonLock'));
    const r = resolveDataDir({ appData, packaged: true, ...quiet, isPidAlive: (pid) => pid === 4242 });
    expect(r.status).toBe('blocked');
    expect(existsSync(join(old, 'ani.db'))).toBe(true);
    expect(existsSync(join(appData, 'FounderOS'))).toBe(false);
  });

  it('a stale SingletonLock (dead pid) does not block the move', () => {
    const old = seedOldFolder();
    symlinkSync('my-mac.local-4242', join(old, 'SingletonLock'));
    const r = resolveDataDir({ appData, packaged: true, ...quiet, isPidAlive: () => false });
    expect(r.status).toBe('moved');
  });

  it('if the move fails, keeps using the old folder in place (no data loss)', () => {
    const old = seedOldFolder();
    // Read-only parent: rename(2) fails with EACCES.
    chmodSync(appData, 0o500);
    try {
      const r = resolveDataDir({ appData, packaged: true, ...quiet });
      expect(r.status).toBe('failed');
      expect(r.dir).toBe(old);
      expect(readFileSync(join(old, 'ani.db'), 'utf8')).toBe('db-bytes');
    } finally {
      chmodSync(appData, 0o700);
    }
  });
});

describe('secrets after the rename', () => {
  it('undecryptable secrets are kept, marked "needs re-entry", and cleared by saving again', () => {
    seedOldFolder();
    const { dir } = resolveDataDir({ appData, packaged: true, ...quiet });
    const file = join(dir, 'secrets.json');
    const store = createFileSecretsStore(file, cipher('founder-os-keychain'));
    expect(store.has('anthropic.api_key')).toBe(true);
    expect(store.needsReentry('anthropic.api_key')).toBe(false); // not known until tried
    expect(store.get('anthropic.api_key')).toBeNull(); // no crash
    expect(store.needsReentry('anthropic.api_key')).toBe(true);
    expect(store.has('anthropic.api_key')).toBe(true); // ciphertext kept, never deleted
    expect(JSON.parse(readFileSync(file, 'utf8'))).toHaveProperty('anthropic.api_key');

    store.set('anthropic.api_key', 'sk-new');
    expect(store.needsReentry('anthropic.api_key')).toBe(false);
    expect(store.get('anthropic.api_key')).toBe('sk-new');
  });

  it('follow-up checks every secret once, shows one notice, and never again', () => {
    seedOldFolder();
    const { dir } = resolveDataDir({ appData, packaged: true, ...quiet });
    const store = createFileSecretsStore(join(dir, 'secrets.json'), cipher('founder-os-keychain'));
    const notify = vi.fn();
    const notice = runRenameFollowUp({ userData: dir, secrets: store, notify });
    expect(store.listNeedsReentry()).toEqual(['anthropic.api_key', 'mcp.token']);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notice?.title).toBe('Welcome to Founder OS');
    expect(notice?.body).toContain('Claude API key');
    expect(notice?.body).toContain('Settings → MCP');
    expect(notice?.body).not.toContain('mcp.token');
    expect(readRenameMarker(dir)).toMatchObject({
      secretsCheckPending: false,
      noticeShown: true,
      secretsNeedingReentry: ['anthropic.api_key', 'mcp.token'],
    });
    expect(runRenameFollowUp({ userData: dir, secrets: store, notify })).toBeNull();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('follow-up is a no-op without a migration', () => {
    const dir = join(appData, 'FounderOS');
    mkdirSync(dir);
    const notify = vi.fn();
    const verifyAll = vi.fn(() => []);
    expect(runRenameFollowUp({ userData: dir, secrets: { verifyAll }, notify })).toBeNull();
    expect(verifyAll).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });
});
