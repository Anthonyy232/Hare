import { afterEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { getTabMedia, setTabSpeed } from './tab-media';

function mockFrames(...ids: number[]) {
  vi.spyOn(browser.webNavigation, 'getAllFrames').mockResolvedValue(ids.map(frameId => ({ frameId })) as never);
  const send = vi.fn();
  vi.spyOn(browser.tabs, 'sendMessage').mockImplementation(send);
  return send;
}

describe('tab media', () => {
  afterEach(() => vi.restoreAllMocks());

  it('counts only media from responding frames', async () => {
    mockFrames(0, 1, 2)
      .mockResolvedValueOnce({ speeds: [1.5] })
      .mockRejectedValueOnce(new Error('no receiver'))
      .mockResolvedValueOnce({ success: false, error: 'boom' });
    expect(await getTabMedia(1)).toEqual({ videoCount: 1, currentSpeed: 1.5, mixedSpeeds: false });
  });

  it('distinguishes a disconnected tab from a connected tab with no media', async () => {
    mockFrames(0).mockRejectedValueOnce(new Error('no receiver')).mockResolvedValueOnce({ speeds: [] });
    expect(await getTabMedia(1)).toBeNull();
    expect(await getTabMedia(1)).toEqual({ videoCount: 0, currentSpeed: 1, mixedSpeeds: false });
  });

  it('summarizes speeds across frames and forwards the polling flag', async () => {
    const send = mockFrames(0, 3)
      .mockResolvedValueOnce({ speeds: [1.5] })
      .mockResolvedValueOnce({ speeds: [1.5, 2] });
    expect(await getTabMedia(1, true)).toEqual({ videoCount: 3, currentSpeed: 1.5, mixedSpeeds: true });
    for (const frameId of [0, 3]) {
      expect(send).toHaveBeenCalledWith(1, { type: 'GET_STATUS', poll: true }, { frameId });
    }
  });

  it('ignores small rounding differences between speeds', async () => {
    mockFrames(0).mockResolvedValue({ speeds: [2, 2.001] });
    expect(await getTabMedia(1)).toEqual({ videoCount: 2, currentSpeed: 2, mixedSpeeds: false });
  });

  it('sets every frame in one round trip and ignores those without players', async () => {
    const send = mockFrames(0, 1).mockResolvedValue(null).mockResolvedValueOnce({ success: true });
    expect(await setTabSpeed(1, 2)).toBe(true);
    expect(send).toHaveBeenCalledTimes(2);
    for (const frameId of [0, 1]) {
      expect(send).toHaveBeenCalledWith(1, { type: 'SET_SPEED', payload: 2 }, { frameId });
    }
    expect(await setTabSpeed(1, 2)).toBe(false);
  });

  it('reports false when a frame answers the speed change with a failure', async () => {
    mockFrames(0, 1).mockResolvedValueOnce({ success: true }).mockResolvedValueOnce({ success: false, error: 'boom' });
    expect(await setTabSpeed(1, 2)).toBe(false);
  });
});
