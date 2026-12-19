import { defineConfig } from 'wxt';
import { HARE_MATCHES } from './lib/hostname';

const MIN_CHROME = '130';
const MIN_FIREFOX = '153.0';

export default defineConfig({
  manifestVersion: 3,
  modules: ['@wxt-dev/module-svelte'],
  vite: ({ browser }) => ({
    build: {
      target: browser === 'firefox' ? `firefox${MIN_FIREFOX}` : `chrome${MIN_CHROME}`,
      modulePreload: { polyfill: false },
    },
  }),
  svelte: {
    vite: {
      // Build templates with DOM nodes, avoiding runtime innerHTML sinks in extension pages.
      compilerOptions: { fragments: 'tree' },
    },
  },
  zip: {
    includeSources: [
      'entrypoints/**',
      'components/**',
      'lib/**',
      'assets/**',
      'public/**',
      'README.md',
      'AGENTS.md',
      'LICENSE',
      'package.json',
      'package-lock.json',
      'tsconfig.json',
      'wxt.config.ts',
    ],
  },
  manifest: ({ browser }) => ({
    name: 'Hare',
    permissions: ['storage', 'webNavigation', 'webRequest'],
    optional_permissions: ['downloads', 'downloads.open'],
    host_permissions: HARE_MATCHES,
    icons: {
      16: 'icons/icon16.png',
      48: 'icons/icon48.png',
      128: 'icons/icon128.png',
    },
    action: {
      default_icon: {
        19: 'icons/icon19.png',
        38: 'icons/icon38.png',
      },
    },
    ...(browser === 'firefox'
      ? {
          browser_specific_settings: {
            gecko: {
              id: 'hare@anthonyy232.github.io',
              strict_min_version: MIN_FIREFOX,
              data_collection_permissions: { required: ['none'] },
            },
          },
        }
      : { minimum_chrome_version: MIN_CHROME }),
  }),
});
