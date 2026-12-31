import { afterEach, describe, expect, it, vi } from 'vitest';
import { describeStream } from './stream';

function media(props: Partial<Record<keyof HTMLMediaElement, unknown>> = {}): HTMLMediaElement {
  const element = document.createElement('video');
  for (const [name, value] of Object.entries({ mediaKeys: null, ...props }))
    Object.defineProperty(element, name, { value });
  return element;
}

describe('describeStream', () => {
  afterEach(() => vi.restoreAllMocks());

  it('starts live streams from the beginning', () => {
    const live = media({ duration: Infinity });
    live.currentTime = 40;
    expect(describeStream(live).time).toBe(0);
  });

  it('reads the position past a site override of currentTime', () => {
    const video = media({ duration: 60 });
    video.currentTime = 12;
    Object.defineProperty(video, 'currentTime', { value: 40 });
    expect(describeStream(video).time).toBe(12);
  });

  it('does not mark streams as encrypted when the browser omits mediaKeys', () => {
    expect(describeStream(media({ mediaKeys: undefined })).encrypted).toBe(false);
    expect(describeStream(media({ mediaKeys: {} })).encrypted).toBe(true);
  });

  it('hands over only http and file sources', () => {
    expect(describeStream(media({ currentSrc: 'blob:https://site.test/1' })).src).toBeNull();
    expect(describeStream(media({ currentSrc: 'file:///v.mp4' })).src).toBe('file:///v.mp4');
  });

  it('skips resource history for direct and encrypted streams', () => {
    const history = vi.spyOn(performance, 'getEntriesByType');
    describeStream(media({ currentSrc: 'https://media.test/video.mp4' }));
    describeStream(media({ mediaKeys: {} }));
    expect(history).not.toHaveBeenCalled();
  });

  it('lists only manifests and collapses low-latency reloads before export', () => {
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue(
      [
        'https://media.test/master.m3u8',
        ...Array.from({ length: 25 }, (_, i) => `https://media.test/a.m3u8?token=1&_HLS_msn=${i}&_HLS_part=5`),
        'https://media.test/b.mpd#t=5',
        'https://media.test/proxy?url=e.m3u8',
        'https://media.test/c.m3u8/seg.ts',
        'https://media.test/d.mpdx',
        'https://media.test/seg.ts',
      ].map(name => ({ name })) as never,
    );
    expect(describeStream(media()).manifests).toEqual([
      'https://media.test/master.m3u8',
      'https://media.test/a.m3u8?token=1',
      'https://media.test/b.mpd#t=5',
      'https://media.test/proxy?url=e.m3u8',
    ]);
  });
});
