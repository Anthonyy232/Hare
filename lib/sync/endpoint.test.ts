import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import type { SyncedController } from './agent';
import { SyncEndpoint } from './endpoint';

function createController(readyState: number, intendedSpeed = 1): SyncedController {
  const media = document.createElement('video');
  document.body.append(media);
  Object.defineProperty(media, 'readyState', { value: readyState });
  return {
    media,
    intendedSpeed,
    setSpeed: () => {},
    applyTransientRate: (rate: number) => {
      media.playbackRate = rate;
    },
    setIntendedSpeedListener: () => {},
  };
}

let endpoint: SyncEndpoint;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValue(undefined);
  endpoint = new SyncEndpoint();
});

afterEach(() => {
  endpoint.deactivate(false);
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('SyncEndpoint', () => {
  it('reports the chosen speed while the media runs a rate correction', async () => {
    const controller = createController(HTMLMediaElement.HAVE_FUTURE_DATA, 1.5);
    controller.media.playbackRate = 1.52;
    expect(await endpoint.activate(async () => [controller])).toMatchObject({
      success: true,
      playbackRate: 1.5,
    });
  });

  it('stops sync only when the paired source changes', async () => {
    const controller = createController(HTMLMediaElement.HAVE_FUTURE_DATA);
    await endpoint.activate(async () => [controller]);
    endpoint.invalidateSource(document.createElement('video'));
    expect(await endpoint.handle({ type: 'SYNC_GET_POSITION' })).not.toBeNull();
    endpoint.invalidateSource(controller.media);
    expect(await endpoint.handle({ type: 'SYNC_GET_POSITION' })).toBeNull();
    expect(browser.runtime.sendMessage).toHaveBeenCalledExactlyOnceWith({ type: 'STOP_SYNC' });
  });

  it.each([
    ['detached', (controller: SyncedController) => controller.media.remove(), HTMLMediaElement.HAVE_FUTURE_DATA],
    ['not ready', () => {}, HTMLMediaElement.HAVE_METADATA - 1],
  ])('fails to activate with only %s media', async (_, prepare, readyState) => {
    const controller = createController(readyState);
    prepare(controller);
    expect(await endpoint.activate(async () => [controller])).toEqual({
      success: false,
      error: 'This tab has no media.',
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('fails a sync command that arrives before activation', async () => {
    expect(await endpoint.handle({ type: 'SYNC_SEEK', payload: { position: 5 } })).toEqual({
      success: false,
    });
  });

  it("tells a null position apart from a message that isn't sync's", async () => {
    expect(endpoint.handle({ type: 'GET_STATUS' })).toBeUndefined();
    expect(await endpoint.handle({ type: 'SYNC_GET_POSITION' })).toBeNull();
  });

  it('needs no keepalive messages on Chromium', async () => {
    vi.stubEnv('BROWSER', 'chrome');
    const controller = createController(HTMLMediaElement.HAVE_FUTURE_DATA);
    await endpoint.activate(async () => [controller]);
    vi.advanceTimersByTime(300_000);
    expect(browser.runtime.sendMessage).not.toHaveBeenCalled();
  });

  it('keeps the Firefox event page awake only while paired', async () => {
    vi.stubEnv('BROWSER', 'firefox');
    const controller = createController(HTMLMediaElement.HAVE_FUTURE_DATA);
    await endpoint.activate(async () => [controller]);
    await endpoint.activate(async () => [controller]);
    vi.advanceTimersByTime(20_000);
    expect(browser.runtime.sendMessage).toHaveBeenCalledExactlyOnceWith({ type: 'GET_SYNC_STATUS' });
    vi.advanceTimersByTime(20_000);
    expect(browser.runtime.sendMessage).toHaveBeenCalledTimes(2);

    endpoint.deactivate(false);
    vi.advanceTimersByTime(60_000);
    expect(browser.runtime.sendMessage).toHaveBeenCalledTimes(2);
  });
});
