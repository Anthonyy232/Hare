import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { exportToPlayer } from './player-export';

const media = {
  src: 'https://media.test/video.mp4',
  page: 'https://site.test/watch',
  encrypted: false,
  paused: true,
  time: 12,
  manifests: [],
};

describe('export to desktop player', () => {
  beforeEach(() => {
    vi.spyOn(browser.webNavigation, 'getAllFrames').mockResolvedValue([{ frameId: 0 }] as never);
    vi.spyOn(browser.tabs, 'sendMessage').mockImplementation(vi.fn().mockResolvedValue(media));
    vi.spyOn(browser.tabs, 'get').mockResolvedValue({ title: 'My\nMovie' } as never);
    vi.spyOn(browser.downloads, 'download').mockImplementation(vi.fn().mockResolvedValue(7));
    vi.spyOn(browser.downloads, 'search').mockResolvedValue([{ id: 7, state: 'complete' }] as never);
    vi.spyOn(browser.downloads, 'open').mockResolvedValue(undefined);
    vi.spyOn(browser.downloads.onChanged, 'addListener').mockImplementation(() => {});
    vi.spyOn(browser.downloads.onChanged, 'removeListener').mockImplementation(() => {});
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:playlist');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('writes a playable playlist and opens a download that already completed', async () => {
    expect(await exportToPlayer(1)).toBe('opened');
    const blob = vi.mocked(URL.createObjectURL).mock.calls[0][0] as Blob;
    expect(await blob.text()).toBe(
      '#EXTM3U\n#EXTINF:-1,My Movie\n#EXTVLCOPT:http-referrer=https://site.test/\n#EXTVLCOPT:start-time=12\nhttps://media.test/video.mp4\n',
    );
    expect(browser.downloads.open).toHaveBeenCalledWith(7);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:playlist');
  });

  it('prefers a playing frame over a paused preview and keeps frame order when both are paused', async () => {
    vi.mocked(browser.webNavigation.getAllFrames).mockResolvedValue([{ frameId: 0 }, { frameId: 3 }] as never);
    const child = { ...media, src: 'https://cdn.test/movie.mp4', page: 'https://child.test/embed', time: 42 };
    const send = vi.mocked(browser.tabs.sendMessage);
    send.mockResolvedValueOnce(media as never).mockResolvedValueOnce({ ...child, paused: false } as never);
    await exportToPlayer(1);
    const playing = vi.mocked(URL.createObjectURL).mock.calls[0][0] as Blob;
    expect(await playing.text()).toContain(
      '#EXTVLCOPT:http-referrer=https://child.test/\n#EXTVLCOPT:start-time=42\nhttps://cdn.test/movie.mp4\n',
    );
    send.mockResolvedValueOnce(media as never).mockResolvedValueOnce(child as never);
    await exportToPlayer(1);
    const paused = vi.mocked(URL.createObjectURL).mock.calls[1][0] as Blob;
    expect((await paused.text()).trimEnd().split('\n').at(-1)).toBe(media.src);
  });

  it('leaves out the referrer for pages without an origin', async () => {
    vi.mocked(browser.tabs.sendMessage).mockResolvedValue({ ...media, page: 'file:///C:/videos/index.html' } as never);
    await exportToPlayer(1);
    const blob = vi.mocked(URL.createObjectURL).mock.calls[0][0] as Blob;
    expect(await blob.text()).not.toContain('http-referrer');
  });

  it('waits for its download completion event and removes the listener', async () => {
    vi.useFakeTimers();
    vi.mocked(browser.downloads.search).mockResolvedValue([{ id: 7, state: 'in_progress' }] as never);
    const add = vi.spyOn(browser.downloads.onChanged, 'addListener');
    const remove = vi.spyOn(browser.downloads.onChanged, 'removeListener');
    const result = exportToPlayer(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(add).toHaveBeenCalledOnce();
    const listener = add.mock.calls[0][0];
    listener({ id: 99, state: { current: 'complete' } });
    await vi.advanceTimersByTimeAsync(0);
    expect(browser.downloads.open).not.toHaveBeenCalled();
    listener({ id: 7, state: { current: 'complete' } });
    expect(await result).toBe('opened');
    expect(remove).toHaveBeenCalledWith(listener);
  });

  it.each([
    ['a recorded manifest when the page plays from a blob', null, false, 'https://media.test/master.m3u8'],
    ['the page itself for protected media', null, true, media.page],
    ['the page even when protected media has a direct URL', media.src, true, media.page],
  ])('opens %s', async (_, src, encrypted, url) => {
    vi.mocked(browser.tabs.sendMessage).mockResolvedValue({ ...media, src, encrypted } as never);
    const findManifest = vi
      .spyOn(browser.runtime, 'sendMessage')
      .mockResolvedValue({ url: 'https://media.test/master.m3u8' } as never);
    await exportToPlayer(1);
    const blob = vi.mocked(URL.createObjectURL).mock.calls[0][0] as Blob;
    expect((await blob.text()).trimEnd().split('\n').at(-1)).toBe(url);
    expect(findManifest).toHaveBeenCalledTimes(encrypted ? 0 : 1);
  });

  it('explains when no frame has a video it can hand over', async () => {
    vi.mocked(browser.tabs.sendMessage).mockResolvedValue(null as never);
    await expect(exportToPlayer(1)).rejects.toThrow('no video');
    expect(browser.downloads.download).not.toHaveBeenCalled();
  });

  it('uses the frame with media when another frame answers with a failure', async () => {
    vi.mocked(browser.webNavigation.getAllFrames).mockResolvedValue([{ frameId: 0 }, { frameId: 3 }] as never);
    vi.mocked(browser.tabs.sendMessage).mockImplementation(((
      _tab: number,
      _message: unknown,
      options?: { frameId: number },
    ) => Promise.resolve(options?.frameId === 3 ? media : { success: false, error: 'boom' })) as never);
    await exportToPlayer(1);
    const blob = vi.mocked(URL.createObjectURL).mock.calls[0][0] as Blob;
    expect((await blob.text()).trimEnd().split('\n').at(-1)).toBe(media.src);
  });

  it('preserves the saved-file fallback when the browser cannot open the playlist', async () => {
    vi.mocked(browser.downloads.open).mockRejectedValue(new Error('requires user gesture'));
    expect(await exportToPlayer(1)).toBe('saved');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:playlist');
  });

  it('releases the blob if creating the download fails', async () => {
    vi.mocked(browser.downloads.download).mockRejectedValue(new Error('disk full'));
    await expect(exportToPlayer(1)).rejects.toThrow('disk full');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:playlist');
  });

  it('does not open interrupted downloads and releases their resources', async () => {
    vi.mocked(browser.downloads.search).mockResolvedValue([{ id: 7, state: 'interrupted' }] as never);
    await expect(exportToPlayer(1)).rejects.toThrow('Could not save');
    expect(browser.downloads.open).not.toHaveBeenCalled();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:playlist');
  });

  it('bounds stalled downloads and releases the listener and blob', async () => {
    vi.useFakeTimers();
    vi.mocked(browser.downloads.search).mockResolvedValue([{ id: 7, state: 'in_progress' }] as never);
    const remove = vi.spyOn(browser.downloads.onChanged, 'removeListener');
    const result = expect(exportToPlayer(1)).rejects.toThrow('took too long');
    await vi.advanceTimersByTimeAsync(30_000);
    await result;
    expect(remove).toHaveBeenCalledOnce();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:playlist');
  });
});
