/** The pages Hare runs on: the content script's matches and the extension's host permissions. */
export const HARE_MATCHES = ['http://*/*', 'https://*/*', 'file:///*'];

/** Whether `url` is a page that HARE_MATCHES covers. */
export function isHarePage(url: string): boolean {
  return /^(https?|file):/.test(url);
}

export function normalizeHost(hostname: string): string {
  return hostname.toLowerCase().replace(/\.$/, '');
}

export function matchesDomain(hostname: string, domain: string): boolean {
  const host = normalizeHost(hostname);
  return host === domain || host.endsWith(`.${domain}`);
}

/** Protected pages can omit their URL entirely without the tabs permission. */
export function siteLabelFor(url: string): string {
  if (!url) return 'Browser page';
  const { protocol, hostname } = new URL(url);
  return protocol === 'file:' ? 'Local file' : hostname || 'Current tab';
}
