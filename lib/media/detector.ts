import { browser } from 'wxt/browser';
import { logger } from '../logger';
import { CONTROLLER_TAG } from './controller-view';

const SHADOW_HOST = /^(?:article|aside|blockquote|body|div|footer|h[1-6]|header|main|nav|p|section|span)$/;
const MEDIA_BATCH_SIZE = 128;

export function getShadowRoot(element: Element): ShadowRoot | null {
  const name = element.localName;
  if (name === CONTROLLER_TAG || (!name.includes('-') && !SHADOW_HOST.test(name))) return null;
  // Firefox exposes closed roots as an element property in content scripts.
  if ('openOrClosedShadowRoot' in element) return element.openOrClosedShadowRoot as ShadowRoot | null;
  if (!(element instanceof HTMLElement)) return null;
  const open = element.shadowRoot;
  if (open) return open;
  const getClosed = browser.dom?.openOrClosedShadowRoot;
  if (getClosed) {
    try {
      return getClosed(element);
    } catch (error) {
      logger.debug('Extension shadow root API failed:', error);
    }
  }

  return null;
}

export function* scanMediaTree(
  roots: ParentNode[],
  includeAudio: boolean,
  onShadow: (shadow: ShadowRoot) => void,
): Generator<HTMLMediaElement[]> {
  let visited = 0;
  let batch: HTMLMediaElement[] = [];
  while (roots.length) {
    const current = roots.pop()!;
    if (!current.isConnected) continue;
    if (current === document) {
      for (const media of document.querySelectorAll(includeAudio ? 'video, audio' : 'video')) {
        if (media instanceof HTMLMediaElement) batch.push(media);
        if (batch.length === MEDIA_BATCH_SIZE) {
          yield batch;
          batch = [];
        }
      }
      if (batch.length) {
        yield batch;
        batch = [];
      }
    }
    const walker = document.createNodeIterator(current, NodeFilter.SHOW_ELEMENT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const element = node as Element;
      if (
        current !== document &&
        (element.localName === 'video' || (includeAudio && element.localName === 'audio')) &&
        node instanceof HTMLMediaElement
      ) {
        if (node.isConnected) batch.push(node);
      } else {
        const shadow = getShadowRoot(element);
        if (shadow) {
          onShadow(shadow);
          roots.push(shadow);
        }
      }
      if (++visited % 256 === 0 || batch.length === MEDIA_BATCH_SIZE) {
        yield batch;
        batch = [];
      }
    }
  }
  if (batch.length) yield batch;
}

export function primaryMedia<T extends { media: HTMLMediaElement }>(items: T[]): T | undefined {
  if (items.length < 2) return items[0];
  const allPaused = items.every(item => item.media.paused);
  const area = (media: HTMLMediaElement) => {
    const rect = media.getBoundingClientRect();
    return rect.width * rect.height;
  };
  let best: T | undefined;
  let bestArea: number | undefined;
  for (const item of items) {
    if (!allPaused && item.media.paused) continue;
    if (!best) {
      best = item;
    } else {
      bestArea ??= area(best.media);
      const size = area(item.media);
      if (size > bestArea) {
        best = item;
        bestArea = size;
      }
    }
  }
  return best;
}
