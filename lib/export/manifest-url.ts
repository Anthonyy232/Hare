/**
 * HLS and DASH manifests. Players built on MediaSource only expose blob URLs,
 * so the manifests they request are the links a desktop player can open.
 */
export const isManifestUrl = (url: string) => /\.(m3u8|mpd)([?#]|$)/.test(url);

/**
 * Drops what low-latency HLS players add to each playlist reload, so its reloads share one URL.
 * Edits the text: URLSearchParams would re-encode signed URLs.
 */
export const withoutReloadParams = (url: string) =>
  url.replace(/([?&])(?:_HLS_(?:msn|part|skip)=[^&#]*(&|(?=#|$)))+/g, (_match, separator: string, rest: string) =>
    rest ? separator : '',
  );

/** Coarse webRequest filter; `isManifestUrl` decides. */
export const MANIFEST_URL_PATTERNS = ['*://*/*.m3u8*', '*://*/*.mpd*'];
