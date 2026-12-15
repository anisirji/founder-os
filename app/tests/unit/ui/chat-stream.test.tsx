/**
 * Streaming AI replies in the chat view (DECISIONS §24): a REAL in-memory app (bus, chat_send, chat:stream events)
 * behind a fake `window.ani`, with a scripted AI service whose progress the test releases step by step.
 */
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatStreamPayload } from '@shared/chat';
import { initAi, resetAi } from '@core/ai/runtime';
import type { AiService, ToolTurnResult } from '@core/ai/service';
import type { ChatStreamEvent } from '@core/ai/types';
import { setChatRuntime } from '@core/chat/bus';
import { bindInvalidation } from '@ui/lib/query';
import { ChatView } from '@ui/chat/ChatView';
import { useChatUi } from '@ui/chat/store';
import { newLiveTurn, reduceLiveTurn, type LiveTurn } from '@ui/chat/stream';
import { createTestEnv, type TestEnv } from '../../helpers/db';

vi.setConfig({ testTimeout: 20_000 });

describe('reduceLiveTurn', () => {
  const ev = (e: Partial<ChatStreamPayload> & Pick<ChatStreamPayload, 'type'>, id = 's') =>
    ({ streamId: id, threadId: 't', seq: 0, ...e }) as ChatStreamPayload;
  const run = (events: ChatStreamPayload[], t: LiveTurn = newLiveTurn('s')) =>
    events.reduce(reduceLiveTurn, t);

  it('appends deltas of a step; a later step with text replaces it; tools show until text resumes', () => {
    let t = run([ev({ type: 'start' }), ev({ type: 'text', step: 0, text: 'Let me ' })]);
    t = run(
      [ev({ type: 'text', step: 0, text: 'check.' }), ev({ type: 'tool', step: 0, label: 'list tasks' })],
      t,
    );
    expect(t).toMatchObject({ text: 'Let me check.', tool: 'list tasks' });
    // whitespace-only start of the next step keeps the old text (the final message would too)
    t = run([ev({ type: 'text', step: 1, text: '\n' })], t);
    expect(t).toMatchObject({ text: 'Let me check.', tool: 'list tasks' });
    t = run([ev({ type: 'text', step: 1, text: 'You have 2.' })], t);
    expect(t).toMatchObject({ step: 1, text: '\nYou have 2.', tool: null });
    t = run([ev({ type: 'text', step: 0, text: 'late' }), ev({ type: 'text', step: 1, text: ' Done' })], t);
    expect(t.text).toBe('\nYou have 2. Done');
    t = run([ev({ type: 'end' }), ev({ type: 'text', step: 1, text: 'after end' })], t);
    expect(t).toMatchObject({ done: true, text: '\nYou have 2. Done' });
  });

  it('ignores other streams; a step without text before a tool does not blank anything', () => {
    let t = run([
      ev({ type: 'text', step: 0, text: 'mine' }),
      ev({ type: 'text', step: 0, text: 'theirs' }, 'x'),
    ]);
    expect(t.text).toBe('mine');
    t = run([
      ev({ type: 'tool', step: 0, label: 'create task' }),
      ev({ type: 'text', step: 1, text: 'Ok.' }),
    ]);
    expect(t).toMatchObject({ step: 1, text: 'Ok.', tool: null });
  });
});

describe('ChatView streams the AI reply', () => {
  let env: TestEnv;
  let unbind: (() => void) | undefined;
  /** the scripted turn: the test emits progress and then finishes it */
  let turn: { emit(e: ChatStreamEvent): void; finish(text: string): void } | null;

  beforeEach(() => {
    env = createTestEnv({ now: new Date('2026-12-14T04:00:00.000Z') });
    setChatRuntime({ bus: env.bus, db: env.db, events: env.events });
    const service = {
      gate: { assertAllowed: async () => {} },
      chat: (_h: unknown, _t: unknown, opts: { onStream?: (e: ChatStreamEvent) => void } = {}) =>
        new Promise<ToolTurnResult>((resolve) => {
          turn = {
            emit: (e) => opts.onStream?.(e),
            finish: (text) =>
              resolve({
                text,
                toolCalls: [],
                pendingConfirmations: [],
                usage: { input_tokens: 1, output_tokens: 1, model: 'm', calls: 1, est_cost_usd: 0 },
                finish: 'end',
                batchId: 'b1',
                executor: {} as ToolTurnResult['executor'],
              }),
          };
        }),
    } as unknown as AiService;
    initAi({ db: env.db, bus: env.bus, overrides: { service } });
    turn = null;
    useChatUi.setState({ activeThreadId: null, pending: null, busy: false, draft: '', live: null });
  });
  afterEach(() => {
    unbind?.();
    resetAi();
    setChatRuntime(null);
    env.close();
  });

  function mount(opts: { events?: boolean } = {}) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 } } });
    (window as unknown as { ani: unknown }).ani = {
      run: (name: string, input: unknown) => env.bus.runRaw(name, input, { actor: 'user' }),
      on: (event: string, cb: (p: unknown) => void) =>
        // events: false → the event stream is down for chat:stream (the web bridge reconnecting)
        opts.events === false && event === 'chat:stream'
          ? () => {}
          : env.events.on(event as never, cb as never),
    };
    unbind = bindInvalidation(qc);
    return render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <ChatView variant="panel" />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }
  const send = async (text: string) => {
    await userEvent.type(screen.getByTestId('ai-input'), `${text}{Enter}`);
    await waitFor(() => expect(turn).not.toBeNull());
  };

  it('shows partial text, a "using …" line during tools, then the persisted message once (no duplicate)', async () => {
    mount();
    await send('what should I do now?');
    expect(screen.getByTestId('chat-thinking')).toBeInTheDocument(); // nothing streamed yet

    act(() => turn!.emit({ type: 'text', step: 0, text: 'Let me look at ' }));
    await waitFor(() => expect(screen.getByTestId('chat-live-text')).toHaveTextContent('Let me look at'));
    expect(screen.queryByTestId('chat-thinking')).toBeNull();
    expect(screen.getByTestId('chat-live')).toHaveAttribute('data-state', 'streaming');

    act(() => turn!.emit({ type: 'text', step: 0, text: 'your **plan**.' }));
    act(() => turn!.emit({ type: 'tool', step: 0, name: 'get_day_plan' }));
    await waitFor(() =>
      expect(screen.getByTestId('chat-live-tool')).toHaveTextContent('Using get day plan…'),
    );
    // markdown renders while streaming
    expect(within(screen.getByTestId('chat-live-text')).getByText('plan').tagName).toBe('STRONG');

    act(() => turn!.emit({ type: 'text', step: 1, text: 'Next: the ' }));
    act(() => turn!.emit({ type: 'text', step: 1, text: 'login fix.' }));
    await waitFor(() =>
      expect(screen.getByTestId('chat-live-text')).toHaveTextContent('Next: the login fix.'),
    );
    expect(screen.queryByTestId('chat-live-tool')).toBeNull();

    act(() => turn!.finish('Next: the login fix.'));
    await waitFor(() =>
      expect(screen.getAllByTestId('ai-message').filter((m) => m.dataset.role === 'assistant')).toHaveLength(
        1,
      ),
    );
    await waitFor(() => expect(screen.queryByTestId('chat-live')).toBeNull());
    const reply = screen.getAllByTestId('ai-message').find((m) => m.dataset.role === 'assistant')!;
    expect(reply).toHaveTextContent('Next: the login fix.');
    expect(useChatUi.getState()).toMatchObject({ busy: false, live: null });
  });

  it('without the event stream it behaves as before: thinking dots, then the reply', async () => {
    mount({ events: false });
    await send('hello there');
    act(() => turn!.emit({ type: 'text', step: 0, text: 'Hi' }));
    expect(screen.getByTestId('chat-thinking')).toBeInTheDocument();
    expect(screen.queryByTestId('chat-live')).toBeNull();
    act(() => turn!.finish('Hi!'));
    await waitFor(() =>
      expect(
        screen.getAllByTestId('ai-message').find((m) => m.dataset.role === 'assistant') ?? null,
      ).toHaveTextContent('Hi!'),
    );
    expect(screen.queryByTestId('chat-thinking')).toBeNull();
  });
});
