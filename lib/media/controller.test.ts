import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../settings/schema';
import { VideoController } from './controller';
import { safeMedia } from './safe-media';
import { getSiteHandler } from './site-handlers';

const mount = (media: HTMLMediaElement) =>
  new VideoController(media, structuredClone(DEFAULT_SETTINGS), getSiteHandler('example.com'));
const osdText = () => document.querySelector('hare-controller')!.shadowRoot!.querySelector('.hare-osd')!.textContent;

describe('controller', () => {
  let video: HTMLVideoElement;
  let controller: VideoController;
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '<div><video></video></div>';
    video = document.querySelector('video')!;
    controller = mount(video);
  });
  afterEach(() => {
    controller.destroy();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
  it('does not throw or notify sync when a player rejects a rate', () => {
    const listener = vi.fn();
    controller.setIntendedSpeedListener(listener);
    vi.spyOn(safeMedia, 'setPlaybackRate').mockImplementation(() => {
      throw new Error('Unsupported speed');
    });
    expect(() => controller.setSpeed(0.07)).not.toThrow();
    expect(controller.intendedSpeed).toBe(1);
    expect(listener).not.toHaveBeenCalled();
    expect(osdText()).toBe('Speed control blocked');
  });
  it('stops controlling the media once destroyed', async () => {
    const callback = vi.fn();
    controller.setIntendedSpeedListener(callback);
    controller.setSpeed(2);
    controller.destroy();
    await vi.advanceTimersByTimeAsync(6000);
    expect(document.querySelector('hare-controller')).toBeNull();
    controller.setSpeed(3);
    video.playbackRate = 1;
    video.dispatchEvent(new Event('ratechange'));
    expect(video.playbackRate).toBe(1);
    expect(callback).toHaveBeenCalledTimes(1);
  });
  it('does not mount inside a video matching a player selector', () => {
    controller.destroy();
    video.className = 'vjs-tech';
    controller = mount(video);
    expect(video.querySelector('hare-controller')).toBeNull();
    expect(video.parentElement!.querySelector('hare-controller')).not.toBeNull();
  });
  it('restores the previous parent when the video moves directly into a shadow root', async () => {
    controller.destroy();
    const parent = video.parentElement!;
    parent.style.position = 'static';
    controller = mount(video);
    const host = document.createElement('div');
    document.body.append(host);
    const root = host.attachShadow({ mode: 'open' });
    root.append(video);
    await vi.advanceTimersByTimeAsync(2000);
    expect(root.querySelector('hare-controller')).not.toBeNull();
    expect(parent.style.position).toBe('static');
  });

  it('stays put inside a shadow root that holds the media directly', async () => {
    controller.destroy();
    const host = document.createElement('div');
    document.body.append(host);
    const root = host.attachShadow({ mode: 'open' });
    root.append(video);
    // happy-dom records no mutation when a node is re-inserted in place, so watch the insertion itself.
    const insert = vi.spyOn(video, 'before');
    controller = mount(video);
    await vi.advanceTimersByTimeAsync(6000);
    expect(insert).toHaveBeenCalledTimes(1);
    expect(video.previousSibling).toBe(root.querySelector('hare-controller'));
  });
  it('stays in the media parent when the site container is not in the page', async () => {
    controller.destroy();
    const detached = document.createElement('div');
    controller = new VideoController(video, structuredClone(DEFAULT_SETTINGS), {
      findContainer: () => detached,
      shouldIgnoreVideo: () => false,
    });
    const parent = video.parentElement!;
    const wrapper = parent.querySelector(':scope > hare-controller')!;
    // happy-dom has no layout.
    Object.defineProperty(wrapper, 'offsetParent', { get: () => wrapper.parentElement });
    const reinsert = vi.spyOn(ResizeObserver.prototype, 'observe');
    await vi.advanceTimersByTimeAsync(6000);
    expect(reinsert).not.toHaveBeenCalled();
    expect(wrapper.parentElement).toBe(parent);
  });
  it('puts the controller back after the page removes it', async () => {
    document.querySelector('hare-controller')!.remove();
    await vi.advanceTimersByTimeAsync(2000);
    expect(video.parentElement!.querySelector(':scope > hare-controller')).not.toBeNull();
  });
  it('reports the speed a player caps the rate to', () => {
    const setPlaybackRate = safeMedia.setPlaybackRate.bind(safeMedia);
    vi.spyOn(safeMedia, 'setPlaybackRate').mockImplementation((media, rate) =>
      setPlaybackRate(media, Math.min(rate, 2)),
    );
    controller.setSpeed(3);
    vi.advanceTimersToNextFrame();
    expect(osdText()).toBe('Speed limited to 2.00×');
  });
  it('puts back the chosen speed when the page resets it', () => {
    controller.setSpeed(2);
    video.playbackRate = 1;
    video.dispatchEvent(new Event('ratechange'));
    expect(video.playbackRate).toBe(2);
  });
  it('keeps the blocked warning when a shortcut speed is refused', () => {
    vi.spyOn(safeMedia, 'setPlaybackRate').mockImplementation(() => {
      throw new Error('refused');
    });
    controller.perform('faster', 0.1);
    expect(osdText()).toBe('Speed control blocked');
  });
  it('honors distinct forward/backward button steps', () => {
    controller.updateSettings({
      ...DEFAULT_SETTINGS,
      keyBindings: DEFAULT_SETTINGS.keyBindings.map(binding => ({
        ...binding,
        value: binding.action === 'slower' ? 0.25 : binding.value,
      })),
    });
    document
      .querySelector('hare-controller')!
      .shadowRoot!.querySelector<HTMLButtonElement>('[data-action="slower"]')!
      .click();
    expect(controller.speed).toBe(0.75);
  });
  it('restores shared parent styles only after the last controller is removed', () => {
    controller.destroy();
    const parent = video.parentElement!;
    parent.style.position = 'static';
    controller = mount(video);
    const secondVideo = document.createElement('video');
    parent.append(secondVideo);
    const second = mount(secondVideo);
    controller.destroy();
    expect(parent.style.position).toBe('relative');
    second.destroy();
    expect(parent.style.position).toBe('static');
  });
});
