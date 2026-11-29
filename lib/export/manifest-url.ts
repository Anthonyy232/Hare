/**
 * HLS and DASH manifests. Players built on MediaSource only expose blob URLs,
 * so the manifests they request are the links a desktop player can open.
 */
export const isManifestUrl = (url: string) => /\.(m3u8|mpd)([?#]|$)/.test(url);
/** Coarse webRequest filter; `isManifestUrl` decides. */
export const MANIFEST_URL_PATTERNS = ['*://*/*.m3u8*', '*://*/*.mpd*'];
