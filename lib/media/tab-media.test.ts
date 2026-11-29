import { afterEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import type { HareMessage } from '../messages';
import { getTabMedia, mediaSummary, setTabSpeed } from './tab-media';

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

describe('media summary', () => {
  it.each([
    ['no media', [], { videoCount: 0, currentSpeed: 1, mixedSpeeds: false }],
    ['equal speeds', [{ speeds: [2, 2.001] }], { videoCount: 2, currentSpeed: 2, mixedSpeeds: false }],
    ['mixed speeds', [{ speeds: [1, 1.25] }], { videoCount: 2, currentSpeed: 1, mixedSpeeds: true }],
    [
      'several frames',
      [{ speeds: [] }, { speeds: [1.5] }, { speeds: [1.5, 2] }],
      { videoCount: 3, currentSpeed: 1.5, mixedSpeeds: true },
    ],
  ])('summarizes %s', (_, frames, summary) => {
    expect(mediaSummary(frames)).toEqual(summary);
  });
});
