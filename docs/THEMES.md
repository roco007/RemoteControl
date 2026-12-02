# Transmitter themes

Open **Settings → Appearance**, then tap a theme. The selection applies immediately throughout the transmitter and is saved on the device. The selected card has a checkmark. Settings also retains connection, pairing, trackpad and feedback controls.

The names match the approved previews, with the app's original dark teal and lime appearance available as **OG**:

| Name | Stored ID |
| --- | --- |
| OG | `og` |
| Minimalist Dark | `minimaldark` |
| Minimalist Light | `minimal` |
| Mechanical | `mechanical` |
| Iron Man–JARVIS | `jarvis` |
| Venom–Carnage | `symbiote` |
| Joker | `joker` |
| Black & Red | `crimson` |
| Graphite & Ice | `graphite` |
| Warm Ceramic | `ceramic` |
| Midnight Signal | `signal` |

`components/themes.ts` defines the catalog, palette, shapes and artwork identity. `components/theme.ts` provides the selected theme through React context. Existing controllers retain their identity when the theme changes. Theme selection saves `themeId` in `remote-mac.settings.v1` and does not reconfigure the transport or motion service. Missing or unsupported stored IDs resolve to Graphite & Ice.

The status bar follows light/dark appearance. The touchpad uses bundled symbiote artwork and native reactor, gear and Joker decorations; decorative layers do not receive touches. Short portrait screens retain scaled artwork, while compact landscape prioritizes controls.

Connection shortcuts open Settings at the connection section. Pairing and accessibility requests open at the relevant pairing section. Android Back from Settings returns to the previous control tab.

## Verification — 2026-10-29

- TypeScript check passed.
- 797 JavaScript tests across 44 files passed, including stored-theme fallback/roundtrip and text contrast checks.
- Expo web export succeeded.
- All ten themes were selected through the real Settings UI and restored correctly after browser reload.
- Verified all six tabs at 390×844 and 320×640, including 110 tab navigation checks, with no browser runtime errors or document-width overflow.
- Visually inspected all ten themes, small-screen settings and keyboard, scaled JARVIS artwork, and loaded Venom–Carnage images.
- Connection shortcut scroll target was verified in the browser.

No Android/iOS binary was built, installed or synced. Physical-device checks remain: Android system Back, native status-bar appearance, gesture hit testing and layout under the device's font scaling settings.

## OG addition — 2026-10-29

OG restores the original palette from the pre-theme source, tilted logo, cursor tile, dotted touchpad and rounded control styling. It appears first in the picker; existing saved selections and the fallback remain unchanged. The picker now contains eleven themes.

TypeScript and 75 focused settings, palette and gesture tests passed. Browser verification confirmed OG selection, persistence after reload and all six tabs at 390×844 and 320×640 without runtime errors or width overflow. Changes remain local; no native binary or phone sync was performed.
