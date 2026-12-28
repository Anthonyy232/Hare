export const isManifestUrl = (url: string) => /\.(m3u8|mpd)([?#]|$)/.test(url);

// URLSearchParams would re-encode signed URLs when removing low-latency HLS reload parameters.
export const withoutReloadParams = (url: string) =>
  url.replace(/([?&])(?:_HLS_(?:msn|part|skip)=[^&#]*(&|(?=#|$)))+/g, (_match, separator: string, rest: string) =>
    rest ? separator : '',
  );

export const MANIFEST_URL_PATTERNS = ['*://*/*.m3u8*', '*://*/*.mpd*'];
