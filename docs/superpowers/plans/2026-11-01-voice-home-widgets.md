# Voice Control and Home Widgets Implementation Plan

> **For agentic workers:** Use focused tasks with tests before implementation, then review the integrated result.

**Goal:** Extend the current RemoteControl mobile app and receiver with safe voice commands and configurable Home controls.

**Architecture:** Speech becomes a validated, structured `voice_command` within the existing `system_action` protocol. The shared ConnectionManager, authenticated Wi-Fi/Bluetooth session, completion tracking, and receiver deduplication remain the only remote-command path. Home preferences extend the existing AsyncStorage settings object.

**Tech Stack:** Existing Expo/React Native/TypeScript, local Expo native modules, Android SpeechRecognizer, Apple Speech/AVFoundation, Swift receiver.

**Spec:** User attachment `Pasted text.txt` supplied November 1, 2026; discovery and implementation design presented in chat before code changes.

## Constraints and discovery

- Preserve the extensive uncommitted changes in this checkout and do not commit them.
- Do not build, install, or sync the phone app. Native speech needs a future native build and physical acceptance.
- The existing Sound & Light panel adjusts Mac volume and display brightness. There is no smart-light backend.
- The existing `lock` action toggles lock/unlock using Mac credentials. Voice must never call that toggle. Voice LOCK never retrieves credentials; the later explicit UNLOCK request uses only the receiver's existing unlock-only path and Mac-local credentials.
- Existing NFC stays mounted independently of navigation. Hiding its Home entry must not disable saved NFC behavior.
- Existing hello messages allow twenty capabilities; use only two additional capabilities, `voice_commands` and `audio_state`.
- YouTube uses encoded search-result URLs, with honest search-navigation feedback. Automatic video selection is outside this implementation without a configured search provider.

## Tasks

### 1. Extend the existing protocol and request completion

Files: `shared/protocol-manifest.json`, generated constants, `shared/protocol.ts`, `transmitter/networking/{RemoteClient,ConnectionManager,types}.ts` and protocol/network tests.

- [x] Add rejecting tests for cross-intent parameters, shell fields, malformed values, and changed request IDs/parameters.
- [x] Add `VoiceCommandRequest`: OPEN_APP(appName), OPEN_YOUTUBE_VIDEO(query), OPEN_YOUTUBE_MUSIC(query), KEYBOARD_SHORTCUT(direction), MEDIA_PLAY_PAUSE, LOCK.
- [x] Send through `performSystemAction('voice_command', id, command)` with capability gating and existing reconnect reconciliation.
- [x] Add audio_status/audio_mute_toggle/audio_volume_up/audio_volume_down; only these new action replies may contain paired volume/muted state.
- [x] Generate constants, verify protocol parity, and run targeted protocol and transport tests.

### 2. Receiver execution

Files: receiver protocol/session/input/native-input/catalog/lock modules and their tests.

- [x] Validate and fingerprint every voice parameter, redact search/application text in logs.
- [x] Resolve apps conservatively from the installed catalog and launch through the existing NSWorkspace path; reject ambiguity or missing apps.
- [x] Build YouTube search URLs with URLComponents and reuse existing URL opening.
- [x] Reuse balanced keyboard emission for Control+arrows and Space.
- [x] Add lock-only behavior and prove credentials are never read, including already-locked state.
- [x] Add real audio status/mute/adjustments, reporting unsupported devices instead of invented levels.
- [x] Run receiver tests with injected native side effects.

### 3. Voice interpretation and lifecycle

Files: `transmitter/voice/{CommandInterpreter,VoiceController,SpeechRecognizer}.ts`, tests, `components/VoiceControlPanel.tsx`.

- [x] Test all requested phrase variations plus negations, compound commands, ambiguity, untrusted text, and bounded inputs.
- [x] Use an ordered registry returning a structured command, clarification choices, or a non-executing response. No natural-language text reaches shell execution.
- [x] Permit only one recognition/execution cycle. Cancel listening on background, tab exit, or unmount and ignore stale callbacks.
- [x] Keep transcript/action/error visible on disconnect; never replay an uncertain command automatically.
- [x] Present idle/listening/processing/recognized/executing/success/failed/disconnected states and explicit clarification buttons.

### 4. Platform speech bridge

Files: `transmitter/modules/speech-recognizer/`, `transmitter/plugins/withSpeechRecognizer.js`, `app.config.ts`.

- [x] Use a local Expo module, matching existing NFC/Bluetooth module layout; add no third-party speech dependency.
- [x] Request microphone/speech access only on mic press. Android operations run on main thread; recognizers are destroyed after cancellation/completion.
- [x] Prefer Android on-device recognition where available and disclose platform-service fallback. iOS requests speech authorization and uses SFSpeechRecognizer/AVAudioEngine.
- [x] Add Android manifest permission/service query and iOS usage strings through a tested config plugin.
- [x] Web/Expo Go show native speech unavailable, while typed commands support accessible interpretation testing.

### 5. Home and Sound & Light

Files: `transmitter/App.tsx`, Home component, SettingsScreen, settings service/tests, SoundLightPanel/audio controller tests.

- [x] Add a lightweight Home mode using existing controllers and navigation.
- [x] Persist strict booleans for voiceControl/lightsSound/nfc within `remote-mac.settings.v1`; test legacy migration and restart persistence.
- [x] Add visibility switches; recover safely if the selected optional mode becomes hidden.
- [x] Extend existing circular sound/display controls with volume buttons, current level, mute, and Space play/pause.
- [x] Label display brightness distinctly and show the smart-light integration requirement.

### 6. Integrated verification and report

- [x] Run protocol generation check, TypeScript, all existing Vitest and Swift tests plus receiver script checks.
- [x] Exercise browser UI where available, noting that it cannot prove native speech or physical Bluetooth.
- [x] Review changed modules and document commands, dependencies, tests, physical acceptance steps, and limitations.

## Completion evidence

Implemented locally and reviewed. `npm run check` passed 981 TypeScript tests, 176 Swift tests, protocol/type checks, and receiver script checks; the loopback integration suite passed 18 tests. Web export passed and partial visible UI checks were completed. Native phone builds/install/sync and physical acceptance were intentionally not performed under the standing user preference. Detailed evidence and limitations are in `docs/VOICE_AND_HOME_WIDGETS.md`.

## Follow-up: installed YouTube apps and both Home surfaces

The user reported that searches opened a guest browser session and clarified that the supplied microphone and dial should appear **both** on the in-app Home page and on the Android launcher. The existing no-phone-build/install/sync preference remains in effect.

- [x] Route voice video/music searches through the installed Chrome app launcher and registered profile; reject missing/Guest profiles without browser fallback.
- [x] Embed the actual microphone card and full circular dial on Home, retaining the existing visibility preferences and full-page controls.
- [x] Add two Android RemoteViews providers and Settings pin requests with truthful launcher confirmation status.
- [x] Launch one foreground speech session from a trusted, one-use private widget activity; preserve hidden-card preferences and reject arbitrary deep-link activation.
- [x] Run launcher audio/brightness buttons through a bounded native task and the existing shared connection/ownership leases, with no action replay and no invented state.
- [x] Review lifecycle, duplicate-action handling, permission failures, fresh/stale state, and hidden-widget navigation.
- [x] Run local tests/type checks, receiver integration tests, and web export; report native SDK/device acceptance separately.

This initial launcher version preserved the circular appearance and used tap buttons because Android RemoteViews do not provide circular dragging. The compact revision below replaces the launcher circle with a strip. The full in-app control retains its gesture. No lighting backend or new network stack is introduced.

## Follow-up: compact widgets, background voice, and unlock

The user requested an icon-sized Voice widget, no app opening when tapped, the smallest useful Sound / Light controls, and a fix for the rejected “unlock” command.

- [x] Request a resizable 1×1 Voice widget and a 2×1 Sound / Light strip with responsive expanded controls.
- [x] Replace the app-opening Activity route with a private microphone foreground service started directly by the widget PendingIntent; request permission only from the explicit Settings button.
- [x] Bound capture to 20 seconds and task lifetime to 90 seconds; support cancellation and one final transcript, release recording before command execution, and share microphone ownership with in-app speech.
- [x] Reuse the existing interpreter, protocol, shared connection, completion tracking, and native transport leases; reject stale/canceled work before dispatch and selection changes before applying saved configuration.
- [x] Add parameter-free UNLOCK to both protocol validators and the interpreter; call the existing Mac-local unlock-only path, preserving lock-only credential isolation.
- [x] Test already-unlocked no-op, missing credential setup, malformed intent fields, task cancellation/target races, and compact presentation policies.
- [x] Finish integrated checks and update the Mac receiver. No phone SDK build, install, or sync.

The revision passed 1,088 Vitest tests, 183 Swift tests, 18 integration tests (after an isolated retry of a failed concurrent Swift build), protocol/type checks, receiver script checks, web export, three standalone Kotlin/JVM test programs, and source/resource parsing. The signed receiver is running with the new intents; its final live check reports Accessibility permission granted. Phone compilation, installation, and physical acceptance remain outside this revision under the standing user preference.
