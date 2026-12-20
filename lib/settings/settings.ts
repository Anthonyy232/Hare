import { type Browser, browser } from 'wxt/browser';
import { isHarePage } from '../hostname';
import { clampBindingValue, isKeyAction, type KeyAction, type KeyBinding } from '../keybinds/key-actions';
import { clamp } from '../math';
import { includeSite, validateBlacklist } from './blacklist';
import { BUTTON_SIZE_RANGE, DEFAULT_SETTINGS, OPACITY_RANGE, SETTINGS_STORAGE_KEY, type Settings } from './schema';

// chrome.storage.sync's per-item quota.
const MAX_STORED_BYTES = 8192;

function normalizeKeyBindings(value: unknown): KeyBinding[] {
  const stored = new Map<KeyAction, KeyBinding>();
  for (const candidate of Array.isArray(value) ? (value as Array<Partial<KeyBinding> | null>) : []) {
    if (
      candidate &&
      isKeyAction(candidate.action) &&
      typeof candidate.key === 'string' &&
      Number.isFinite(candidate.value) &&
      candidate.value! >= 0 &&
      typeof candidate.force === 'boolean'
    ) {
      stored.set(candidate.action, candidate as KeyBinding);
    }
  }

  const savedKeys = new Set([...stored.values()].map(binding => binding.key));
  const usedKeys = new Set<string>();
  return DEFAULT_SETTINGS.keyBindings.map(defaultBinding => {
    const saved = stored.get(defaultBinding.action);
    const { action, key, value, force } = saved ?? defaultBinding;
    const uniqueKey = usedKeys.has(key) || (!saved && savedKeys.has(key)) ? '' : key;
    if (uniqueKey) usedKeys.add(uniqueKey);
    return { action, key: uniqueKey, value: clampBindingValue(action, value), force };
  });
}

function clampNumber(value: unknown, range: { MIN: number; MAX: number }, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? clamp(value, range.MIN, range.MAX) : fallback;
}

export function normalizeSettings(value: unknown): Settings {
  const stored = value && typeof value === 'object' ? (value as Partial<Settings>) : {};
  return {
    enabled: typeof stored.enabled === 'boolean' ? stored.enabled : DEFAULT_SETTINGS.enabled,
    enableAudio: typeof stored.enableAudio === 'boolean' ? stored.enableAudio : DEFAULT_SETTINGS.enableAudio,
    startHidden: typeof stored.startHidden === 'boolean' ? stored.startHidden : DEFAULT_SETTINGS.startHidden,
    controllerOpacity: clampNumber(stored.controllerOpacity, OPACITY_RANGE, DEFAULT_SETTINGS.controllerOpacity),
    controllerButtonSize: Math.round(
      clampNumber(stored.controllerButtonSize, BUTTON_SIZE_RANGE, DEFAULT_SETTINGS.controllerButtonSize),
    ),
    keyBindings: normalizeKeyBindings(stored.keyBindings),
    blacklist: typeof stored.blacklist === 'string' ? stored.blacklist : DEFAULT_SETTINGS.blacklist,
  };
}

export async function loadSettings(): Promise<Settings> {
  const stored = await browser.storage.sync.get(SETTINGS_STORAGE_KEY);
  return normalizeSettings(stored[SETTINGS_STORAGE_KEY]);
}

export async function saveSettings(settings: Settings): Promise<Settings> {
  const normalized = normalizeSettings(settings);
  const errors = validateBlacklist(normalized.blacklist);
  if (errors.length) throw new Error(errors[0]);
  if (new TextEncoder().encode(SETTINGS_STORAGE_KEY + JSON.stringify(normalized)).length > MAX_STORED_BYTES) {
    throw new Error('Settings are too large to sync. Shorten the excluded sites list and try again.');
  }
  await browser.storage.sync.set({ [SETTINGS_STORAGE_KEY]: normalized });
  return normalized;
}

export function watchSettings(callback: (settings: Settings) => void): () => void {
  const onChanged = (changes: Record<string, Browser.storage.StorageChange>) => {
    const change = changes[SETTINGS_STORAGE_KEY];
    if (change && JSON.stringify(change.oldValue) !== JSON.stringify(change.newValue)) {
      callback(normalizeSettings(change.newValue));
    }
  };
  browser.storage.sync.onChanged.addListener(onChanged);
  return () => browser.storage.sync.onChanged.removeListener(onChanged);
}

export type SiteAction = 'enable' | 'include' | 'settings';

const BROADER_RULE =
  'A broader domain or regular expression excludes this site. Edit the excluded sites in Settings to use Hare here.';

export function siteBlock(
  settings: Settings,
  url: string,
): { reason: string; hint: string; action: SiteAction | null } | null {
  if (!settings.enabled)
    return { reason: 'Hare is turned off', hint: 'Enable Hare to control playback.', action: 'enable' };
  if (!isHarePage(url))
    return {
      reason: 'Hare cannot run on this browser page',
      hint: 'Open a regular webpage with video or audio.',
      action: null,
    };
  const { hostname } = new URL(url);
  const remaining = includeSite(settings.blacklist, hostname);
  if (remaining === settings.blacklist) return null;
  return remaining === null
    ? { reason: 'This site is excluded', hint: BROADER_RULE, action: 'settings' }
    : {
        reason: 'This site is excluded',
        hint: 'Use Hare on this site to restore playback controls, including embedded players.',
        action: 'include',
      };
}

export async function allowSite(action: Exclude<SiteAction, 'settings'>, url: string): Promise<void> {
  const settings = await loadSettings();
  if (action === 'enable') settings.enabled = true;
  else {
    const remaining = includeSite(settings.blacklist, new URL(url).hostname);
    if (remaining === null) throw new Error(BROADER_RULE);
    settings.blacklist = remaining;
  }
  await saveSettings(settings);
}
