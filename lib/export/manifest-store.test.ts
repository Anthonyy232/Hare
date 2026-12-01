import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { findManifest, forgetAllManifests, forgetManifests, recordManifest } from './manifest-store';

describe('recorded stream manifests', () => {
  beforeEach(() => fakeBrowser.reset());
  afterEach(() => vi.unstubAllGlobals());

  it('waits for pending recordings and prefers a master playlist over later variants', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async (url: string) =>
          new Response(url.includes('master') ? '#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=1920x1080' : '#EXTM3U'),
      ),
    );
    recordManifest(1, 'https://media.test/master.m3u8');
    recordManifest(1, 'https://media.test/variant.m3u8');
    expect(await findManifest(1, [])).toBe('https://media.test/master.m3u8');
  });

  it.each(['recorded', 'page'])('keeps the master playlist through low-latency reloads (%s)', async source => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => new Response(url.includes('master') ? '#EXT-X-STREAM-INF:' : '#EXTM3U')),
    );
    const urls = [
      'https://media.test/master.m3u8',
      ...Array.from({ length: 25 }, (_, i) => `https://media.test/live.m3u8?_HLS_msn=${i}&_HLS_part=0`),
    ];
    if (source === 'recorded') for (const url of urls) recordManifest(1, url);
    expect(await findManifest(1, source === 'page' ? urls : [])).toBe('https://media.test/master.m3u8');
  });

  it('keeps recordings when the extension reloads', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('unavailable')));
    recordManifest(1, 'https://media.test/one.mpd');
    await findManifest(1, []);
    vi.resetModules();
    const reloaded = await import('./manifest-store');
    expect(await reloaded.findManifest(1, [])).toBe('https://media.test/one.mpd');
  });

  it('keeps each distinct request once, in request order, and falls back to the latest when fetch fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('unavailable')));
    for (let i = 0; i < 22; i++) recordManifest(1, `https://media.test/${i}.mpd`);
    recordManifest(1, 'https://media.test/5.mpd');
    expect(await findManifest(1, [])).toBe('https://media.test/21.mpd');
    const { 'manifests-1': stored } = await browser.storage.local.get<Record<string, string[]>>('manifests-1');
    expect(stored).toHaveLength(20);
    expect(stored[0]).toBe('https://media.test/2.mpd');
  });

  it('ignores requests the browser filter lets through but that are not manifests', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('unavailable')));
    recordManifest(1, 'https://media.test/live.m3u8/segment.ts');
    recordManifest(1, 'https://media.test/index.mpdx');
    expect(await findManifest(1, [])).toBeNull();
  });

  it('ignores requests made outside tabs', async () => {
    recordManifest(-1, 'https://media.test/background.mpd');
    expect(await findManifest(-1, [])).toBeNull();
  });

  it('orders tab cleanup after recording and clears only manifests on browser restart', async () => {
    await browser.storage.local.set({ unrelated: 'keep' });
    recordManifest(1, 'https://media.test/one.mpd');
    forgetManifests(1);
    expect(await findManifest(1, [])).toBeNull();
    recordManifest(2, 'https://media.test/two.mpd');
    forgetAllManifests();
    expect(await findManifest(2, [])).toBeNull();
    expect(await browser.storage.local.get(null)).toEqual({ unrelated: 'keep' });
  });
});
