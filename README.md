# VacuumTube Mod Extras

Optional community **Userscripts** (`.js`) and **Userstyles** (`.css`) for [VacuumTube Mod for LibreELEC](https://github.com/atrugiel69/vacuumtubemod).

## Quick Install (LibreELEC SSH)

- **Userscripts** go in `/storage/.kodi/userdata/addon_data/flatpak.vacuumtubemod/userData/userscripts/` (enable under **Settings -> Advanced -> Custom JS**, then click **Reload to apply changes**).
- **Userstyles** go in `/storage/.kodi/userdata/addon_data/flatpak.vacuumtubemod/userData/userstyles/` (enable under **Settings -> Appearance -> Custom CSS**).

## Userscripts

| Script | Description | Install Command |
|---|---|---|
| [`kodi-standard-keymap.js`](userscripts/kodi-standard-keymap.js) | Kodi default `keyboard.xml` playback shortcuts, chapter navigation, playback speed, Stats for Nerds, and Audio/Subtitle track pickers for YouTube TV. | `mkdir -p /storage/.kodi/userdata/addon_data/flatpak.vacuumtubemod/userData/userscripts && curl -fsSL https://raw.githubusercontent.com/atrugiel69/vacuumtubemod-extras/main/userscripts/kodi-standard-keymap.js -o /storage/.kodi/userdata/addon_data/flatpak.vacuumtubemod/userData/userscripts/kodi-standard-keymap.js` |

### `kodi-standard-keymap.js` Reference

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

## Userstyles

| Style | Description | Install Command |
|---|---|---|
| [`stats-panel-style.css`](userstyles/stats-panel-style.css) | Restyles YouTube TV's Stats for Nerds overlay with configurable corner placement, compact font size, background opacity, and panel/label width via `:root` CSS variables. | `mkdir -p /storage/.kodi/userdata/addon_data/flatpak.vacuumtubemod/userData/userstyles && curl -fsSL https://raw.githubusercontent.com/atrugiel69/vacuumtubemod-extras/main/userstyles/stats-panel-style.css -o /storage/.kodi/userdata/addon_data/flatpak.vacuumtubemod/userData/userstyles/stats-panel-style.css` |
| [`subtitle-styling.css`](userstyles/subtitle-styling.css) | Restyles YouTube TV subtitles with configurable font, weight, text/stroke color and opacity, transparent background, scale, horizontal alignment, and vertical offset via `:root` CSS variables. | `mkdir -p /storage/.kodi/userdata/addon_data/flatpak.vacuumtubemod/userData/userstyles && curl -fsSL https://raw.githubusercontent.com/atrugiel69/vacuumtubemod-extras/main/userstyles/subtitle-styling.css -o /storage/.kodi/userdata/addon_data/flatpak.vacuumtubemod/userData/userstyles/subtitle-styling.css` |
