# NFC integration verification — 2026-10-29

Implementation is in this `RemoteControl combined` checkout. Source `nfcport` and `testServer` projects were inspected and left unchanged. No existing work was reset, staged or committed.

## Passing checks

| Check | Result |
| --- | --- |
| `npm run protocol:check` | Generated TypeScript/Swift constants match the manifest |
| `npm run typecheck` | Passed |
| `npm test` | 43 files, 748 tests passed (includes 4 NFC plugin tests) |
| `npm run export:web --workspace transmitter` | Production web bundle exported successfully |
| `bash receiver/scripts/test.sh --scratch-path /tmp/remote-mac-nfc-receiver-build` | 158 tests in 20 Swift suites passed on October 28; receiver unchanged by the background NFC change |
| `REMOTE_MAC_TEST_HARNESS=/tmp/remote-mac-nfc-receiver-build/debug/ReceiverIntegrationHarness node --test scripts/integration.test.mjs` | 18 loopback WebSocket tests passed on October 28; receiver unchanged |
| Android native tests and full app Kotlin/manifest checks | 296 tests passed: NFC 20, gestures 273, BLE 3; app compilation and manifest merge passed |
| Bundled Android release APK | Built successfully for arm64; production APK uses release minification |
| Connected Android A024 headless smoke tests | Both passed in an isolated QA package: cold unknown scan and saved Mac action with deliberately missing receiver settings; no Activity created |
| iOS native module | Autolinking, entitlements/config introspection and Swift syntax parse passed |
| `git diff --check` | Passed |

The copied receiver `.build` cache contained paths from the original checkout. Swift checks used a fresh scratch directory without removing or changing that old cache.

Current JavaScript and web evidence: `/tmp/remote-mac-background-nfc-vitest.log` and `/tmp/remote-mac-background-nfc-web.log`. Native JUnit XML is under each local module's `android/build/test-results/testDebugUnitTest/`. Previous integration Swift evidence: `/tmp/remote-mac-nfc-final-swift.log`.

## Android device evidence

The connected A024 phone ran two separate cold-start instrumentation tests against a bundled `com.remotemac.transmitter.nfcqa` build. Both started ReactHost, executed the real registered JavaScript task, received its completion callback, and asserted that no Activity was created. The second test loaded a saved Mac URL action with deliberately empty Wi-Fi settings, then verified native gesture and BLE lease acquisition/release before the expected missing-receiver failure. It contacted no Mac and executed no real Mac action.

Logs: `/tmp/remote-mac-nfc-headless-smoke.log` and `/tmp/remote-mac-nfc-headless-lease-smoke.log`. Repeatable source and setup are in `transmitter/modules/nfc-reader/testing/`. The disposable QA build disabled minification because release shrinking removed an AndroidJUnitRunner tracing dependency; the production APK remains minified. These tests establish headless startup and native ownership cleanup, not physical NFC radio delivery or YouTube playback.

Production artifact: `.build/nfc-background/RemoteMac-background-nfc.apk`. The QA package is separate from the user's existing app and is removed after verification.

Final production build restored the normal application ID and minification, and excludes instrumentation classes from its DEX. APK SHA-256: `34c58d97b0c16d1c357d673c5b2d12fbc6a0360554b5962eaba2501b055a5a22`. Both QA packages were removed. A fresh pull of the original installed APK matched the backup byte for byte.

## Behavior exercised by automated checks

- Existing controls and protocol regression suite remains green (baseline was 603 JavaScript tests).
- Healthy Wi-Fi, Bluetooth fallback, return to Wi-Fi, both transports unavailable, and uncertain acknowledgement recovery through the same ConnectionManager.
- A lost acknowledgement is recovered through status queries without a second `system_action` execution.
- Changing destination closes the old session. Batch receiver identity survives asynchronous app lookup and phone-action pauses. An unrelated saved Wi-Fi address does not authorize a Bluetooth Mac.
- Unlock-only remains distinct from the existing lock/unlock toggle. Health/status queries work after authentication without Accessibility.
- Local JSON defaults, corrupt backup/recovery, version protection, immutable snapshots, serialized writes and restart persistence. NFC connection profiles and configuration contain no SQL/API calls.
- Legacy tag schemas, unknown fields, app lookup, HTTP-only triggers, exact YouTube media validation, action ordering, per-action failure continuation and explicit uncertain-delivery recovery.
- Native serial normalization, held-tag suppression beyond connection waits, manual-read/editor handoff, stale removal callbacks, process restoration policy, latest-only startup handoff and plugin idempotence.
- A saved YouTube action sends `open_url` through the shared Mac client without calling a phone URL/app launcher.
- Shared foreground/headless connection ownership, mounting/unmounting the UI during a task, bounded native gesture/BLE leases, and already-bonded background BLE eligibility.
- Background task duplicate/busy/stale rejection, no retry, cancellation during connection/catalog lookup, late lease cleanup and absolute deadlines even if JS timers are delayed.
- Merged Android manifest routes all three NFC intent actions to `NfcDispatchActivity`, with no NFC filter remaining on MainActivity; the background service is private.

## Acceptance still requiring devices or UI access

- Physical NFC tag reads/removal/re-tap, OS NFC cold dispatch/process death, and phone-app-to-Mac continuation.
- Physical Bluetooth pairing/radio loss, real Wi-Fi interruption/recovery and peer-device transport evidence.
- Real Mac app launch, playback and locked-screen unlock through an NFC tap. Receiver tests use controlled input sinks; they do not establish those side effects.
- Full iOS build and device NFC sessions: this host has no iOS SDK.
- Visual UI review: browser automation host was unavailable and the subsequent native computer-control session was stopped. UI automation was not retried after that stop. A successful web export does not establish visual correctness.

The existing phone installation had a different signing certificate from the local build during background NFC verification. Its APK was backed up to `/tmp/remote-mac-before-background-nfc.apk`; that installation and its app data were preserved. Updating it requires the original signing key or the existing EAS signing configuration. No running Mac receiver was replaced during that background NFC verification.

## Receiver sync correction — October 29

The VS Code receiver sync initially failed because the copied SwiftPM cache contained PCH files compiled under the original `RemoteControl/receiver` path. `receiver/scripts/swift.sh` now selects a scratch directory under `.build/locations/` using the physical checkout path. Production packaging, native tests, and the integration runner share this wrapper; existing caches remain intact.

The real release build and `npm run sync:receiver` both passed. Sync gracefully replaced the verified older receiver on port 9876 with this checkout's `dist/Remote Mac Control.app`. A read-only WebSocket hello from the new process advertised `unlock`, `nfc_actions`, and `receiver_status`. The rebuilt app initially reported `permission: false`; the final live check confirmed `permission: true` and `unlock` support. Accessibility is enabled for the running receiver.

Five build-script regression tests and eight receiver-selection tests passed. The native test wrapper also passed all 158 tests in 20 suites using the fresh checkout cache, and `npm run test:integration` passed all 18 loopback tests. Logs: `/tmp/remote-mac-receiver-cache-build.log`, `/tmp/remote-mac-receiver-sync-fixed.log`, `/tmp/remote-mac-receiver-cache-tests.log`, and `/tmp/remote-mac-receiver-cache-integration.log`. No real lock/unlock action was sent during these checks.

## Main implementation files

- `transmitter/nfc/NfcScreen.tsx`, `NfcActionEditor.tsx`: tag scanning and actions directly under NFC, with no Transmitter/Receiver switcher or Receiver pane.
- `transmitter/nfc/localConfig.ts`, `tag-routing.ts`, `mapping-editor.ts`, `mapping-file-io.ts`: local JSON and migration/editor behavior.
- `transmitter/nfc/NfcController.ts`, `action-execution.ts`, `useNfc.ts`: ordered actions, shared receiver adaptation and scanner lifecycle.
- `transmitter/nfc/BackgroundNfcTask.ts`, `background.ts`, `NfcBatchGate.ts`: bounded headless execution and admission shared with the foreground controls.
- `transmitter/services/SharedConnectionRuntime.ts`, `sharedConnection.ts`: one ConnectionManager for visible controls and background NFC.
- `transmitter/modules/nfc-reader/`, `transmitter/plugins/withNfcReader.js`: native serial scanning and launch handoff; no network stack.
- `transmitter/networking/ConnectionManager.ts`, `RemoteClient.ts`: shared status queries, verified receiver address association and safe destination changes.
- `shared/protocol-manifest.json`, `shared/protocol.ts`, receiver `Protocol`, `Session`, `ReceiverRuntimeStatus`, `ScreenLockController`, `ReceiverWindow`: additive receiver protocol and native UI integration.

Architecture, source-to-target mapping, dependencies and intentional workflow adaptations are in [NFC_INTEGRATION.md](NFC_INTEGRATION.md).
