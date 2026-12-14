import { describe, expect, it, vi } from 'vitest';
import { createHiddenWindowRecorder, type IpcMainLike } from '@core/capture/voice/bridge.js';
import { VoiceDumpController, type VoiceDumpDeps } from '@core/capture/voice/controller.js';
import {
  ensureMicrophoneAccess,
  MIC_SETTINGS_URL,
  type MediaAccessLike,
} from '@core/capture/voice/permissions.js';
import { RECORDER_CHANNELS, type RecordedAudio, type RecorderBridge } from '@core/capture/voice/protocol.js';
import type { ManagedWindow } from '@core/capture/windows/types.js';
import { WEBM, fixedClock } from './fixtures.js';

function media(status: ReturnType<MediaAccessLike['getMediaAccessStatus']>, answer = true): MediaAccessLike {
  return { getMediaAccessStatus: () => status, askForMediaAccess: vi.fn(async () => answer) };
}

class FakeRecorder implements RecorderBridge {
  audio: RecordedAudio = { data: WEBM, mime: 'audio/webm;codecs=opus', durationMs: 5_000 };
  start = vi.fn(async () => {});
  stop = vi.fn(async () => this.audio);
  cancel = vi.fn(async () => {});
  interrupted: Array<(e: string) => void> = [];
  onInterrupted(cb: (e: string) => void) {
    this.interrupted.push(cb);
  }
}

function setup(over: Partial<VoiceDumpDeps> = {}) {
  const recorder = new FakeRecorder();
  const capture = {
    captureAudio: vi.fn(async () => ({ itemId: 'item_1', kind: 'audio' as const, autoQueued: true })),
  };
  const notify = vi.fn();
  const openExternal = vi.fn();
  const states: string[] = [];
  const timers: Array<() => void> = [];
  const ctl = new VoiceDumpController({
    recorder,
    mediaAccess: media('granted'),
    capture,
    clock: fixedClock(),
    notify,
    openExternal,
    onStateChange: (s) => states.push(s.state),
    setTimer: (cb) => timers.push(cb),
    clearTimer: () => {},
    ...over,
  });
  return { ctl, recorder, capture, notify, openExternal, states, timers };
}

describe('microphone permission', () => {
  it('maps macOS statuses', async () => {
    expect(await ensureMicrophoneAccess(media('granted'))).toBe('granted');
    expect(await ensureMicrophoneAccess(media('unknown'))).toBe('granted');
    expect(await ensureMicrophoneAccess(media('not-determined', true))).toBe('granted');
    expect(await ensureMicrophoneAccess(media('not-determined', false))).toBe('denied');
    expect(await ensureMicrophoneAccess(media('denied'))).toBe('denied');
    expect(await ensureMicrophoneAccess(media('restricted'))).toBe('restricted');
  });
});

describe('VoiceDumpController (⌥⌘R)', () => {
  it('toggle starts, toggle again stops and captures the webm', async () => {
    const { ctl, capture, states } = setup();
    expect(await ctl.toggle()).toEqual({ action: 'started' });
    expect(ctl.current.state).toBe('recording');
    expect(ctl.current.startedAt).toBe('2026-12-14T10:30:00.000Z');
    const r = await ctl.toggle();
    expect(r).toMatchObject({ action: 'saved', result: { itemId: 'item_1' } });
    expect(capture.captureAudio).toHaveBeenCalledWith(
      expect.objectContaining({
        data: WEBM,
        declaredMime: 'audio/webm;codecs=opus',
        durationMs: 5_000,
        source: 'hotkey_voice',
      }),
    );
    expect(states).toEqual(['starting', 'recording', 'stopping', 'idle']);
  });

  it('denied permission → notify + open System Settings, stays idle', async () => {
    const { ctl, recorder, notify, openExternal } = setup({ mediaAccess: media('denied') });
    const r = await ctl.toggle();
    expect(r).toMatchObject({ action: 'error', stage: 'permission' });
    expect(openExternal).toHaveBeenCalledWith(MIC_SETTINGS_URL);
    expect(notify).toHaveBeenCalledWith('Microphone access needed', expect.any(String));
    expect(recorder.start).not.toHaveBeenCalled();
    expect(ctl.current.state).toBe('idle');
  });

  it('recorder start failure returns to idle', async () => {
    const { ctl, recorder } = setup();
    recorder.start.mockRejectedValueOnce(
      Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }),
    );
    expect(await ctl.toggle()).toMatchObject({
      action: 'error',
      stage: 'start',
      message: 'Microphone access was blocked.',
    });
    expect(ctl.current.state).toBe('idle');
  });

  it('discards accidental very short recordings', async () => {
    const { ctl, recorder, capture } = setup();
    recorder.audio = { data: WEBM, mime: 'audio/webm', durationMs: 200 };
    await ctl.toggle();
    expect(await ctl.toggle()).toEqual({ action: 'discarded', reason: 'too_short' });
    expect(capture.captureAudio).not.toHaveBeenCalled();
  });

  it('ignores presses while starting/stopping', async () => {
    const { ctl, recorder } = setup();
    let release!: () => void;
    recorder.start.mockImplementationOnce(() => new Promise<void>((r) => (release = r)));
    const p = ctl.toggle();
    await Promise.resolve();
    expect(await ctl.toggle()).toEqual({ action: 'ignored', reason: 'busy' });
    release();
    expect(await p).toEqual({ action: 'started' });
  });

  it('save failure rescues the recording', async () => {
    const rescue = vi.fn(async () => '/tmp/recovered/voice.webm');
    const { ctl, capture, notify } = setup({ rescue });
    capture.captureAudio.mockRejectedValueOnce(new Error('disk full'));
    await ctl.toggle();
    const r = await ctl.toggle();
    expect(r).toMatchObject({ action: 'error', stage: 'save', rescuedPath: '/tmp/recovered/voice.webm' });
    expect(notify).toHaveBeenLastCalledWith(
      'Voice dump not added to Inbox',
      expect.stringContaining('/tmp/recovered'),
    );
    expect(ctl.current.state).toBe('idle');
  });

  it('auto-stops at max duration and on device interruption', async () => {
    const a = setup();
    await a.ctl.toggle();
    a.timers[0]!();
    await vi.waitFor(() => expect(a.capture.captureAudio).toHaveBeenCalledTimes(1));
    const b = setup();
    await b.ctl.toggle();
    b.recorder.interrupted[0]!('Microphone disconnected.');
    await vi.waitFor(() => expect(b.capture.captureAudio).toHaveBeenCalledTimes(1));
  });

  it('cancel discards without capturing', async () => {
    const { ctl, recorder, capture } = setup();
    await ctl.toggle();
    expect(await ctl.cancel()).toEqual({ action: 'discarded', reason: 'cancelled' });
    expect(recorder.cancel).toHaveBeenCalled();
    expect(capture.captureAudio).not.toHaveBeenCalled();
  });
});

describe('hidden-window recorder bridge', () => {
  function harness() {
    let listener: ((e: { sender: { id: number } }, ...a: unknown[]) => void) | undefined;
    const ipcMain: IpcMainLike = {
      on: (ch, l) => {
        expect(ch).toBe(RECORDER_CHANNELS.reply);
        listener = l;
      },
      removeListener: vi.fn(),
    };
    const sent: Array<{ channel: string; msg: { id: number; type: string } }> = [];
    let closed: (() => void) | undefined;
    const win: ManagedWindow = {
      webContentsId: 7,
      show: vi.fn(),
      showInactive: vi.fn(),
      focus: vi.fn(),
      hide: vi.fn(),
      close: vi.fn(),
      isDestroyed: () => false,
      isVisible: () => false,
      setPosition: vi.fn(),
      send: (channel, msg) => sent.push({ channel, msg: msg as { id: number; type: string } }),
      onBlur: vi.fn(),
      onClosed: (cb) => (closed = cb),
      ready: async () => {},
    };
    const createWindow = vi.fn(() => win);
    const bridge = createHiddenWindowRecorder({ createWindow, ipcMain, timeoutMs: 1000 });
    const reply = (senderId: number, msg: unknown) => listener!({ sender: { id: senderId } }, msg);
    return { bridge, sent, reply, createWindow, close: () => closed?.() };
  }

  it('round-trips start/stop and only trusts the recorder window', async () => {
    const h = harness();
    const started = h.bridge.start();
    await vi.waitFor(() => expect(h.sent).toHaveLength(1));
    expect(h.sent[0]!.msg).toMatchObject({ type: 'start', options: { mimeType: 'audio/webm;codecs=opus' } });
    h.reply(99, { id: h.sent[0]!.msg.id, ok: true, type: 'started' }); // spoofed sender ignored
    h.reply(7, { id: h.sent[0]!.msg.id, ok: true, type: 'started' });
    await started;
    const stopping = h.bridge.stop();
    await vi.waitFor(() => expect(h.sent).toHaveLength(2));
    h.reply(7, {
      id: h.sent[1]!.msg.id,
      ok: true,
      type: 'stopped',
      data: WEBM.buffer,
      mime: 'audio/webm',
      durationMs: 900,
    });
    const audio = await stopping;
    expect(audio.data.byteLength).toBe(WEBM.byteLength);
    expect(h.createWindow).toHaveBeenCalledTimes(1);
  });

  it('propagates renderer errors and window close', async () => {
    const h = harness();
    const p = h.bridge.start();
    await vi.waitFor(() => expect(h.sent).toHaveLength(1));
    h.reply(7, {
      id: h.sent[0]!.msg.id,
      ok: false,
      error: 'Permission denied',
      errorName: 'NotAllowedError',
    });
    await expect(p).rejects.toMatchObject({ name: 'NotAllowedError' });
    const p2 = h.bridge.stop();
    await vi.waitFor(() => expect(h.sent).toHaveLength(2));
    h.close();
    await expect(p2).rejects.toThrow('closed');
  });

  it('forwards unsolicited interruptions', async () => {
    const h = harness();
    const cb = vi.fn();
    h.bridge.onInterrupted(cb);
    const p = h.bridge.start();
    await vi.waitFor(() => expect(h.sent).toHaveLength(1));
    h.reply(7, { id: h.sent[0]!.msg.id, ok: true, type: 'started' });
    await p;
    h.reply(7, { id: -1, ok: false, type: 'interrupted', error: 'Microphone disconnected.' });
    expect(cb).toHaveBeenCalledWith('Microphone disconnected.');
  });
});
