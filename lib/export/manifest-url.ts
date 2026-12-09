export const isManifestUrl = (url: string) => /\.(m3u8|mpd)([?#]|$)/.test(url);

/**
 * Drops what low-latency HLS players add to each playlist reload, so its reloads share one URL.
 * Edits the text: URLSearchParams would re-encode signed URLs.
 */
export const withoutReloadParams = (url: string) =>
  url.replace(/([?&])(?:_HLS_(?:msn|part|skip)=[^&#]*(&|(?=#|$)))+/g, (_match, separator: string, rest: string) =>
    rest ? separator : '',
  );

export const MANIFEST_URL_PATTERNS = ['*://*/*.m3u8*', '*://*/*.mpd*'];
