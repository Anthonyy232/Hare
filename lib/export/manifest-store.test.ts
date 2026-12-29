import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { describeStream } from './stream';

describe('recorded stream manifests', () => {
  let store: typeof import('./manifest-store');
  beforeEach(async () => {
    fakeBrowser.reset();
    vi.resetModules();
    store = await import('./manifest-store');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('removes persistent stream URLs on update without clearing other settings', async () => {
    await browser.storage.local.set({ 'manifests-12': ['https://media.test/live.m3u8?sig=old'], speed: 2 });
    vi.spyOn(browser.webRequest.onCompleted, 'addListener').mockImplementation(() => {});
    vi.spyOn(browser.webNavigation.onCommitted, 'addListener').mockImplementation(() => {});
    vi.spyOn(browser.storage.local, 'getKeys').mockImplementation(async () => ['manifests-12', 'speed']);
    store.registerManifestListeners();
    await fakeBrowser.runtime.onInstalled.trigger({ reason: 'update', previousVersion: '1.12.0' });
    expect(await browser.storage.local.get(null)).toEqual({ speed: 2 });
  });

  it('keeps a failed deletion hidden and retries it before the next worker loads', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    store.recordManifest(1, 'https://media.test/live.m3u8');
    vi.spyOn(browser.storage.session, 'remove').mockRejectedValueOnce(new Error('temporary failure'));
    store.forgetManifests(1);
    expect(await store.findManifest(1, [])).toBeNull();
    store.forgetManifests(1);
    await store.findManifest(1, []);
    vi.resetModules();
    expect(await (await import('./manifest-store')).findManifest(1, [])).toBeNull();
  });

  it('skips repeated storage reads and single-candidate probes across live reloads', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const get = vi.spyOn(browser.storage.session, 'get');
    const url = 'https://media.test/live.m3u8';
    for (let i = 0; i < 100; i++) store.recordManifest(1, `${url}?_HLS_msn=${i}`);
    expect(await store.findManifest(1, [])).toBe(url);
    expect(await store.findManifest(1, [url])).toBe(url);
    expect(get).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled();
    store.forgetManifests(1);
    store.recordManifest(1, url);
    expect(await store.findManifest(1, [])).toBe(url);
  });

  it('does no storage work for alternating tracks and unrelated navigations once loaded', async () => {
    const video = 'https://media.test/video.m3u8';
    const audio = 'https://media.test/audio.m3u8';
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('unavailable')));
    store.recordManifest(1, video);
    store.recordManifest(1, audio);
    expect(await store.findManifest(1, [])).toBe(audio);
    const reads = vi.spyOn(browser.storage.session, 'get');
    const writes = vi.spyOn(browser.storage.session, 'set');
    const removals = vi.spyOn(browser.storage.session, 'remove');
    for (let i = 0; i < 100; i++) {
      store.recordManifest(1, `${i % 2 ? audio : video}?_HLS_msn=${i}`);
      store.forgetManifests(2);
    }
    expect(await store.findManifest(1, [])).toBe(audio);
    expect(reads).not.toHaveBeenCalled();
    expect(writes).not.toHaveBeenCalled();
    expect(removals).not.toHaveBeenCalled();
  });

  it('retries a failed storage write on the next reload', async () => {
    const url = 'https://media.test/live.m3u8';
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const set = vi.spyOn(browser.storage.session, 'set').mockRejectedValueOnce(new Error('temporary failure'));
    store.recordManifest(1, url);
    store.recordManifest(1, url);
    expect(await store.findManifest(1, [])).toBe(url);
    expect(set).toHaveBeenCalledTimes(2);
  });

  it('stops inspecting oversized responses when the server ignores the range', async () => {
    const oversized = `${' '.repeat(100_000)}\n#EXT-X-STREAM-INF:`;
    const latest = 'https://media.test/latest.m3u8';
    vi.stubGlobal('fetch', async (url: string) => new Response(url === latest ? '#EXTINF:4,' : oversized));
    expect(await store.findManifest(1, ['https://media.test/unknown.m3u8', latest])).toBe(latest);
  });

  it('cancels the rest of a playlist after a marker split between chunks', async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream({
      start(controller) {
        const encoder = new TextEncoder();
        controller.enqueue(encoder.encode('#EXTM3U\n#EXT-X-STRE'));
        controller.enqueue(encoder.encode('AM-INF:RESOLUTION=1920x1080'));
      },
      cancel,
    });
    const fetch = vi.fn().mockResolvedValueOnce(new Response(stream)).mockResolvedValueOnce(new Response('#EXTINF:4,'));
    vi.stubGlobal('fetch', fetch);
    const master = 'https://media.test/playlist.m3u8';
    expect(await store.findManifest(1, [master, 'https://media.test/variant.m3u8'])).toBe(master);
    expect(cancel).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each(['#EXT-X-MEDIA:TYPE=AUDIO', '#EXT-X-SESSION-DATA:DATA-ID="test"', '<MPD type="static">'])(
    'identifies a master by %s without fetching the rest of either playlist',
    async tag => {
      const master = 'https://media.test/master.m3u8';
      const fetch = vi.fn(
        async (url: string) =>
          new Response(url === master ? `#EXTM3U\n${tag}` : '#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:22', { status: 206 }),
      );
      vi.stubGlobal('fetch', fetch);
      expect(await store.findManifest(1, [master, 'https://media.test/audio.m3u8'])).toBe(master);
      expect(fetch).toHaveBeenCalledTimes(2);
    },
  );

  it.each([206, 416, 403])('retries ambiguous or rejected byte ranges (%s) without losing a master', async status => {
    const master = 'https://media.test/playlist.m3u8?sig=a~b%20(c)';
    const fetch = vi.fn(async (url: string, options: RequestInit) => {
      if (url !== master) return new Response('#EXTM3U\n#EXT-X-TARGETDURATION:4', { status: 206 });
      return options.headers
        ? new Response('#EXTM3U\n#long header', { status })
        : new Response('#EXTM3U\n#long header\n#EXT-X-STREAM-INF:');
    });
    vi.stubGlobal('fetch', fetch);
    expect(await store.findManifest(1, [master, 'https://media.test/variant.m3u8'])).toBe(master);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(fetch.mock.calls[0][1].headers).toEqual({ Range: 'bytes=0-127' });
    expect(fetch.mock.calls[2][1].headers).toBeUndefined();
  });

  it.each([
    ['page only', 'abav', '', 'a'],
    ['worker only', '', 'abav', 'a'],
    ['both sources', 'abav', 'abav', 'a'],
    ['older recordings', 'abav', 'abv', 'a'],
    ['older page entries', 'abv', 'abav', 'a'],
    ['a new channel after a revisit', '', 'abacv', 'c'],
    ['a variant reload before a page-only revisit', 'avvba', 'avvb', 'a'],
  ])('selects the most recently observed master with %s', async (_, page, worker, expected) => {
    const url = (name: string) => `https://media.test/${name}.m3u8`;
    vi.stubGlobal(
      'fetch',
      async (name: string) => new Response(name === url('v') ? '#EXTINF:4,' : '#EXT-X-STREAM-INF:BANDWIDTH=1'),
    );
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue(
      [...page].map(name => ({ name: url(name) })) as PerformanceEntry[],
    );
    for (const name of worker) store.recordManifest(1, url(name));
    const { manifests } = describeStream(document.createElement('video'));
    expect(await store.findManifest(1, manifests)).toBe(url(expected));
  });

  it('keeps a revisited master when a new variant exceeds capacity', async () => {
    const a = 'https://media.test/a.m3u8';
    const b = 'https://media.test/b.m3u8';
    const variant = (index: number) => `https://media.test/variant-${index}.m3u8`;
    vi.stubGlobal(
      'fetch',
      async (url: string) => new Response(url === a || url === b ? '#EXT-X-STREAM-INF:' : '#EXTINF:4,'),
    );
    const writes = vi.spyOn(browser.storage.session, 'set');
    store.recordManifest(1, a);
    for (let i = 0; i < 18; i++) store.recordManifest(1, variant(i));
    store.recordManifest(1, b);
    store.recordManifest(1, a);
    store.recordManifest(1, variant(18));
    expect(await store.findManifest(1, [])).toBe(a);
    expect(writes).toHaveBeenCalledTimes(21);
    const { 'manifests-1': stored } = await browser.storage.session.get<Record<string, string[]>>('manifests-1');
    expect(stored).toHaveLength(20);
    expect(stored).not.toContain(variant(0));
  });

  it('stops earlier probes once the newest master is known', async () => {
    const master = 'https://media.test/master.m3u8';
    const slow = 'https://media.test/old.m3u8';
    const cancelled = vi.fn();
    vi.stubGlobal('fetch', (url: string, { signal }: { signal: AbortSignal }) => {
      if (url !== slow) return Promise.resolve(new Response(url === master ? '#EXT-X-STREAM-INF:' : '#EXTINF:4,'));
      return new Promise((_resolve, reject) =>
        signal.addEventListener('abort', () => {
          cancelled(signal.reason.name);
          reject(new Error('cancelled'));
        }),
      );
    });
    expect(await store.findManifest(1, [slow, master, 'https://media.test/variant.m3u8'])).toBe(master);
    expect(cancelled).toHaveBeenCalledExactlyOnceWith('AbortError');
  });

  it('waits for pending recordings and prefers a master playlist over later variants', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async (url: string) =>
          new Response(url.includes('master') ? '#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=1920x1080' : '#EXTM3U'),
      ),
    );
    store.recordManifest(1, 'https://media.test/master.m3u8');
    store.recordManifest(1, 'https://media.test/variant.m3u8');
    expect(await store.findManifest(1, [])).toBe('https://media.test/master.m3u8');
  });

  it('keeps the recorded master playlist through low-latency reloads', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => new Response(url.includes('master') ? '#EXT-X-STREAM-INF:' : '#EXTM3U')),
    );
    store.recordManifest(1, 'https://media.test/master.m3u8');
    for (let i = 0; i < 25; i++) store.recordManifest(1, `https://media.test/live.m3u8?_HLS_msn=${i}&_HLS_part=0`);
    expect(await store.findManifest(1, [])).toBe('https://media.test/master.m3u8');
  });

  it('restores recordings after a worker restart without writing to disk', async () => {
    store.recordManifest(1, 'https://media.test/one.mpd');
    await store.findManifest(1, []);
    expect(await browser.storage.local.get(null)).toEqual({});
    vi.resetModules();
    const reloaded = await import('./manifest-store');
    expect(await reloaded.findManifest(1, [])).toBe('https://media.test/one.mpd');
  });

  it('keeps each distinct request once, in request order, and falls back to the latest when fetch fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('unavailable')));
    for (let i = 0; i < 22; i++) store.recordManifest(1, `https://media.test/${i}.mpd`);
    store.recordManifest(1, 'https://media.test/5.mpd');
    expect(await store.findManifest(1, [])).toBe('https://media.test/21.mpd');
    const { 'manifests-1': stored } = await browser.storage.session.get<Record<string, string[]>>('manifests-1');
    expect(stored).toHaveLength(20);
    expect(stored[0]).toBe('https://media.test/2.mpd');
  });

  it('ignores requests the browser filter lets through but that are not manifests', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('unavailable')));
    store.recordManifest(1, 'https://media.test/live.m3u8/segment.ts');
    store.recordManifest(1, 'https://media.test/index.mpdx');
    expect(await store.findManifest(1, [])).toBeNull();
  });

  it('ignores requests made outside tabs', async () => {
    store.recordManifest(-1, 'https://media.test/background.mpd');
    expect(await store.findManifest(-1, [])).toBeNull();
  });

  it('orders tab cleanup after recording and preserves other tabs and sync state', async () => {
    const syncSession = { bAheadOfASeconds: 2 };
    await browser.storage.session.set({ syncSession });
    store.recordManifest(1, 'https://media.test/one.mpd');
    store.recordManifest(2, 'https://media.test/two.mpd');
    store.forgetManifests(1);
    expect(await store.findManifest(1, [])).toBeNull();
    expect(await browser.storage.session.get(null)).toEqual({
      syncSession,
      'manifests-2': ['https://media.test/two.mpd'],
    });
  });
});
