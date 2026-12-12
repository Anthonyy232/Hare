import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ObserverPool } from './observer-pool';

describe('ObserverPool', () => {
  let pool: ObserverPool;
  const flush = () => vi.advanceTimersByTimeAsync(100);
  afterEach(() => {
    pool?.disconnect();
    vi.useRealTimers();
  });
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    document.body.innerHTML = '';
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
    pool = new ObserverPool(media => found.push(media), onNodesRemoved);
    pool.scan();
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

  it('does not reattach a removed shadow host during the same mutation batch', async () => {
    const host = document.createElement('div');
    const root = host.attachShadow({ mode: 'open' });
    document.body.append(host);
    const removed = vi.fn();
    pool = new ObserverPool(vi.fn(), removed);
    pool.scan();
    host.append('change');
    host.remove();
    await flush();
    expect(removed).toHaveBeenCalledOnce();
    root.append('detached');
    root.replaceChildren();
    await flush();
    expect(removed).toHaveBeenCalledOnce();
  });

  it('does not report media added and removed before the batch flushes', async () => {
    const found: HTMLMediaElement[] = [];
    pool = new ObserverPool(
      media => found.push(media),
      () => {},
    );
    pool.scan();
    const video = document.createElement('video');
    document.body.append(video);
    video.remove();
    const survivor = document.createElement('video');
    document.body.append(survivor);
    await flush();
    expect(found).toEqual([survivor]);
  });
});
