<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/hero-dark.png">
  <img src=".github/readme/hero-light.png" alt="Hare: any video, at your speed. The on-page controller sits on a video and the popup shows 1.50× with speed presets.">
</picture>

<p align="center">
  <a href="https://github.com/Anthonyy232/Hare/releases/latest"><img src="https://img.shields.io/github/v/release/Anthonyy232/Hare?style=flat-square" alt="Latest release"></a>
  <a href="https://github.com/Anthonyy232/Hare/releases"><img src="https://img.shields.io/github/downloads/Anthonyy232/Hare/total?style=flat-square" alt="Total downloads"></a>
  <a href="https://github.com/Anthonyy232/Hare/actions/workflows/checks.yml"><img src="https://img.shields.io/github/actions/workflow/status/Anthonyy232/Hare/checks.yml?style=flat-square&label=CI" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/Anthonyy232/Hare?style=flat-square" alt="License"></a>
</p>

<p align="center">
  <a href="https://addons.mozilla.org/firefox/addon/hare-video-controller/"><img src="https://img.shields.io/badge/Firefox%20Add--ons-111111?style=for-the-badge&logo=firefoxbrowser&logoColor=white" alt="Firefox Add-ons"></a>
  <a href="https://chromewebstore.google.com/detail/hare/ammjljaajbbpfeiiecicidpjnlagamkn"><img src="https://img.shields.io/badge/Chrome%20Web%20Store-111111?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Chrome Web Store"></a>
  <a href="https://anthonyy232.github.io/Hare/"><img src="https://img.shields.io/badge/Website-111111?style=for-the-badge" alt="Website"></a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/feature-speed-dark.png">
  <img src=".github/readme/feature-speed-light.png" alt="01. Speed, one key away. The Hare popup at 1.50× with presets from 0.75× to 2×, a stepper, Sync mode and Open in video player.">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/feature-sync-dark.png">
  <img src=".github/readme/feature-sync-light.png" alt="02. Two tabs, one timeline. Sync mode with two tabs selected as A and B, ready to start.">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/feature-settings-dark.png">
  <img src=".github/readme/feature-settings-light.png" alt="03. Tuned to you. The controller display settings: opacity and button size sliders above a live preview of the controller.">
</picture>

## Controlling speed

| Key | Action                      |
| :-: | --------------------------- |
| `S` | Slower by 0.1×              |
| `D` | Faster by 0.1×              |
| `R` | Reset to 1×                 |
| `Z` | Rewind 10 seconds           |
| `X` | Advance 10 seconds          |
| `V` | Show or hide the controller |

Every key and amount can be changed in Settings. Shortcuts are single keys without modifiers, and they do nothing while you type in a text field.

The popup sets the speed of all media in the current tab, with presets from 0.75× to 2× and a box for any other speed from 0.07× to 16×. The on-page controller can be dragged anywhere on the player and fades until you hover it. Some players reject certain speeds or allow a narrower range.

Hare has tuned handling for YouTube, Netflix, Prime Video, Disney+, Twitch and 10 more sites. It stays off excluded sites: by default social feeds, GIF sites, video calls and video editors, and live calls and screen shares on every site. Add your own in Settings as domains, URLs or `/regular expressions/`, or click **Use Hare on this site** in the popup to remove a site's exclusion. Settings follow you across devices through your browser's sync.

## Syncing two tabs

Sync mode pairs media in two tabs so they play, pause, seek and change speed together, for a second camera angle, a commentary track, or a reaction video next to its source.

1. Load media in two tabs and cue each to the moment you want to pair.
2. Open **Sync mode** and select tab A, then tab B. **Swap A / B** changes their roles.
3. Press **Start sync**.

A sets the playback speed and play or pause state. B keeps its starting offset, which you can fine-tune with the offset buttons. Closing a paired tab, replacing its media, or turning Hare off ends the session.

**Sync with mpv.** Open **Sync with mpv** in the Sync mode list, download [hare.lua](public/hare.lua), and move it to mpv's scripts folder (`%APPDATA%\mpv\scripts` on Windows, `~/.config/mpv/scripts` on macOS and Linux). After that, any video you open in [mpv](https://mpv.io) appears in the list. The script needs an mpv build that uses LuaJIT, which most do. Only one mpv window can be paired at a time, and opening another file in mpv ends the session. The script listens on `127.0.0.1:42730` and only answers requests from browser extensions.

## Opening in your video player

**Open in video player** at the bottom of the popup saves `hare.m3u` to your Downloads folder and opens it with your default player for `.m3u` files. It points to the video file, or to the HLS/DASH stream the page plays, such as on Twitch, Kick, Patreon and PeerTube. For protected or site-specific formats, such as YouTube and Vimeo, it points to the page itself, which players that resolve sites (such as mpv with yt-dlp) can play. The playlist also tells the player where to start and which site the video is from, which some hosts, such as Patreon's, require. VLC reads these on its own; mpv needs [hare.lua](public/hare.lua).

Video calls and screen shares can't be opened. The first use asks for permission to manage downloads. Firefox doesn't let Hare open the file itself, so click `hare.m3u` in the downloads panel.

## Install

**Firefox:** install from [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/hare-video-controller/).

**Chrome and Edge:** install from the [Chrome Web Store](https://chromewebstore.google.com/detail/hare/ammjljaajbbpfeiiecicidpjnlagamkn). Edge asks you to allow extensions from other stores first.

Reload pages that were already open. Browser settings pages and some protected pages can't run extensions. For local files, allow file access in the extension's details.

Hare supports Firefox, Chrome and other Chromium browsers such as Edge. Safari isn't supported.

## Building from source

For Firefox add-on review. Release packages are built on Ubuntu with Node.js 24 and npm 11, as in Mozilla's default reviewer environment ([install Node.js](https://nodejs.org/en/download) if needed). In the extracted source archive, run:

```bash
npm ci
npm run build:firefox
```

The extension is built to `.output/firefox-mv3/` and matches the submitted package. `npm ci` installs the exact versions in `package-lock.json` from the public npm registry; no credentials are needed.

## Contributing

Report bugs in [issues](https://github.com/Anthonyy232/Hare/issues) and suggest features in [Discussions](https://github.com/Anthonyy232/Hare/discussions). Pull requests are welcome: run `npm run check` before opening one.

## License

Copyright (c) 2026 Anthony La.

Hare is free software, licensed under the [GNU General Public License v3.0](LICENSE) only, and comes with no warranty. Versions up to 1.10.0 were released under the MIT License.
