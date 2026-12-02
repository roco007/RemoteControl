# Media navigation and floating disc implementation plan

**Goal:** Play the first YouTube/music result by default, retain explicit search-only commands, select current visible results after scrolling, and provide a real spinning Sound/Light disc outside the Android app.

**Architecture:** Extend the existing structured voice protocol and shared connection. A Mac-local Accessibility adapter reads the installed signed-in YouTube app's current search viewport and acts only on revalidated results. Android's standard RemoteViews remain a launcher entry; the user explicitly chose a real floating custom View with overlay permission for drag gestures.

**Constraints:** Preserve all existing worktree changes; no phone prebuild/build/install/sync. No new transport, account, credential copy, remote-debug browser, or guessed media links. Existing search intents remain compatible. Do not interrupt the user's currently playing video for exploratory tests.

## 1. Interpreter and protocol

Files: shared protocol/fixtures; transmitter voice and background widget tasks; receiver Core voice/protocol; corresponding tests.

- [x] Add regression cases for `play Blinding Lights`, `search Blinding Lights on YouTube Music`, `scroll down`, and `play the 2nd video present on the screen`.
- [x] Add PLAY_YOUTUBE_VIDEO/MUSIC(query), MEDIA_SCROLL(up/down), PLAY_VISIBLE_MEDIA_RESULT(ordinal 1..20). Explicit search uses existing OPEN_YOUTUBE intents; ordinary media requests use PLAY intents.
- [x] Advertise/gate `youtube_navigation` while preserving the 20-capability handshake limit and existing clients. Replace unused informational `unicode`; retain Unicode keyboard behavior.
- [x] Reject unrelated fields, invalid ordinals, compounds, stale targets, and unsupported receiver versions before dispatch.

## 2. Mac navigation

Files: new YouTube navigation controller/Accessibility adapter and selector; NativeInput integration; native unit tests.

- [x] Test fresh viewport ordering, duplicate thumbnail/title links, clipping, excluded navigation/player/ads/non-media items, changed document/window, and absent ordinal.
- [x] Search in the existing installed app/profile; wait for matching results. For play requests select the first eligible result and observe scoped player state.
- [x] Read visible results again for every ordinal command, order top-to-bottom then left-to-right, revalidate before pressing, and fail clearly on unsupported UI rather than guessing.
- [x] Scroll only the active YouTube search viewport. Bound all waiting and preserve completion/unknown-outcome semantics.

## 3. Android floating disc

Files: native control-widgets overlay service/View/gesture policy, manifest/plugin/bridge, Settings, round launcher preview, pure Kotlin tests.

- [x] Test circular arc conversion (64 fine steps/turn), wrapping, reversals, center dead zone, multi-touch/cancellation, and stale callbacks.
- [x] Implement a movable/closable disc with center Sound/Light switch, tick ring, and continuous custom View touch handling.
- [x] Request overlay permission only through Settings. Direct widget tap toggles a private foreground service without opening MainActivity.
- [x] Use `RemoteMacDialOverlaySession {operationId,deadlineAt}`, `setDialReady`, and `onDialAdjustment {operationId,sequence,createdAt,control,steps}`. Emit only after connection readiness; never buffer motion during setup.
- [x] Bound native session to 80 seconds and 30 seconds idle within the existing 90-second transport lease. Common task-ended/complete paths release exact ownership. Voice widget activation closes the overlay first.

## 4. Shared JS dial runtime

Files: `transmitter/widgets/DialOverlayTask.ts`, tests, and background task registration.

- [x] Test active-owner admission, connect-before-ready, cancellation before/after async guards, stale/out-of-order motion, changed receiver, lease cleanup, and invalid step values.
- [x] Acquire the existing exclusive background lease, bind the saved target, subscribe before readiness, and send existing `system_adjust` messages only for fresh events.
- [x] Drop delayed/overlapping motion rather than queue/replay it. Stop on disconnect, target change, other system actions, native close, or the cleanup-reserved deadline.

## 5. Verification and delivery

- [x] Run focused regressions, full protocol/TypeScript/Swift checks, receiver integration sequentially, web export, native host tests and source/resource parsing.
- [x] Inspect actual YouTube app search structure through native computer-use tools; distinguish adapter unit tests from live execution evidence.
- [x] Update the Mac receiver after checks; verify its exact bundle/signature and live capabilities/Accessibility. Keep phone changes uninstalled.
- [x] Document exact command behavior, overlay setup/time limits, and remaining physical acceptance.

## Delivery boundary

Source and host verification are complete; the Mac receiver has been updated and its final live check reports Accessibility permission granted. Phone build/install/sync and physical acceptance remain intentionally outstanding under the standing user preference. See `docs/VOICE_AND_HOME_WIDGETS.md` for exact evidence and remaining device checks.
