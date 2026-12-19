import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { primaryMedia, scanMediaTree } from './detector';

function collect(root: ParentNode, audio = false) {
  return [...scanMediaTree([root], audio, () => {})].flat();
}

describe('scanMediaTree', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });
  afterEach(() => vi.restoreAllMocks());

  it('only asks the extension for closed roots on possible page shadow hosts', () => {
    const container = document.createElement('div');
    document.body.append(container);
    container.innerHTML =
      '<a><img><input></a><video></video><hare-controller></hare-controller><p></p><h6></h6><my-player></my-player>';
    container.attachShadow({ mode: 'open' });
    const host = container.querySelector('my-player')!;
    const root = host.attachShadow({ mode: 'closed' });
    const video = document.createElement('video');
    root.append(video);
    const lookup = vi
      .spyOn(browser.dom, 'openOrClosedShadowRoot')
      .mockImplementation(el => (el === host ? root : null));
    expect(collect(container)).toEqual([container.querySelector('video'), video]);
    expect(lookup.mock.calls.map(([el]) => el.localName)).toEqual(['p', 'h6', 'my-player']);
  });

  it('uses the native Firefox property directly for closed roots', () => {
    const host = document.createElement('div');
    const shadow = host.attachShadow({ mode: 'closed' });
    const video = document.createElement('video');
    shadow.append(video);
    document.body.append(host);
    Object.defineProperty(host, 'openOrClosedShadowRoot', { value: shadow });
    const lookup = vi.spyOn(browser.dom, 'openOrClosedShadowRoot');
    const open = vi.spyOn(host, 'shadowRoot', 'get');
    expect(collect(host)).toEqual([video]);
    expect(open).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
  });

  it('finds audio elements if requested', () => {
    const audio = document.createElement('audio');
    document.body.appendChild(audio);

    const mediaVideoOnly = collect(document);
    expect(mediaVideoOnly.length).toBe(0);

    const mediaWithAudio = collect(document, true);
    expect(mediaWithAudio).toEqual([audio]);
  });

  it('gives large feeds multiple batches with every player in document order', () => {
    document.body.innerHTML = '<video></video>'.repeat(300);
    const batches = [...scanMediaTree([document], false, () => {})];
    expect(batches.filter(batch => batch.length).length).toBeGreaterThan(1);
    expect(batches.flat()).toEqual([...document.querySelectorAll('video')]);
  });

  it('finds video elements nested deep in multiple Shadow DOMs', () => {
    let root: HTMLElement | ShadowRoot = document.body;
    for (let depth = 0; depth < 64; depth++) {
      const host = document.createElement('div');
      root.append(host);
      root = host.attachShadow({ mode: 'open' });
    }
    const video = document.createElement('video');
    root.append(video);

    const media = collect(document);
    expect(media).toEqual([video]);
  });
});

it('prefers playing media and measures each contender at most once, keeping the first tie', () => {
  const items = [1000, 1, 3, 2, 3].map((width, index) => {
    const media = document.createElement('video');
    Object.defineProperty(media, 'paused', { value: index === 0 });
    vi.spyOn(media, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, width, 1));
    return { media };
  });
  expect(primaryMedia(items)).toBe(items[2]);
  for (const { media } of items)
    expect(vi.mocked(media.getBoundingClientRect).mock.calls.length).toBeLessThanOrEqual(1);
});

it('avoids all layout reads for a single playing source in a paused feed', () => {
  const items = Array.from({ length: 30 }, (_, index) => {
    const media = document.createElement('video');
    Object.defineProperty(media, 'paused', { value: index < 29 });
    vi.spyOn(media, 'getBoundingClientRect');
    return { media };
  });
  expect(primaryMedia(items)).toBe(items[29]);
  for (const { media } of items) expect(media.getBoundingClientRect).not.toHaveBeenCalled();
});
