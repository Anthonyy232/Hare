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

- `npm run check` must pass.
- Run `prek run --all-files` to check tracked files and run Ruff. Use `npm run format` for extension sources.
- Run `prek run actionlint --all-files` to check workflow syntax and expressions. Run `ruby .github/check-workflows.rb` to check job timeouts and action pins.
- In a clone without custom Git hooks, `git config --local core.hooksPath .githooks` enables commit message checks.

## Agents

- Pushing, amending and force-pushing are allowed. Ask before publishing a release or submitting to a store.
- The README is for users: update it only for a feature big enough that they would care.

## Release notes

Open with the release banner. If users need to act before updating, put a bold **Before updating** notice immediately below it with the steps and what happens if they skip them.

Use only the sections `### New`, `### Improved` and `### Fixed` that have changes. Write one line per change from the user's perspective. Finish with install links and a **Full changelog** comparison with the previous release.
