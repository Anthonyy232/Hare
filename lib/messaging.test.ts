import { afterEach, describe, expect, it, vi } from 'vitest';
import { messageListener, withTimeout } from './messaging';

describe('browser replies', () => {
  it('keeps the channel open for a failure from an asynchronous handler', async () => {
    const reply = Promise.withResolvers<unknown>();
    const listener = messageListener(() => Promise.reject(new Error('Playback failed')));
    expect(listener({ type: 'SYNC_PLAY', payload: {} }, {}, reply.resolve)).toBe(true);
    await expect(reply.promise).resolves.toEqual({ success: false, error: 'Playback failed' });
  });

  it('reports unhandled messages', async () => {
    const reply = Promise.withResolvers<unknown>();
    const listener = messageListener(async () => undefined);
    listener({ type: 'GET_STATUS' }, {}, reply.resolve);
    await expect(reply.promise).resolves.toEqual({ success: false, error: 'Unknown message type' });
  });
});

describe('bounded requests', () => {
  afterEach(() => vi.useRealTimers());
  it('clears the timer after a successful request', async () => {
    vi.useFakeTimers();
    expect(await withTimeout(Promise.resolve(42))).toBe(42);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('times out a frame that never responds', async () => {
    vi.useFakeTimers();
    const result = expect(withTimeout(new Promise(() => {}))).rejects.toThrow('did not respond');
    await vi.advanceTimersToNextTimerAsync();
    await result;
  });
});
