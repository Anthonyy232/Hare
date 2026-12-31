import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../settings/schema';
import { SyncAgent } from '../sync/agent';
import { VideoController } from './controller';
import { safeMedia } from './safe-media';
import { getSiteHandler } from './site-handlers';

function mount(media: HTMLMediaElement) {
  const controller = new VideoController(media, structuredClone(DEFAULT_SETTINGS), getSiteHandler('example.com'));
  VideoController.mountAll([controller]);
  return controller;
}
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
    expect(controller.setSpeed(0.07)).toBe(false);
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
  it('mounts on the player around a nested Video.js tech element', () => {
    controller.destroy();
    document.body.innerHTML = '<div class="video-js"><div><video class="vjs-tech"></video></div></div>';
    video = document.querySelector('video')!;
    controller = mount(video);
    expect(document.querySelector('hare-controller')?.parentElement).toBe(document.querySelector('.video-js'));
  });
  it('restores the previous parent when the video moves directly into a shadow root', () => {
    controller.destroy();
    const parent = video.parentElement!;
    parent.style.position = 'static';
    controller = mount(video);
    const host = document.createElement('div');
    document.body.append(host);
    const root = host.attachShadow({ mode: 'open' });
    root.append(video);
    controller.verifyAndRepairPosition();
    expect(root.querySelector('hare-controller')).not.toBeNull();
    expect(parent.style.position).toBe('static');
  });

  it('stays put inside a shadow root that holds the media directly', () => {
    controller.destroy();
    const host = document.createElement('div');
    document.body.append(host);
    const root = host.attachShadow({ mode: 'open' });
    root.append(video);
    // happy-dom records no mutation when a node is re-inserted in place, so watch the insertion itself.
    const insert = vi.spyOn(video, 'before');
    controller = mount(video);
    controller.verifyAndRepairPosition();
    expect(insert).toHaveBeenCalledTimes(1);
    expect(video.previousSibling).toBe(root.querySelector('hare-controller'));
  });
  it('creates controls only on first interaction, including keyboard focus', () => {
    const root = document.querySelector('hare-controller')!.shadowRoot!;
    expect(root.querySelector('button')).toBeNull();
    root.querySelector<HTMLElement>('.hare-speed')!.focus();
    const controls = root.querySelector('.hare-controls');
    expect(controls?.querySelectorAll('button')).toHaveLength(5);
    root.querySelector('.hare-controller')!.dispatchEvent(new Event('mouseenter'));
    expect(root.querySelectorAll('.hare-controls')).toHaveLength(1);
    expect(root.querySelector('.hare-controls')).toBe(controls);
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    root.querySelector('[data-action="faster"] path')!.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(controller.speed).toBe(1.1);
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
  it('relays an adopted player rate once and restores it after drift correction', () => {
    const relay = vi.fn();
    const agent = new SyncAgent(controller, relay);
    video.playbackRate = 1.5;
    video.dispatchEvent(new Event('ratechange'));
    expect(relay).toHaveBeenCalledWith(expect.objectContaining({ action: 'ratechange', rate: 1.5 }));
    agent.correctRate(0.05, 500);
    video.dispatchEvent(new Event('ratechange'));
    vi.advanceTimersByTime(500);
    expect(video.playbackRate).toBe(1.5);
    video.dispatchEvent(new Event('ratechange'));
    agent.matchRate(2);
    video.playbackRate = 1;
    video.dispatchEvent(new Event('ratechange'));
    expect(relay).toHaveBeenCalledOnce();
    agent.destroy();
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
    document.querySelector('hare-controller')!.shadowRoot!.querySelector<HTMLElement>('.hare-speed')!.focus();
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
