# NFC Integration Implementation Plan

> **For agentic workers:** Use parallel scoped implementation and review. Preserve all existing work; do not stage or commit unrelated edits.

**Goal:** Integrate the discovered NFC workflows into RemoteControl with one transport system and local configuration.

**Architecture:** Reuse ConnectionManager, RemoteClient, receiver sessions, app catalogs and native launchers. Add an NFC domain/editor/local store, a transport-free native reader and minimal receiver protocol additions.

**Tech Stack:** Existing Expo/React Native/TypeScript, AsyncStorage JSON, Kotlin/Swift Expo modules and Swift receiver.

**Spec:** `instr.md`, mapped in `docs/NFC_INTEGRATION.md`.

## Global constraints

- Wi-Fi remains primary; Bluetooth fallback and one authenticated session stay centralized.
- No second server, connection manager, discovery or retry engine.
- No SQL or backend requests for Connection Settings.
- Preserve existing controls, gestures, pairing and `lock` action semantics.
- Do not replay uncertain side effects. No credential or payload logging.

## Tasks

- [x] Inspect relevant code in all three projects and document architecture mapping.
- [x] Run existing JavaScript/type baseline before edits.
- [x] Port pure NFC mapping/editor behavior and versioned local JSON storage with corruption/migration tests.
- [x] Add native NFC serial reader and one-shot cold handoff without networking.
- [x] Add authenticated receiver status and unlock-only command with protocol/native tests.
- [x] Adapt NFC actions to existing RemoteClient, sequential batch handling and explicit unknown-delivery recovery.
- [x] Add NFC Transmitter/Receiver UI with tag CRUD, scanning, app suggestions, profiles and JSON transfer.
- [x] Validate type/protocol tests, JavaScript/Swift integration, Android native compilation and web export; fix regressions.
- [x] Review integrated changes and document exact results and device-only limitations in `docs/NFC_VERIFICATION.md`.
- [ ] Physical NFC/BLE/mobile lifecycle and visual UI acceptance. Computer-control session was stopped; no iOS SDK is available. These are explicitly unverified.
