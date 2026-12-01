import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MpvClient } from './mpv';

let state: { file: string; time: number; paused: boolean; buffering: boolean; speed: number; title: string };
let eventReplies: Array<{ file: string | null; seq: number; events: unknown[] }>;

const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
  if (new URL(url).pathname !== '/events') return Response.json(state);
  const reply = eventReplies.shift();
  if (reply) return Response.json(reply);
  // Like mpv, hold the request until there is news or the sync stops.
  return new Promise<Response>((_, reject) =>
    init.signal!.addEventListener('abort', () => reject(new Error('aborted'))),
  );
});

const sentChanges = () =>
  fetchMock.mock.calls
    .map(([url]) => new URL(url))
    .filter(url => url.pathname === '/set')
    .map(url => Object.fromEntries(url.searchParams));

describe('mpv client', () => {
  const onEvent = vi.fn();
  const onFileChanged = vi.fn();
  let mpv: MpvClient;

  beforeEach(async () => {
    onEvent.mockClear();
    onFileChanged.mockClear();
    mpv = new MpvClient({ onEvent, onFileChanged });
    state = { file: 'f1', time: 10, paused: true, buffering: false, speed: 1, title: 'Movie' };
    eventReplies = [];
    fetchMock.mockClear();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(async () => {
    await mpv.handle({ type: 'SYNC_DEACTIVATE' });
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('forwards mpv events, skipping those from before the sync', async () => {
    eventReplies = [
      { file: 'f1', seq: 5, events: [{ action: 'seek', position: 1, rate: 1 }] },
      { file: 'f1', seq: 6, events: [{ action: 'pause', position: 12, rate: 1 }] },
    ];
    const forwarded = new Promise(resolve => onEvent.mockImplementationOnce(resolve));
    await mpv.handle({ type: 'SYNC_ACTIVATE' });
    expect(await forwarded).toEqual(expect.objectContaining({ action: 'pause', position: 12 }));
    expect(onEvent).toHaveBeenCalledOnce();
  });

  it('dates the position by the reply, however long mpv took to notice the request', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 1000 });
    fetchMock.mockImplementationOnce(async () => {
      vi.setSystemTime(1250);
      return Response.json(state);
    });
    expect(await mpv.handle({ type: 'SYNC_ACTIVATE' })).toMatchObject({ currentTime: 10, timestamp: 1250 });
  });

  it('ends the sync when mpv opens another file', async () => {
    await mpv.handle({ type: 'SYNC_ACTIVATE' });
    state.file = 'f2';
    await expect(mpv.handle({ type: 'SYNC_GET_POSITION' })).rejects.toThrow('another file');
    expect(onFileChanged).toHaveBeenCalledOnce();
  });

  it('starts playing where the tab will be once the command arrives', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(10_000);
    await mpv.handle({ type: 'SYNC_ACTIVATE' });
    await mpv.handle({ type: 'SYNC_PLAY', payload: { from: { position: 20, rate: 2, timestamp: 9_500 } } });
    expect(sentChanges()).toEqual([{ pause: '0', seek: '21', tolerance: '0.05' }]);
  });

  it('makes drift-correction seeks exactly, so small offset nudges still move mpv', async () => {
    await mpv.handle({ type: 'SYNC_ACTIVATE' });
    await mpv.handle({ type: 'SYNC_DRIFT_CORRECT', payload: { method: 'seek', position: 10.01 } });
    expect(sentChanges()).toEqual([{ seek: '10.01', tolerance: '0' }]);
  });

  it('restores the base speed after a drift correction', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await mpv.handle({ type: 'SYNC_ACTIVATE' });
    await mpv.handle({ type: 'SYNC_DRIFT_CORRECT', payload: { method: 'rate', rateFactor: 0.02, durationMs: 3000 } });
    await vi.advanceTimersByTimeAsync(3000);
    expect(sentChanges()).toEqual([{ speed: '1.02' }, { speed: '1' }]);
  });

  it.each(['SYNC_DEACTIVATE', 'SYNC_SEEK'] as const)(
    'restores intended speed when %s cancels a correction',
    async type => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      state.speed = 1.5;
      await mpv.handle({ type: 'SYNC_ACTIVATE' });
      await mpv.handle({ type: 'SYNC_DRIFT_CORRECT', payload: { method: 'rate', rateFactor: 0.02, durationMs: 3000 } });
      await mpv.handle(type === 'SYNC_DEACTIVATE' ? { type } : { type, payload: { position: 20 } });
      const expected = [{ speed: '1.52' }, { speed: '1.5' }];
      expect(sentChanges().slice(0, 2)).toEqual(expected);
      const count = sentChanges().length;
      await vi.advanceTimersByTimeAsync(3000);
      expect(sentChanges()).toHaveLength(count);
    },
  );

  it('keeps a new intended speed when it replaces a correction', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await mpv.handle({ type: 'SYNC_ACTIVATE' });
    await mpv.handle({ type: 'SYNC_DRIFT_CORRECT', payload: { method: 'rate', rateFactor: 0.02, durationMs: 3000 } });
    await mpv.handle({ type: 'SYNC_RATE', payload: { rate: 2 } });
    await mpv.handle({ type: 'SYNC_DEACTIVATE' });
    await vi.advanceTimersByTimeAsync(3000);
    expect(sentChanges()).toEqual([{ speed: '1.02' }, { speed: '2' }]);
  });
});
