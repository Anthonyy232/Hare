import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { DEFAULT_SETTINGS } from '../settings/schema';
import type { HitmapButton } from './controller-contracts';
import { MediaRegistry } from './registry';
import type { SiteHandler } from './site-handlers';

const OBSERVER_FLUSH_MS = 100;

let registry: MediaRegistry;
const invalidated = vi.fn();
const handler: SiteHandler = {
  findContainer: media => media.parentElement,
  shouldIgnoreVideo: media => media.dataset.eligible === 'false',
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  invalidated.mockClear();
  document.body.innerHTML = '<div><video></video><audio></audio></div>';
});
afterEach(async () => {
  registry?.destroy();
  await Promise.resolve();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('media lifecycle', () => {
  it('publishes one map per visibility change and withdraws removed controls before the next poll', async () => {
    const parent = { postMessage: vi.fn() };
    vi.spyOn(window, 'parent', 'get').mockReturnValue(parent as unknown as Window);
    vi.spyOn(Element.prototype, 'checkVisibility').mockReturnValue(true);
    vi.spyOn(HTMLButtonElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 20, 20));
    document.body.innerHTML = '<div><video></video></div>'.repeat(2);
    registry = new MediaRegistry(structuredClone(DEFAULT_SETTINGS), handler, invalidated);
    await vi.advanceTimersByTimeAsync(OBSERVER_FLUSH_MS);
    const timers = vi.getTimerCount();
    const [first, second] = registry.connectedControllers();
    for (const wrapper of document.querySelectorAll('hare-controller')) {
      wrapper.shadowRoot!.querySelector('.hare-controller')!.dispatchEvent(new Event('mouseenter'));
    }
    const publishedIds = () => {
      const buttons: HitmapButton[] = parent.postMessage.mock.lastCall![0].buttons;
      return new Set(buttons.map(button => button.controllerId));
    };
    await Promise.resolve();
    expect(publishedIds()).toEqual(new Set([first.id, second.id]));
    parent.postMessage.mockClear();
    registry.actions.dispatch('display', 0);
    await Promise.resolve();
    expect(parent.postMessage).toHaveBeenCalledOnce();
    expect(publishedIds().size).toBe(0);
    expect(vi.getTimerCount()).toBe(timers);

    registry.actions.dispatch('display', 0);
    await Promise.resolve();
    expect(publishedIds()).toEqual(new Set([first.id, second.id]));
    first.press('display');
    await Promise.resolve();
    expect(publishedIds()).toEqual(new Set([second.id]));
    second.media.remove();
    await vi.advanceTimersByTimeAsync(OBSERVER_FLUSH_MS);
    expect(publishedIds().size).toBe(0);
    expect(vi.getTimerCount()).toBe(timers);
  });

  it('publishes positions only for expanded controls in child frames and leaves no timers behind', async () => {
    const parent = { postMessage: vi.fn() };
    vi.spyOn(window, 'parent', 'get').mockReturnValue(parent as unknown as Window);
    document.body.replaceChildren();
    const timers = vi.getTimerCount();
    registry = new MediaRegistry(structuredClone(DEFAULT_SETTINGS), handler, invalidated);
    expect(vi.getTimerCount()).toBe(timers);
    const video = document.createElement('video');
    document.body.append(video);
    await vi.advanceTimersByTimeAsync(OBSERVER_FLUSH_MS);
    const [controller] = registry.connectedControllers();
    const hitmap = vi
      .spyOn(controller, 'getButtonHitmap')
      .mockReturnValue([{ controllerId: controller.id, action: 'faster', x: 0, y: 0, w: 20, h: 20 }]);
    await vi.advanceTimersByTimeAsync(500);
    expect(hitmap).not.toHaveBeenCalled();
    const controls = document.querySelector('hare-controller')!.shadowRoot!.querySelector('.hare-controller')!;
    controls.dispatchEvent(new Event('mouseenter'));
    await Promise.resolve();
    expect(hitmap).toHaveBeenCalledOnce();
    expect(parent.postMessage).toHaveBeenCalledOnce();
    hitmap.mockReturnValue([]);
    await vi.advanceTimersByTimeAsync(1500);
    expect(hitmap).toHaveBeenCalledTimes(2);
    expect(parent.postMessage).toHaveBeenLastCalledWith({ __hareHitmap: true, buttons: [] }, '*');
    hitmap.mockReturnValue([{ controllerId: controller.id, action: 'slower', x: 0, y: 0, w: 20, h: 20 }]);
    controls.dispatchEvent(new Event('mouseenter'));
    await Promise.resolve();
    expect(parent.postMessage).toHaveBeenCalledTimes(3);
    video.remove();
    await vi.advanceTimersByTimeAsync(OBSERVER_FLUSH_MS);
    expect(parent.postMessage).toHaveBeenLastCalledWith({ __hareHitmap: true, buttons: [] }, '*');
    expect(vi.getTimerCount()).toBe(timers);
  });

  it('reports available controls and seek readiness until the last player leaves', async () => {
    const send = vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValue(undefined);
    const frame = { frameId: 4, parentFrameId: 2 };
    const settings = { ...DEFAULT_SETTINGS, startHidden: true };
    document.body.innerHTML = '<video></video><video></video>';
    registry = new MediaRegistry(settings, handler, invalidated, frame);
    const report = (media: string) => ({
      type: 'RELAY_FRAME',
      targets: [2],
      message: { type: 'FRAME_MEDIA', frameId: 4, media },
    });
    expect(send).toHaveBeenCalledExactlyOnceWith(report('controls'));
    document.querySelector('video')!.remove();
    await vi.advanceTimersByTimeAsync(OBSERVER_FLUSH_MS);
    expect(send).toHaveBeenCalledOnce();

    const video = document.querySelector('video')!;
    const readiness = vi.spyOn(video, 'readyState', 'get');
    readiness.mockReturnValue(HTMLMediaElement.HAVE_METADATA);
    video.dispatchEvent(new Event('loadedmetadata'));
    expect(send).toHaveBeenLastCalledWith(report('seekable'));
    readiness.mockReturnValue(HTMLMediaElement.HAVE_NOTHING);
    video.dispatchEvent(new Event('emptied'));
    expect(send).toHaveBeenLastCalledWith(report('controls'));

    video.remove();
    await vi.advanceTimersByTimeAsync(OBSERVER_FLUSH_MS);
    expect(send).toHaveBeenLastCalledWith(report('none'));
  });

  it('measures the whole batch before any controller changes the layout', async () => {
    document.body.innerHTML = '<section><video></video></section>'.repeat(20);
    const counts: number[] = [];
    const styles = getComputedStyle.bind(window);
    vi.spyOn(globalThis, 'getComputedStyle').mockImplementation(element => {
      if (element.localName === 'section') counts.push(document.querySelectorAll('hare-controller').length);
      return styles(element);
    });
    registry = new MediaRegistry(structuredClone(DEFAULT_SETTINGS), handler, invalidated);
    await registry.rescan(true);
    expect(counts).toEqual(Array(20).fill(0));
    expect(document.querySelectorAll('hare-controller')).toHaveLength(20);
  });

  it('repairs removed controllers for the whole frame on one interval', async () => {
    document.body.innerHTML = '<div><video></video></div>'.repeat(20);
    const intervals = vi.spyOn(globalThis, 'setInterval');
    registry = new MediaRegistry(structuredClone(DEFAULT_SETTINGS), handler, invalidated);
    expect(intervals).toHaveBeenCalledOnce();
    for (const wrapper of document.querySelectorAll('hare-controller')) wrapper.remove();
    await vi.advanceTimersByTimeAsync(2000);
    expect(document.querySelectorAll('div > hare-controller')).toHaveLength(20);
  });

  it('reconsiders ignored players on rescan and releases source listeners on destruction', async () => {
    const video = document.querySelector('video')!;
    video.dataset.eligible = 'false';
    registry = new MediaRegistry(structuredClone(DEFAULT_SETTINGS), handler, invalidated);
    expect(registry.connectedControllers()).toEqual([]);
    video.dataset.eligible = 'true';
    await registry.rescan();
    expect(registry.connectedControllers().map(controller => controller.media)).toEqual([video]);
    await registry.rescan();
    expect(document.querySelectorAll('hare-controller')).toHaveLength(1);
    video.dispatchEvent(new Event('emptied'));
    expect(invalidated).toHaveBeenCalledWith(video);
    registry.destroy();
    invalidated.mockClear();
    video.dispatchEvent(new Event('emptied'));
    video.dispatchEvent(new Event('play'));
    await registry.rescan();
    expect(invalidated).not.toHaveBeenCalled();
    expect(document.querySelector('hare-controller')).toBeNull();
  });

  it('changes audio eligibility without replacing the video controller', () => {
    registry = new MediaRegistry(structuredClone(DEFAULT_SETTINGS), handler, invalidated);
    const videoController = registry.connectedControllers()[0];
    registry.updateSettings({ ...DEFAULT_SETTINGS, enableAudio: true });
    expect(registry.connectedControllers().map(controller => controller.media.localName)).toEqual(['video', 'audio']);
    expect(registry.connectedControllers()[0]).toBe(videoController);
    registry.updateSettings({ ...DEFAULT_SETTINGS, enableAudio: false });
    expect(registry.connectedControllers()).toEqual([videoController]);
    expect(invalidated).toHaveBeenCalledWith(document.querySelector('audio'));
  });

  it('drops a controller removed with its parent and keeps one that is reparented', async () => {
    registry = new MediaRegistry(structuredClone(DEFAULT_SETTINGS), handler, invalidated);
    const [controller] = registry.connectedControllers();
    const parent = document.createElement('section');
    document.body.append(parent);
    parent.append(controller.media);
    const added = document.createElement('video');
    document.body.append(added);
    await vi.advanceTimersByTimeAsync(OBSERVER_FLUSH_MS);
    expect(registry.connectedControllers().map(c => c.media)).toEqual([controller.media, added]);
    expect(registry.connectedControllers()[0]).toBe(controller);
    parent.remove();
    await vi.advanceTimersByTimeAsync(OBSERVER_FLUSH_MS);
    expect(invalidated).toHaveBeenCalledWith(controller.media);
    expect(registry.connectedControllers().map(c => c.media)).toEqual([added]);
  });

  it('controls a player only while it is not playing a MediaStream', () => {
    const video = document.querySelector('video')!;
    const controlled = () => registry.connectedControllers().map(controller => controller.media);
    Object.defineProperty(video, 'srcObject', { value: new MediaStream(), writable: true });
    registry = new MediaRegistry(structuredClone(DEFAULT_SETTINGS), handler, invalidated);
    expect(controlled()).toEqual([]);

    video.srcObject = null;
    video.dispatchEvent(new Event('loadedmetadata'));
    expect(controlled()).toEqual([video]);

    video.srcObject = new MediaStream();
    video.dispatchEvent(new Event('loadstart'));
    expect(invalidated).toHaveBeenCalledExactlyOnceWith(video);
    expect(controlled()).toEqual([]);
    expect(document.querySelector('hare-controller')).toBeNull();

    video.srcObject = null;
    video.dispatchEvent(new Event('loadedmetadata'));
    expect(controlled()).toEqual([video]);
  });

  it('releases ignored players when their detached subtree is cleaned up', async () => {
    const video = document.querySelector('video')!;
    video.dataset.eligible = 'false';
    registry = new MediaRegistry(structuredClone(DEFAULT_SETTINGS), handler, invalidated);
    video.remove();
    await vi.advanceTimersByTimeAsync(6000);
    expect(invalidated).toHaveBeenCalledWith(video);
    video.dataset.eligible = 'true';
    document.body.append(video);
    video.dispatchEvent(new Event('play'));
    expect(registry.connectedControllers()).toEqual([]);
    await registry.rescan();
    expect(registry.connectedControllers().map(controller => controller.media)).toEqual([video]);
  });
});
