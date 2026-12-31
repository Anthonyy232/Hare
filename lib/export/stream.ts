import { isHarePage } from '../hostname';
import { safeMedia } from '../media/safe-media';
import { isManifestUrl, markLatest, withoutReloadParams } from './manifest-url';

export interface StreamInfo {
  src: string | null;
  page: string;
  encrypted: boolean;
  paused: boolean;
  time: number;
  manifests: string[];
}

export function hasStream({ media }: { media: HTMLMediaElement }): boolean {
  return Boolean(
    media.currentSrc ||
      media.srcObject ||
      media.mediaKeys ||
      media.getAttribute('src')?.trim() ||
      media.querySelector('source[src]:not([src=""])'),
  );
}

export function describeStream(media: HTMLMediaElement): StreamInfo {
  const src = isHarePage(media.currentSrc) ? media.currentSrc : null;
  const encrypted = media.mediaKeys != null;
  const manifests = new Set<string>();
  if (!src && !encrypted) {
    for (const { name } of performance.getEntriesByType('resource')) {
      if (isManifestUrl(name)) markLatest(manifests, withoutReloadParams(name));
    }
  }
  return {
    src,
    page: location.href,
    encrypted,
    paused: media.paused,
    time: Number.isFinite(media.duration) ? safeMedia.getCurrentTime(media) : 0,
    manifests: [...manifests],
  };
}
