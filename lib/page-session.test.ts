import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { ContentScriptContext } from '#imports';
import { MediaRegistry } from './media/registry';
import { safeMedia } from './media/safe-media';
import { startPageSession } from './page-session';
import { DEFAULT_SETTINGS, type Settings } from './settings/schema';
import { saveSettings } from './settings/settings';

let ctx: ContentScriptContext;
let pageContext: PromiseWithResolvers<unknown>;

const flush = () => vi.advanceTimersByTimeAsync(0);
const controllers = () => document.querySelectorAll('hare-controller').length;
const status = (poll = false) =>
  new Promise(resolve => void fakeBrowser.runtime.onMessage.trigger({ type: 'GET_STATUS', poll }, {}, resolve));
const save = (changes: Partial<Settings>) => saveSettings({ ...DEFAULT_SETTINGS, ...changes });
const embed = () => vi.spyOn(window, 'top', 'get').mockReturnValue({} as Window);
const transition = (type: 'pagehide' | 'pageshow', persisted: boolean) =>
  window.dispatchEvent(Object.assign(new Event(type), { persisted }));

async function boot(hostname: string | undefined) {
  void startPageSession(ctx);
  pageContext.resolve({ hostname });
  await flush();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  fakeBrowser.reset();
  pageContext = Promise.withResolvers();
  vi.spyOn(browser.runtime, 'sendMessage').mockImplementation(() => pageContext.promise);
  document.body.innerHTML = '<video></video>';
  ctx = new ContentScriptContext('content');
});
afterEach(() => {
  ctx.notifyInvalidated();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('boot', () => {
  it('uses the page hostname without a round trip in a top-level tab', async () => {
    await startPageSession(ctx);
    expect(browser.runtime.sendMessage).not.toHaveBeenCalled();
    expect(controllers()).toBe(1);
  });

  it('includes new media in a poll before the idle callback runs', async () => {
    await boot('localhost');
    document.body.append(document.createElement('video'));
    await Promise.resolve();
    expect(await status(true)).toEqual({ speeds: [1, 1] });
  });

  it('exports media added before the idle scan runs', async () => {
    document.body.replaceChildren();
    await boot('localhost');
    const video = document.createElement('video');
    Object.defineProperty(video, 'currentSrc', { value: 'https://media.test/new.mp4' });
    document.body.append(video);
    await Promise.resolve();
    const stream = await new Promise(
      resolve => void fakeBrowser.runtime.onMessage.trigger({ type: 'GET_STREAM' }, {}, resolve),
    );
    expect(stream).toMatchObject({ src: 'https://media.test/new.mp4', paused: true });
  });

  it('polls live controllers between full scans and eventually discovers silent shadow attachments', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    await boot('localhost');
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    expect(await status()).toEqual({ speeds: [1] });
    host.attachShadow({ mode: 'open' }).append(document.createElement('video'));
    const lookup = vi.spyOn(browser.dom, 'openOrClosedShadowRoot');
    document.querySelector('video')!.playbackRate = 2;
    expect(await status(true)).toEqual({ speeds: [2] });
    expect(lookup).not.toHaveBeenCalled();
    clock.mockReturnValue(15_000);
    expect(await status(true)).toEqual({ speeds: [2, 1] });
  });

  it('does not pair a player when deactivation overtakes a slow scan', async () => {
    await boot('localhost');
    Object.defineProperty(document.querySelector('video')!, 'readyState', { value: HTMLMediaElement.HAVE_FUTURE_DATA });
    const scan = Promise.withResolvers<void>();
    vi.spyOn(MediaRegistry.prototype, 'rescan').mockReturnValueOnce(scan.promise);
    const send = (type: string) =>
      new Promise(resolve => void fakeBrowser.runtime.onMessage.trigger({ type }, {}, resolve));
    const activation = send('SYNC_ACTIVATE');
    await send('SYNC_DEACTIVATE');
    scan.resolve();
    expect(await activation).toMatchObject({ success: false });
    expect(await send('SYNC_GET_POSITION')).toBeNull();
    expect(await send('SYNC_ACTIVATE')).toMatchObject({ success: true });
  });

  it('reports a rejected speed and still updates the other players', async () => {
    document.body.append(document.createElement('video'));
    await boot('localhost');
    vi.spyOn(safeMedia, 'setPlaybackRate').mockImplementationOnce(() => {
      throw new Error('Unsupported speed');
    });
    const reply = await new Promise(
      resolve => void fakeBrowser.runtime.onMessage.trigger({ type: 'SET_SPEED', payload: 2 }, {}, resolve),
    );
    expect(reply).toEqual({ success: false });
    expect(await status()).toEqual({ speeds: [1, 2] });
  });

  it('keeps speed controls available when a seek arrives after the source is cleared', async () => {
    await boot('localhost');
    const seek = { type: 'FRAME_SHORTCUT', action: 'advance', value: 10 };
    const reply = await new Promise(resolve => void fakeBrowser.runtime.onMessage.trigger(seek, {}, resolve));
    expect(reply).toEqual({ success: false, media: 'controls' });
  });

  it('sets the speed of players added just before a command and skips empty frames', async () => {
    document.body.replaceChildren();
    await boot('localhost');
    const change = () =>
      new Promise(
        resolve => void fakeBrowser.runtime.onMessage.trigger({ type: 'SET_SPEED', payload: 2 }, {}, resolve),
      );
    expect(await change()).toBeNull();
    const video = document.createElement('video');
    document.body.append(video);
    await Promise.resolve();
    expect(await change()).toEqual({ success: true });
    expect(video.playbackRate).toBe(2);
  });

  it('applies a settings change made while waiting for the page context', async () => {
    embed();
    void startPageSession(ctx);
    await flush();
    await save({ enabled: false });
    pageContext.resolve({ hostname: 'localhost' });
    await flush();
    expect(controllers()).toBe(0);
    await save({ enabled: true });
    expect(controllers()).toBe(1);
  });

  it('stops in an embedded frame whose top page is excluded', async () => {
    embed();
    await save({ blacklist: 'example.com' });
    await boot('example.com');
    expect(controllers()).toBe(0);
    expect(await status()).toEqual({ speeds: [] });
    await save({ blacklist: '' });
    expect(await status()).toEqual({ speeds: [1] });
  });

  it("falls back to the frame's own hostname without a page hostname", async () => {
    embed();
    await save({ blacklist: 'example.com' });
    await boot('');
    expect(controllers()).toBe(1);
  });

  it('answers nothing until the page context request times out, then starts', async () => {
    embed();
    void startPageSession(ctx);
    await vi.advanceTimersByTimeAsync(2499);
    expect(controllers()).toBe(0);
    expect(fakeBrowser.runtime.onMessage.hasListeners()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(controllers()).toBe(1);
    expect(await status()).toEqual({ speeds: [1] });
  });

  it('never starts when the context is invalidated during boot', async () => {
    void startPageSession(ctx);
    await flush();
    ctx.notifyInvalidated();
    pageContext.resolve({ hostname: 'localhost' });
    await flush();
    expect(controllers()).toBe(0);
    expect(fakeBrowser.runtime.onMessage.hasListeners()).toBe(false);
  });
});

describe('back/forward cache', () => {
  it('stops while cached and resumes with the stored settings', async () => {
    await boot('localhost');
    expect(controllers()).toBe(1);
    transition('pagehide', true);
    expect(controllers()).toBe(0);
    transition('pageshow', true);
    await flush();
    expect(controllers()).toBe(1);
  });

  it('keeps a settings change that lands during the resume read', async () => {
    await boot('localhost');
    transition('pagehide', true);
    const stale = await browser.storage.sync.get(null);
    const read = Promise.withResolvers<Record<string, unknown>>();
    vi.spyOn(browser.storage.sync, 'get').mockImplementationOnce(() => read.promise as never);
    transition('pageshow', true);
    await save({ enabled: false });
    read.resolve(stale);
    await flush();
    expect(controllers()).toBe(0);
  });

  it('cleans up for good when the page unloads', async () => {
    await boot('localhost');
    transition('pagehide', false);
    expect(controllers()).toBe(0);
    transition('pageshow', true);
    await save({ enabled: true, startHidden: true });
    await flush();
    expect(controllers()).toBe(0);
    expect(fakeBrowser.runtime.onMessage.hasListeners()).toBe(false);
  });
});
