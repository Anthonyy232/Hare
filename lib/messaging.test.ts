import { afterEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import type { HareMessage } from './messages';
import { getTabMedia, setTabSpeed, withTimeout } from './messaging';

describe('bounded requests', () => {
  afterEach(() => vi.useRealTimers());
  it('clears the timer after a successful request', async () => {
    vi.useFakeTimers();
    expect(await withTimeout(Promise.resolve(42))).toBe(42);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('times out a frame that never responds', async () => {
    vi.useFakeTimers();
    const result = expect(withTimeout(new Promise(() => {}), 100)).rejects.toThrow('did not respond');
    await vi.advanceTimersByTimeAsync(100);
    await result;
  });
});

describe('tab media', () => {
  afterEach(() => vi.restoreAllMocks());

  it('treats frames that fail or answer with a failure as having no media', async () => {
    vi.spyOn(browser.webNavigation, 'getAllFrames').mockResolvedValue([
      { frameId: 0 },
      { frameId: 1 },
      { frameId: 2 },
    ] as never);
    vi.spyOn(browser.tabs, 'sendMessage').mockImplementation(((
      _tab: number,
      _message: HareMessage,
      { frameId }: { frameId: number },
    ) =>
      frameId === 1
        ? Promise.reject(new Error('no receiver'))
        : Promise.resolve(frameId === 0 ? { speeds: [1.5] } : { success: false, error: 'boom' })) as never);
    expect(await getTabMedia(1)).toEqual([
      { frameId: 0, speeds: [1.5] },
      { frameId: 2, speeds: [] },
    ]);
  });

  it('reports false when a frame answers the speed change with a failure', async () => {
    vi.spyOn(browser.webNavigation, 'getAllFrames').mockResolvedValue([{ frameId: 0 }, { frameId: 1 }] as never);
    vi.spyOn(browser.tabs, 'sendMessage').mockImplementation(((
      _tab: number,
      message: HareMessage,
      { frameId }: { frameId: number },
    ) => {
      if (message.type !== 'SET_SPEED') return Promise.resolve({ speeds: [1] });
      return Promise.resolve(frameId === 0 ? { success: true } : { success: false, error: 'boom' });
    }) as never);
    expect(await setTabSpeed(1, 2)).toBe(false);
  });
});
