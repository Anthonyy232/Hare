export const HARE_MATCHES = ['http://*/*', 'https://*/*', 'file:///*'];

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
