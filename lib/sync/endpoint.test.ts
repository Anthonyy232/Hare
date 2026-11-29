import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Browser, browser } from 'wxt/browser';
import type { VideoController } from '../media/controller';
import { SyncEndpoint } from './endpoint';
import { KEEPALIVE_PORT } from './types';

// Happy DOM omits these native HTMLMediaElement constants.
Object.assign(HTMLMediaElement, { HAVE_METADATA: 1, HAVE_FUTURE_DATA: 3 });

function createController(readyState: number, intendedSpeed = 1): VideoController {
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
  } as unknown as VideoController;
}

function createPort() {
  return {
    postMessage: vi.fn(),
    disconnect: vi.fn(),
    onDisconnect: { addListener: vi.fn() },
  };
}

let endpoint: SyncEndpoint;
let ports: ReturnType<typeof createPort>[];

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValue(undefined);
  ports = [];
  vi.spyOn(browser.runtime, 'connect').mockImplementation(() => {
    const port = createPort();
    ports.push(port);
    return port as unknown as Browser.runtime.Port;
  });
  endpoint = new SyncEndpoint();
});

afterEach(() => {
  endpoint.deactivate(false);
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('SyncEndpoint', () => {
  it('reports the chosen speed while the media runs a rate correction', async () => {
    const controller = createController(HTMLMediaElement.HAVE_FUTURE_DATA, 1.5);
    controller.media.playbackRate = 1.52;
    expect(await endpoint.handle({ type: 'SYNC_ACTIVATE' }, () => [controller])).toMatchObject({
      success: true,
      playbackRate: 1.5,
    });
    expect(endpoint.isFor(controller.media)).toBe(true);
  });

  it.each([
    ['detached', (controller: VideoController) => controller.media.remove(), HTMLMediaElement.HAVE_FUTURE_DATA],
    ['not ready', () => {}, HTMLMediaElement.HAVE_METADATA - 1],
  ])('fails to activate with only %s media', async (_, prepare, readyState) => {
    const controller = createController(readyState);
    prepare(controller);
    expect(await endpoint.handle({ type: 'SYNC_ACTIVATE' }, () => [controller])).toEqual({
      success: false,
      error: 'This tab has no media.',
    });
    expect(ports).toHaveLength(0);
  });

  it('fails a sync command that arrives before activation', async () => {
    expect(await endpoint.handle({ type: 'SYNC_SEEK', payload: { position: 5 } }, () => [])).toEqual({
      success: false,
    });
  });

  it("tells a null position apart from a message that isn't sync's", async () => {
    expect(endpoint.handle({ type: 'GET_STATUS' }, () => [])).toBeUndefined();
    expect(await endpoint.handle({ type: 'SYNC_GET_POSITION' }, () => [])).toBeNull();
  });

  it('pings the background and rotates its port while active', async () => {
    const controller = createController(HTMLMediaElement.HAVE_FUTURE_DATA);
    await endpoint.handle({ type: 'SYNC_ACTIVATE' }, () => [controller]);
    expect(browser.runtime.connect).toHaveBeenCalledWith({ name: KEEPALIVE_PORT });
    expect(ports).toHaveLength(1);

    vi.advanceTimersByTime(20_000);
    expect(ports[0].postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'PING' });

    vi.advanceTimersByTime(220_000);
    expect(ports[0].disconnect).toHaveBeenCalled();
    expect(ports).toHaveLength(2);
    vi.advanceTimersByTime(20_000);
    expect(ports[1].postMessage).toHaveBeenCalledWith({ type: 'PING' });

    endpoint.deactivate(false);
    expect(ports[1].disconnect).toHaveBeenCalled();
    vi.advanceTimersByTime(240_000);
    expect(ports).toHaveLength(2);
  });
});
