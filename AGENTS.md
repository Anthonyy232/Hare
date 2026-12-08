# Working on Hare

A browser extension (WXT, Svelte, TypeScript, MV3) that controls video and audio speed in Chrome and Firefox.

## Building

Firefox add-on reviewers rebuild from this section. Release packages are built on Ubuntu with Node.js 24 and npm 11, as in Mozilla's default reviewer environment ([install Node.js](https://nodejs.org/en/download) if needed). In the extracted source archive, run:

```bash
npm ci
npm run build:firefox
```

The extension is built to `.output/firefox-mv3/` and matches the submitted package. `npm ci` installs the exact versions in `package-lock.json` from the public npm registry; no credentials are needed.

## Checks

- `npm run check` must pass. CI also runs the end-to-end suite, lints commit messages and rebuilds the Firefox source archive with the steps above.

## Agents

- Pushing, amending and force-pushing are allowed. Ask before publishing a release or submitting to a store.
- Leave changes you didn't make alone. Clean up scratch files, processes and emulators.
