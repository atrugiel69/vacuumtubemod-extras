# VacuumTube Mod Extras

Optional community **Userscripts** (`.js`) and **Userstyles** (`.css`) for [VacuumTube Mod for LibreELEC](https://github.com/atrugiel69/vacuumtubemod).

## Quick Install (LibreELEC SSH)

- **Userscripts** go in `/storage/.kodi/userdata/addon_data/flatpak.vacuumtubemod/userData/userscripts/` (enable under **Settings -> Advanced -> Custom JS**, then click **Reload to apply changes**).
- **Userstyles** go in `/storage/.kodi/userdata/addon_data/flatpak.vacuumtubemod/userData/userstyles/` (enable under **Settings -> Appearance -> Custom CSS**).

## Userscripts

| Script | Description | Install Command |
|---|---|---|
| [`auto-translate-156.js`](userscripts/auto-translate-156.js) | Expands YouTube TV's native Auto-translate caption menu to all 156 YouTube WEB auto-translation target languages via a static `document-start` catalog merge (zero extra network requests or polling). | `mkdir -p /storage/.kodi/userdata/addon_data/flatpak.vacuumtubemod/userData/userscripts && curl -fsSL https://raw.githubusercontent.com/atrugiel69/vacuumtubemod-extras/main/userscripts/auto-translate-156.js -o /storage/.kodi/userdata/addon_data/flatpak.vacuumtubemod/userData/userscripts/auto-translate-156.js` |
| [`captions-management.js`](userscripts/captions-management.js) | Remembers your captions ON/OFF state across videos and restarts, and automatically selects native or auto-translated subtitle tracks based on the video's spoken language via configurable rules (keymap-agnostic). | `mkdir -p /storage/.kodi/userdata/addon_data/flatpak.vacuumtubemod/userData/userscripts && curl -fsSL https://raw.githubusercontent.com/atrugiel69/vacuumtubemod-extras/main/userscripts/captions-management.js -o /storage/.kodi/userdata/addon_data/flatpak.vacuumtubemod/userData/userscripts/captions-management.js` |
| [`friendly-stats.js`](userscripts/friendly-stats.js) | Injects human-readable `Video` (e.g. `AV1 · 4K 60 fps · HDR10 10 bit`) and `Audio` (e.g. `E-AC-3 · 5.1 · 384 kbps`) summary rows into Stats for Nerds and formats the GMT `Date` row into compact local time (`YYYY-MM-DD HH:MM:SS`). | `mkdir -p /storage/.kodi/userdata/addon_data/flatpak.vacuumtubemod/userData/userscripts && curl -fsSL https://raw.githubusercontent.com/atrugiel69/vacuumtubemod-extras/main/userscripts/friendly-stats.js -o /storage/.kodi/userdata/addon_data/flatpak.vacuumtubemod/userData/userscripts/friendly-stats.js` |
| [`kodi-standard-keymap.js`](userscripts/kodi-standard-keymap.js) (`v1.1.0`) | Kodi default `keyboard.xml` playback shortcuts, chapter navigation, playback speed, Stats for Nerds, Audio/Subtitle track pickers, and a user-editable `KEYMAP` block for custom remaps. | `mkdir -p /storage/.kodi/userdata/addon_data/flatpak.vacuumtubemod/userData/userscripts && curl -fsSL https://raw.githubusercontent.com/atrugiel69/vacuumtubemod-extras/main/userscripts/kodi-standard-keymap.js -o /storage/.kodi/userdata/addon_data/flatpak.vacuumtubemod/userData/userscripts/kodi-standard-keymap.js` |
| [`remember-auto-translate.js`](userscripts/remember-auto-translate.js) | Remembers the auto-translation caption language (`tlang`) you last selected in YouTube TV's native Captions menu across videos and restarts, and automatically offers/selects it on subsequent videos. | `mkdir -p /storage/.kodi/userdata/addon_data/flatpak.vacuumtubemod/userData/userscripts && curl -fsSL https://raw.githubusercontent.com/atrugiel69/vacuumtubemod-extras/main/userscripts/remember-auto-translate.js -o /storage/.kodi/userdata/addon_data/flatpak.vacuumtubemod/userData/userscripts/remember-auto-translate.js` |

### `auto-translate-156.js` Reference

Merges the static 156-language YouTube WEB catalog into `playerCaptionsTracklistRenderer.translationLanguages` at `document-start` whenever a video provides caption tracks. Works seamlessly with both YouTube TV's native **Captions -> Auto-translate** menu and `captions-management.js`.

Edit the `CONFIG` block at the top of `auto-translate-156.js` to customize behavior:

| Option | Default | Description |
|---|---|---|
| `sortAlphabetically` | `true` | Sort the merged Auto-translate language list A–Z by display name (`false` keeps YouTube TV's default subset first and appends the remaining languages). |
| `debug` | `false` | Log merged language counts to the console for troubleshooting. |

### `captions-management.js` Reference

Hooks YouTube TV's player caption API directly—works with `kodi-standard-keymap.js`, custom remote keymaps, and the native YouTube TV subtitle controls without assuming specific keybindings.

Edit the `CONFIG` block at the top of `captions-management.js` to customize behavior:

| Option | Default | Description |
|---|---|---|
| `rememberOnOff` | `true` | Persist your last captions ON/OFF toggle in `localStorage` across videos and app restarts (`false` always enables captions when a rule matches). |
| `defaultEnabled` | `false` | Initial captions state on first run before any ON/OFF preference has been saved. |
| `languageRules` | `{ en: ['en'], '*': ['en'] }` | Map of spoken/audio ISO 639-1 language codes to ordered preferred caption languages (`'*'` = fallback for all other spoken languages; `['off']` = keep captions off for that audio language). Uncomment presets such as `de: ['de']`, `fr: ['fr']`, `es: ['es']`, or `it: ['it']` to prefer native-language subtitles for those languages instead of falling back to English. |
| `preferManualOverAuto` | `true` | Prefer manually uploaded subtitles over auto-generated (`ASR`) tracks when both exist for the target language. |
| `allowAutoTranslateFallback` | `true` | Fall back to YouTube auto-translation into your first preferred language when no matching native subtitle track exists. |
| `respectManualOverridePerVideo` | `true` | Keep any manual subtitle track selection or toggle you make during the current video without overwriting it. |

### `friendly-stats.js` Reference

Event-driven via `MutationObserver` (zero polling while Stats for Nerds is closed) and locale-independent. Clones native Stats rows so styling from `stats-panel-style.css` is inherited automatically.

Edit the `CONFIG` block at the top of `friendly-stats.js` to customize behavior:

| Option | Default | Description |
|---|---|---|
| `showVideoRow` | `true` | Show the human-readable `Video` summary row above `Codecs`. |
| `showAudioRow` | `true` | Show the human-readable `Audio` summary row above `Codecs`. |
| `formatLocalDate` | `true` | Replace the verbose GMT `Date` row with compact local time (`YYYY-MM-DD HH:MM:SS`). |
| `videoLabel` / `audioLabel` | `'Video'` / `'Audio'` | Custom labels for the injected summary rows. |

### `kodi-standard-keymap.js` Reference (`v1.1.0`)

> **Non-US keyboards:** Requires `flatpak.vacuumtubemod` `v1.3.2` + `tools.hyprland` `1.1.2` (or newer) so Hyprland inherits Kodi's configured keyboard layout automatically.

| Category | Key(s) | Action |
|---|---|---|
| **Playback** | `Space` / `MediaPlayPause` | Play / Pause |
| | `p` | Play (when paused) |
| | `x` / `MediaStop` | Stop / Back |
| **Seeking** | `f` / `MediaFastForward` / `.` | Seek forward `10s` |
| | `r` / `MediaRewind` / `,` | Seek back `10s` |
| | `'` | Small step back `7s` |
| | `[` / `]` | Big step forward / back `60s` |
| **Chapters** | `PageUp` / `MediaTrackNext` | Next chapter |
| | `PageDown` / `MediaTrackPrevious` | Restart chapter (>3s in) or previous chapter |
| **Speed** | `Alt+Left` / `Alt+Right` | Decrease / increase playback speed |
| **Tracks & OSD** | `t` | Toggle subtitles on / off |
| | `l` | Open Subtitle track picker overlay |
| | `Ctrl+A` | Open Audio track picker overlay |
| | `o` | Toggle Stats for Nerds |
| | `m` | Open YouTube TV player settings (during playback) or VacuumTube Settings (outside playback) |
| | `Alt+S` | Open VacuumTube Settings (anywhere) |
| **Volume** | `+` / `=` / `-` | Volume up / down (`5%` steps) |
| | `F8` | Toggle mute |

Seek intervals, volume step size, and optional toggles (`enableVolumeKeys`, `enableMediaSessionChapters`) can be customized in the `CONFIG` block at the top of `kodi-standard-keymap.js`.

**Custom Keybindings (`v1.1.0`):** Edit the `KEYMAP` block right below `CONFIG` (`global`, `home`, and `playback` sections) to remap any action, bind multiple keys per action (e.g. `['t', '#']`), or set an action to `[]` to disable it. Supports single keys, modifier combos (`'ctrl+a'`, `'alt+right'`), international `AltGr`/shifted symbols, and Kodi key name aliases.

### `remember-auto-translate.js` Reference

Captures the `tlang` parameter from outgoing `timedtext` requests (and player caption selections) into `localStorage`, then injects and selects that language on subsequent videos at `document-start` with zero polling. Pairs well with `auto-translate-156.js`.

> **Note:** If you already use `captions-management.js` with explicit `languageRules`, avoid enabling both scripts at the same time so they do not compete over the same caption track.

Edit the `CONFIG` block at the top of `remember-auto-translate.js` to customize behavior:

| Option | Default | Description |
|---|---|---|
| `applyViaPlayerApi` | `true` | Reinforce the remembered language via the player caption API whenever captions are active (covers cases where YouTube TV ignores `defaultCaptionTrackIndex`). Never forces captions ON when they are OFF. |
| `preferNativeMatch` | `true` | Prefer a native subtitle track in your remembered language when the video already provides one instead of auto-translating into the same language. |
| `respectManualOverridePerVideo` | `true` | Keep any manual caption track change you make during the current video without overwriting it. |
| `debug` | `false` | Log decisions to the console for troubleshooting. |

## Userstyles

| Style | Description | Install Command |
|---|---|---|
| [`stats-panel-style.css`](userstyles/stats-panel-style.css) | Restyles YouTube TV's Stats for Nerds overlay with configurable corner placement, compact font size, background opacity, and panel/label width via `:root` CSS variables. | `mkdir -p /storage/.kodi/userdata/addon_data/flatpak.vacuumtubemod/userData/userstyles && curl -fsSL https://raw.githubusercontent.com/atrugiel69/vacuumtubemod-extras/main/userstyles/stats-panel-style.css -o /storage/.kodi/userdata/addon_data/flatpak.vacuumtubemod/userData/userstyles/stats-panel-style.css` |
| [`subtitle-styling.css`](userstyles/subtitle-styling.css) | Restyles YouTube TV subtitles with configurable font, weight, text/stroke color and opacity, transparent background, scale, horizontal alignment, and vertical offset via `:root` CSS variables. | `mkdir -p /storage/.kodi/userdata/addon_data/flatpak.vacuumtubemod/userData/userstyles && curl -fsSL https://raw.githubusercontent.com/atrugiel69/vacuumtubemod-extras/main/userstyles/subtitle-styling.css -o /storage/.kodi/userdata/addon_data/flatpak.vacuumtubemod/userData/userstyles/subtitle-styling.css` |

## Credits

Thanks to **hcliec001** and **frodo19** from LibreELEC forums for many ideas and suggestions.
