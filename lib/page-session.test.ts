import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { ContentScriptContext } from '#imports';
import { safeMedia } from './media/safe-media';
import { startPageSession } from './page-session';
import { DEFAULT_SETTINGS, type Settings } from './settings/schema';
import { saveSettings } from './settings/settings';

let ctx: ContentScriptContext;
let pageContext: PromiseWithResolvers<unknown>;

const flush = () => vi.advanceTimersByTimeAsync(0);
const controllers = () => document.querySelectorAll('hare-controller').length;
const status = () =>
  new Promise(resolve => void fakeBrowser.runtime.onMessage.trigger({ type: 'GET_STATUS' }, {}, resolve));
const save = (changes: Partial<Settings>) => saveSettings({ ...DEFAULT_SETTINGS, ...changes });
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
  vi.spyOn(browser.dom, 'openOrClosedShadowRoot').mockImplementation(element => element.shadowRoot);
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

  it('applies a settings change made while waiting for the page context', async () => {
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
    await save({ blacklist: 'example.com' });
    await boot('example.com');
    expect(controllers()).toBe(0);
    expect(await status()).toEqual({ speeds: [] });
    await save({ blacklist: '' });
    expect(await status()).toEqual({ speeds: [1] });
  });

  it("falls back to the frame's own hostname without a page hostname", async () => {
    await save({ blacklist: 'example.com' });
    await boot('');
    expect(controllers()).toBe(1);
  });

  it('answers nothing until the page context request times out, then starts', async () => {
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
