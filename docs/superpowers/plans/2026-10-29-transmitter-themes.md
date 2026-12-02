# Transmitter Themes Implementation Plan

**Goal:** Implement all ten approved themes with persistent selection in a separate Settings tab.

**Architecture:** A typed catalog supplies a controlled React context. The existing settings record stores the selected ID. Components consume memoized themed styles without remounting networking or input controllers.

**Tech stack:** Existing Expo, React Native, AsyncStorage, Vitest; no new dependencies.

**Approved design:** The ten in-conversation previews and the user's explicit request to implement them, preserving labels.

## Constraints

- Names: Minimalist Dark, Minimalist Light, Mechanical, Iron Man–JARVIS, Venom–Carnage, Joker, Black & Red, Graphite & Ice, Warm Ceramic, Midnight Signal.
- Preserve real control, connection, gesture and NFC behavior.
- Selection updates presentation immediately and survives restart without reconnecting or restarting gestures.
- Old/invalid saved IDs fall back to Graphite & Ice.
- Preserve existing staged work. No native build, installation, or phone sync.

## Tasks

- [x] Add the typed catalog, React theme context, picker, and tested settings persistence.
- [x] Migrate all secondary controls, dialogs, gesture screens, keyboard, sound/light, and NFC to reactive colors and shapes.
- [x] Implement native touchpad artwork matching the approved previews, with no decorative hit targets.
- [x] Add Settings navigation in App.tsx and move SettingsScreen into the tab, with a pure appearance update handler.
- [x] Verify TypeScript, JavaScript tests, all ten web-rendered themes, narrow layouts, settings navigation, and persistence after reload.
- [x] Review changes and document the physical-device verification boundary.

Verification details and remaining device checks are recorded in `docs/THEMES.md`.
