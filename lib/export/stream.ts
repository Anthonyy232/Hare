import { isHarePage } from '../hostname';
import { safeMedia } from '../media/safe-media';
import { isManifestUrl, withoutReloadParams } from './manifest-url';

export interface StreamInfo {
  src: string | null;
  page: string;
  encrypted: boolean;
  time: number;
  manifests: string[];
}

export function describeStream(media: HTMLMediaElement): StreamInfo {
  const src = isHarePage(media.currentSrc) ? media.currentSrc : null;
  const encrypted = media.mediaKeys != null;
  const manifests = new Set<string>();
  if (!src && !encrypted) {
    for (const { name } of performance.getEntriesByType('resource')) {
      if (isManifestUrl(name)) manifests.add(withoutReloadParams(name));
    }
  }
  return {
    src,
    page: location.href,
    encrypted,
    time: Number.isFinite(media.duration) ? safeMedia.getCurrentTime(media) : 0,
    manifests: [...manifests],
  };
}
