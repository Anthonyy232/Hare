import { safeMedia } from '../media/safe-media';
import { isManifestUrl } from './manifest-url';

export interface StreamInfo {
  src: string | null;
  page: string;
  encrypted: boolean;
  time: number;
  manifests: string[];
}

export function describeStream(media: HTMLMediaElement): StreamInfo {
  return {
    src: /^(https?|file):/.test(media.currentSrc) ? media.currentSrc : null,
    page: location.href,
    encrypted: media.mediaKeys !== null,
    time: Number.isFinite(media.duration) ? safeMedia.getCurrentTime(media) : 0,
    manifests: performance
      .getEntriesByType('resource')
      .map(entry => entry.name)
      .filter(isManifestUrl),
  };
}
