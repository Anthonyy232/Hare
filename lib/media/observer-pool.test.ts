import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ObserverPool } from './observer-pool';

describe('ObserverPool', () => {
  let pool: ObserverPool;
  const flush = () => vi.advanceTimersByTimeAsync(100);
  afterEach(() => {
    pool?.disconnect();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    document.body.innerHTML = '';
  });

  it('reports light media before yielding and never resumes a stopped shadow scan', async () => {
    document.body.innerHTML = `${'<a></a>'.repeat(300)}<div></div><video></video>`;
    const root = document.querySelector('div')!.attachShadow({ mode: 'open' });
    root.append(document.createElement('video'));
    const pause = Promise.withResolvers<void>();
    const yieldTask = vi.fn(() => pause.promise);
    vi.stubGlobal('scheduler', { yield: yieldTask });
    let time = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => {
      time += 10;
      return time;
    });
    const found = vi.fn();
    pool = new ObserverPool(found, vi.fn());
    const scan = pool.scan();
    expect(yieldTask).toHaveBeenCalledOnce();
    expect(found).toHaveBeenCalledExactlyOnceWith([document.querySelector('video')]);
    pool.disconnect();
    pause.resolve();
    await scan;
    expect(found).toHaveBeenCalledOnce();
  });

  it('finishes a paused scan and includes new arrivals before reporting a fresh status', async () => {
    document.body.innerHTML = `${'<a></a>'.repeat(300)}<div></div><section></section>`;
    const detached = document.querySelector('div')!;
    detached.attachShadow({ mode: 'open' }).append(document.createElement('video'));
    const existing = document.createElement('video');
    document.querySelector('section')!.attachShadow({ mode: 'open' }).append(existing);
    const pause = Promise.withResolvers<void>();
    vi.stubGlobal('scheduler', { yield: () => pause.promise });
    vi.spyOn(performance, 'now').mockReturnValueOnce(0).mockReturnValue(10);
    const found = vi.fn();
    pool = new ObserverPool(found, vi.fn());
    const scan = pool.scan();
    expect(found).not.toHaveBeenCalled();
    detached.remove();
    const arriving = document.createElement('video');
    document.body.prepend(arriving);
    await Promise.resolve();
    const fresh = pool.flushPending();
    pause.resolve();
    await fresh;
    expect(found).toHaveBeenCalledTimes(2);
    expect(found).toHaveBeenNthCalledWith(1, [existing]);
    expect(found).toHaveBeenNthCalledWith(2, [arriving]);
    await scan;
  });

  it('reports nested additions and moves once and ignores text-only removals', async () => {
    const found = vi.fn();
    const removed = vi.fn();
    pool = new ObserverPool(found, removed);
    await pool.scan();
    const list = document.createElement('section');
    document.body.append(list);
    const row = document.createElement('div');
    list.append(row);
    const video = document.createElement('video');
    row.append(video);
    list.append(video);
    await flush();
    expect(found).toHaveBeenCalledExactlyOnceWith([video]);
    removed.mockClear();
    row.textContent = '1';
    row.textContent = '2';
    await flush();
    expect(removed).not.toHaveBeenCalled();
  });

  it('reports a shadow under a newly added ancestor once and observes later insertions', async () => {
    const found: HTMLMediaElement[] = [];
    pool = new ObserverPool(media => found.push(...media), vi.fn());
    await pool.scan();
    const section = document.createElement('section');
    const host = section.appendChild(document.createElement('div'));
    const root = host.attachShadow({ mode: 'open' });
    const video = root.appendChild(document.createElement('video'));
    document.body.append(section);
    host.append(document.createElement('span'));
    await flush();
    expect(found).toEqual([video]);
    const next = root.appendChild(document.createElement('video'));
    await flush();
    expect(found).toEqual([video, next]);
  });

  it('observes pre-existing nested shadow roots and signals removals', async () => {
    const found: HTMLMediaElement[] = [];
    const onNodesRemoved = vi.fn();
    const host = document.createElement('div');
    document.body.append(host);
    const outer = host.attachShadow({ mode: 'open' });
    const innerHost = document.createElement('div');
    outer.append(innerHost);
    const inner = innerHost.attachShadow({ mode: 'open' });
    pool = new ObserverPool(media => found.push(...media), onNodesRemoved);
    await pool.scan();
    const video = document.createElement('video');
    inner.append(video);
    await flush();
    expect(found).toEqual([video]);
    expect(onNodesRemoved).not.toHaveBeenCalled();
    host.remove();
    await flush();
    expect(onNodesRemoved).toHaveBeenCalledOnce();
    const survivor = document.createElement('video');
    document.body.append(survivor);
    await flush();
    expect(found).toEqual([video, survivor]);
  });

  it('shares one observer across roots and resumes discovery on reattachment', async () => {
    const found = vi.fn();
    const removed = vi.fn();
    const host = document.createElement('div');
    const root = host.attachShadow({ mode: 'open' });
    document.body.append(host);
    const observe = vi.spyOn(MutationObserver.prototype, 'observe');
    pool = new ObserverPool(found, removed);
    await pool.scan();
    await pool.scan();
    expect(observe).toHaveBeenCalledTimes(2);
    expect(new Set(observe.mock.instances).size).toBe(1);
    observe.mockRestore();
    const light = document.createElement('video');
    host.append(light);
    host.remove();
    await flush();
    root.append(document.createElement('video'));
    root.replaceChildren(document.createElement('video'));
    await flush();
    expect(removed).toHaveBeenCalledOnce();
    expect(found).not.toHaveBeenCalled();
    const nested = document.createElement('div');
    const nestedVideo = nested.attachShadow({ mode: 'open' }).appendChild(document.createElement('video'));
    document.body.append(host);
    root.append(nested);
    await flush();
    expect(found).toHaveBeenCalledExactlyOnceWith([light, root.querySelector('video'), nestedVideo]);
    root.append(document.createElement('video'));
    await flush();
    expect(found).toHaveBeenCalledTimes(2);
  });

  it('does not report media added and removed before the batch flushes', async () => {
    const found: HTMLMediaElement[] = [];
    pool = new ObserverPool(
      media => found.push(...media),
      () => {},
    );
    await pool.scan();
    const video = document.createElement('video');
    document.body.append(video);
    video.remove();
    const survivor = document.createElement('video');
    document.body.append(survivor);
    await flush();
    expect(found).toEqual([survivor]);
  });
});
