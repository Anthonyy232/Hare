import { browser } from 'wxt/browser';
import { logger } from '../logger';
import { isManifestUrl, MANIFEST_URL_PATTERNS, markLatest, withoutReloadParams } from './manifest-url';

const KEY_PREFIX = 'manifests-';
const MAX_MANIFESTS = 20;
const key = (tabId: number) => KEY_PREFIX + tabId;
type Recordings = Map<string, { urls: string[]; recent: Set<string> }>;
let recordings: Promise<Recordings> | undefined;
let writes = Promise.resolve();

function loadRecordings(): Promise<Recordings> {
  recordings ??= browser.storage.session.get<Record<string, string[]>>(null).then(
    stored => {
      const records: Recordings = new Map();
      for (const [name, urls] of Object.entries(stored)) {
        if (name.startsWith(KEY_PREFIX)) records.set(name, { urls, recent: new Set() });
      }
      return records;
    },
    error => {
      recordings = undefined;
      throw error;
    },
  );
  return recordings;
}

function write(operation: (records: Recordings) => Promise<void>): void {
  writes = writes
    .then(loadRecordings)
    .then(operation)
    .catch(error => logger.error('Could not update recorded stream manifests:', error));
}

async function clearPersistentManifests(): Promise<void> {
  const keys = (await browser.storage.local.getKeys()).filter(name => name.startsWith(KEY_PREFIX));
  if (keys.length) await browser.storage.local.remove(keys);
}

export function registerManifestListeners(): void {
  browser.runtime.onInstalled.addListener(({ reason }) => {
    if (reason === 'update')
      void clearPersistentManifests().catch(error => logger.error('Could not clear persistent stream URLs:', error));
  });
  browser.webRequest.onCompleted.addListener(({ tabId, url }) => recordManifest(tabId, url), {
    urls: MANIFEST_URL_PATTERNS,
  });
  browser.webNavigation.onCommitted.addListener(({ tabId, frameId }) => {
    if (frameId === 0) forgetManifests(tabId);
  });
  browser.tabs.onRemoved.addListener(forgetManifests);
}

export function recordManifest(tabId: number, url: string): void {
  if (tabId < 0 || !isManifestUrl(url)) return;
  const manifest = withoutReloadParams(url);
  const name = key(tabId);
  write(async records => {
    const { urls, recent } = records.get(name) ?? { urls: [], recent: new Set<string>() };
    if (urls.includes(manifest)) {
      if (recent.size || manifest !== urls.at(-1)) markLatest(recent, manifest);
      return;
    }
    const evicted =
      urls.length === MAX_MANIFESTS ? (urls.find(url => !recent.has(url)) ?? recent.values().next().value) : undefined;
    const next = urls.filter(url => url !== evicted);
    next.push(manifest);
    await browser.storage.session.set({ [name]: next });
    if (evicted) recent.delete(evicted);
    if (recent.size) recent.add(manifest);
    records.set(name, { urls: next, recent });
  });
}

export function forgetManifests(tabId: number): void {
  const name = key(tabId);
  write(async records => {
    if (!records.has(name)) return;
    records.set(name, { urls: [], recent: new Set() });
    await browser.storage.session.remove(name);
    records.delete(name);
  });
}

const MAX_PROBE_BYTES = 64 * 1024;
const MASTER_TAG = /<MPD\b|^#EXT-X-(?:STREAM-INF|MEDIA|I-FRAME-STREAM-INF|SESSION-DATA|SESSION-KEY):/m;
const MEDIA_TAG = /^#EXT(?:INF|-X-(?:TARGETDURATION|MEDIA-SEQUENCE|PLAYLIST-TYPE)):/m;

async function classifyPlaylist(response: Response): Promise<boolean | undefined> {
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    return;
  }
  const decoder = new TextDecoder();
  let remaining = MAX_PROBE_BYTES;
  let tail = '';
  for await (const chunk of response.body) {
    const text = tail + decoder.decode(chunk.subarray(0, remaining), { stream: true });
    if (MASTER_TAG.test(text)) return true;
    if (MEDIA_TAG.test(text)) return false;
    remaining -= chunk.byteLength;
    if (remaining <= 0) return false;
    tail = text.slice(-'#EXT-X-I-FRAME-STREAM-INF:'.length);
  }
}

async function isMaster(url: string, signal: AbortSignal): Promise<boolean> {
  try {
    const response = await fetch(url, { signal, headers: { Range: 'bytes=0-127' } });
    const master = await classifyPlaylist(response);
    if (master !== undefined) return master;
    if (response.status !== 206 && ![400, 403, 416].includes(response.status)) return false;
    return (await classifyPlaylist(await fetch(url, { signal }))) ?? false;
  } catch {
    return false;
  }
}

export async function findManifest(tabId: number, pageManifests: string[]): Promise<string | null> {
  await writes;
  const stored = (await loadRecordings()).get(key(tabId));
  const candidates = new Set([...pageManifests, ...(stored?.urls ?? [])]);
  const fallback = [...candidates].at(-1) ?? null;
  for (const url of stored?.recent ?? []) markLatest(candidates, url);
  const urls = [...candidates].slice(-MAX_MANIFESTS);
  if (urls.length < 2) return urls[0] ?? null;
  const stop = new AbortController();
  const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(2500)]);
  const masters = urls.map(url => isMaster(url, signal));
  for (let i = urls.length - 1; i >= 0; i--) {
    if (await masters[i]) {
      stop.abort();
      return urls[i];
    }
  }
  return fallback;
}
