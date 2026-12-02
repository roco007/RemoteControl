# Native macOS receiver

This is a standalone Swift/AppKit application. It does not load Node.js, React Native, Expo, or any transmitter code. Runtime support is macOS 13+; building requires Swift 6 and Apple command-line tools. The tests use Swift Testing (the installed framework requires macOS 14+).

From the repository root:

```sh
bash receiver/scripts/test.sh
bash receiver/scripts/package.sh
open "dist/Remote Mac Control.app"
```

Alternatively `npm run receiver` rebuilds and runs the packaged application in the foreground. A menu-bar mouse icon provides the main window, disconnect, and quit commands. Closing the window leaves the receiver running.

Use `npm run sync:receiver` or VS Code's **Receiver: Sync latest code and restart** to update the current checkout's app. Sync builds first, validates the selected port's listener, and gracefully replaces an older Remote Mac receiver on that port. It refuses unrelated listeners and leaves other copies on other ports alone.

Build, packaging, and test scripts share `receiver/scripts/swift.sh`, which selects `receiver/.build/locations/<checkout-path-hash>` as SwiftPM's scratch directory. The physical checkout path determines the cache, so a copied or renamed project never reuses PCH files compiled for its old location. Old caches remain untouched. Explicit test `--scratch-path` arguments still work.

`npm run test:receiver-scripts` checks cache isolation, paths containing spaces, override handling, and receiver selection for sync. Its fixtures never stop real apps.

The bundle is signed ad hoc by default. Set `REMOTE_MAC_SIGNING_IDENTITY` to your Developer ID identity for a distributable signature; notarization is a separate release step. Move the bundle to a stable location such as `/Applications` before enabling Accessibility. Replacing an ad-hoc-signed binary can invalidate a previous Accessibility grant; remove/re-add the app if macOS stops recognizing it after a rebuild.

## Permissions

Enable **Remote Mac Control** in **System Settings → Privacy & Security → Accessibility**. The receiver checks permission continuously, reports its status to the phone, and releases held input when permission is lost. Its Settings button opens that pane; the application never changes permission itself. Modern macOS can also request **Local Network** access. Permit the receiver and allow incoming local-network connections if the firewall prompts. Input Monitoring and Screen Recording are not required by this implementation.

Allow **Bluetooth** when macOS requests it. The receiver advertises a Bluetooth Low Energy service while it runs; its window shows Wi-Fi and Bluetooth availability independently. Bluetooth can remain available when the Wi-Fi listener cannot start or no local Wi-Fi network is connected. The menu-bar tooltip and connected-phone row identify the active transport.

## Network and security

- Defaults to TCP 9876; override with `REMOTE_MAC_PORT=9877 npm run receiver`.
- Advertises `_remotemac._tcp` using Network.framework Bonjour, with protocol version and persistent server ID in TXT metadata.
- Accepts only private IPv4, IPv6 ULA/link-local, and loopback peers. It never creates router forwarding rules. The source filter also permits private-address VPN peers, so only run on networks you trust.
- Random six-digit pairing codes expire after two minutes and rotate after successful pairing. Five failed attempts within one minute globally impose a one-minute lockout. Valid saved tokens still work while code pairing is locked.
- Each device receives a random 256-bit bearer token. The receiver stores only its SHA-256 hash, device name, ID, and pair time in the login Keychain. Revoke a device from the receiver window to immediately disconnect it and invalidate its token.
- Only one authenticated phone controls input at a time, across Wi-Fi and Bluetooth combined. Both use the same pairing credentials, revocation, Accessibility checks, protocol validation and native input handler. Unauthenticated connections time out after 30 seconds; authenticated clients must send input or ping at least every 20 seconds.
- Every client frame has a strictly increasing sequence, is at most 16 KiB, and passes strict field/value validation. More than 300 messages per second closes the session. At most eight transport connections are accepted.
- Browser WebSocket origins are rejected by default. For deliberate browser development only, launch with an exact allowlist, for example `REMOTE_MAC_ALLOWED_ORIGINS=http://localhost:8081 npm run receiver`. Do not use `*`; it is not interpreted as a wildcard.
- Version 1 uses plaintext `ws://` on the trusted LAN. Pairing prevents unauthenticated control but does not prevent local traffic interception. Do not forward the port, use public/guest Wi-Fi, or treat this as an encrypted remote-access service. TLS belongs at the isolated Network transport boundary in a later protocol version.

## Bluetooth transport

The Mac is a CoreBluetooth peripheral and the native phone app is the central. This is a custom application GATT service, not a Bluetooth HID device; the Mac receiver must be running. Expo Go and a browser cannot connect to this service; build the native mobile app with its Bluetooth module.

| Purpose | UUID |
| --- | --- |
| Service | `9D4B0001-7A8B-4E9A-AF33-6C7D8E9F0010` |
| Phone → Mac, write with response | `9D4B0002-7A8B-4E9A-AF33-6C7D8E9F0010` |
| Mac → phone, notify | `9D4B0003-7A8B-4E9A-AF33-6C7D8E9F0010` |

Writes and notification subscriptions require OS Bluetooth link encryption. OS pairing does not authorize input: the phone must still enter the receiver's six-digit code or present its saved token. No pairing codes or tokens are included in advertisements. The existing protocol `hello` identifies the persistent Mac server ID after subscription.

Both directions carry the unchanged UTF-8 JSON protocol with a four-byte unsigned big-endian length prefix (1–16,384 bytes). Each write or notification may contain part of a frame or several frames. Notification chunks respect each central's maximum update length. The receiver waits for CoreBluetooth's readiness callback when the transmit queue fills; it never drops a partial frame and resumes it later out of order. An incomplete header/body has an absolute five-second deadline. The outgoing queue is capped at 32,768 bytes and two seconds of age; overflow, timeout, invalid lengths and unsubscribe close the app session and release held input.

CoreBluetooth's peripheral API does not provide a command to forcibly disconnect a central. After closing an app session the receiver rejects further writes from that subscription; the phone must unsubscribe/reconnect. Missing unsubscribe events are covered by the shared heartbeat timeout. Bluetooth tests verify framing, authorization, shared controller ownership and required characteristic encryption flags without starting a Bluetooth radio. Physical iOS/Android discovery, OS pairing prompts, radio loss and end-to-end input need device testing.

## Input semantics

The validated session calls a testable `InputController`, which tracks pressed keys/buttons. The real `NativeInput` sink posts CoreGraphics `CGEvent` mouse movement, button/down/up/click-count, continuous two-axis scrolling, keyboard down/up/repeat, modifier flags, and Unicode events. Relative movement uses the current system cursor and clamps to active displays. Physical key codes use ANSI positions and the current macOS input source; the Unicode composition channel is layout independent.

Pinch messages map to one Command-plus/minus application zoom step. Two-finger horizontal navigation maps to Command-[ / Command-]. Three/four-finger swipes map to Control-arrow system shortcuts (Spaces, Mission Control, App Exposé); those shortcuts must be enabled in macOS and may be customized by the user. These are public native keyboard actions, not undocumented multitouch-event synthesis. Apps that do not support the shortcut may ignore it. There is no synthetic momentum scroll or force touch.

Disconnect, explicit `release_all`, timeout, sleep, revocation, malformed/replayed frames, and permission loss release tracked keys/buttons. Composed Unicode is ignored while a shortcut modifier is held to avoid accidental commands.

Gesture actions can open any app selected from this Mac's installed-app list, or run a saved shell command. The authenticated app catalog scans `/Applications`, `/System/Applications`, and `~/Applications`, includes friendly names and PNG icons, and sends pages within the 16 KB protocol frame limit over Wi-Fi or Bluetooth. App actions retain the exact installed `.app` path and launch through `NSWorkspace`; a removed app returns an error so it can be selected again.

**Run command on Mac** executes the saved command through `/bin/zsh -lc` as the receiver's logged-in user, starting in that user's home directory. It reports the command's exit status; after 20 seconds it stops the shell's foreground process group and reports timeout. Output is discarded and command contents are redacted from logs. The same pairing, Accessibility, single-action guard, and request-ID recovery used by existing system actions apply; repeating an ID with changed parameters is rejected. Ordered gesture lists wait for each reported result, so a timed-out or disconnected acknowledgement is never treated as permission to replay a command.

## Lock/Unlock Mac

The receiver's **NFC Receiver** section uses this same session, transport, and native action pipeline. NFC tags can open Mac apps and URLs, launch installed YouTube web apps, and request unlock-only behavior. The added `unlock` command is a successful no-op when already unlocked; the existing `lock` gesture remains a toggle. Receiver health and Accessibility status use the paired `receiver_status` query. See [NFC receiver integration](../docs/NFC_RECEIVER.md) for the migration map and protocol details.

Any gesture assigned **Lock/Unlock Mac** uses the existing `lock` action (Left and Triple shake are its defaults). The receiver checks the current console session state for every request: it sends Control-Command-Q when unlocked, or attempts the configured password sequence when locked. Existing saved gesture mappings work unchanged over Wi-Fi, Bluetooth, and Android background Wi-Fi control.

In the receiver window, enter and save your **Mac login password** to enable unlocking. The receiver stores it in the local login Keychain; use the window's clear action to remove it. For a terminal launch, `MAC_UNLOCK_TEXT` supplies an override instead of the saved password. The password is never sent to the phone, included in the protocol, or written to command logs. Saving a password enables an authenticated paired phone to unlock this Mac.

When the display is asleep, the receiver first requests display wake through macOS, waits up to five seconds for an active, awake display, and gives the waking login screen a short settling interval. No password keys are sent before that point. It then uses native Quartz key events: press Space, wait 0.2 seconds, select any existing password-field text with Command-A and replace it with the configured password, wait 0.2 seconds, then press Return. It checks that the session is still locked, the display is awake, and Accessibility remains allowed before typing and submitting. The action guard suppresses overlapping input throughout waking and unlocking. Wake failure stops without password input; passwords are never retried automatically. A full system-sleep notification cancels pending callbacks, and the temporary wake assertion is released on every completion or cancellation. An unknown session state or absent password prevents unlocking. Accessibility must remain enabled.

This supports a locked Mac with its display asleep while the receiver is running. A fully sleeping Mac cannot process the command until it wakes; Wake-on-LAN is not added by this change. This works only while the user is already logged in. It cannot unlock FileVault at boot or perform the first login after a restart. macOS may still reject the entered password or input events; updated gesture clients receive a correlated result based on the observed lock state and remain paused until that outcome is known. After the lock shortcut or password submission, the receiver checks the state immediately and every 50 milliseconds, completing as soon as the transition is observed within the existing one-second confirmation deadline. Validate the complete lock/unlock gesture on your Mac after setup. An ad-hoc rebuild can require macOS Keychain access to be authorized again; re-save through the receiver while the Mac is awake and approve the appropriate system prompt. The saved-password label reports item existence, not a successful protected-data read.

## Diagnostics and tests

Every incoming JSON command produces one structured log line containing the receive time, session/device ID, command type and fields (including keys, modifiers, mouse deltas, and sequence), and result. `dispatched` means the command reached the input handler; it does not confirm that macOS or the target app acted on it. Rejected commands include a result such as `permission_required` or `replayed_message`. Invalid or rate-limited payloads log only metadata and the rejection reason, never the raw payload.

Logs appear immediately in the terminal when running `npm run receiver`. For an app opened from Finder, watch the same logs in Console.app (subsystem `com.remotemac.receiver`, category `commands`, with Info messages enabled), or run:

```sh
/usr/bin/log stream --level info --style compact --predicate 'subsystem == "com.remotemac.receiver" AND category == "commands"'
```

Pairing codes, authentication tokens, composed `keyboard_text` content, and shell command contents are redacted; composed text and commands include their UTF-16 lengths. Individual physical key names and modifiers are included. WebSocket control frames and transport rejections before JSON command handling are outside this command log.

```sh
"dist/Remote Mac Control.app/Contents/MacOS/RemoteMacReceiver" --diagnostics
"dist/Remote Mac Control.app/Contents/MacOS/RemoteMacReceiver" --verify-input
bash receiver/scripts/test.sh
```

Diagnostics reports permission, network addresses, default port, Bonjour service and protocol version without starting a listener. Tests use an in-memory trust store and recording input sink; they never post input or modify the Keychain. The test wrapper handles the standalone command-line toolchain's missing XCTest and incomplete Swift Testing Foundation overlay. A full Xcode toolchain uses the regular `swift test` path.

For the optional native app/command smoke check, run `REMOTE_MAC_ACTION_SMOKE=1 bash receiver/scripts/test.sh --filter ApplicationCommandTests` from the repository root. It lists real installed apps/icons, runs `/usr/bin/true`, opens Calculator, verifies its running process, and closes Calculator only if this check launched it. The ordinary suite runs isolated command exit/timeout tests and temporary fake-bundle discovery without opening apps.

`--verify-input` explicitly tests real native input in its own focused text field: eight-pixel cursor movement and restoration, Unicode insertion, Backspace, and Command-A. It starts no listener and touches no credentials. Results are printed as JSON. It aborts on focus loss and posts no events if permission is missing. Run it while you are not using the mouse/keyboard. A CLI check does not grant permission to the separately opened app. Physical Caps Lock changes are reconciled before remote key events; the phone's Caps indicator reflects its own toggle, not a two-way hardware state display.

For browser integration tests only, the harness below accepts an exact preview origin via `REMOTE_MAC_TEST_ORIGIN=http://localhost:8084`.

`ReceiverIntegrationHarness` is a test-only executable, never bundled in the production app. Run `npm run test:integration` to build and exercise it using the same checkout-specific cache. For manual use, build with `bash receiver/scripts/swift.sh build --product ReceiverIntegrationHarness`, obtain its directory with `bash receiver/scripts/swift.sh build --show-bin-path`, then run that directory's `ReceiverIntegrationHarness /absolute/new/state.json`. It binds **127.0.0.1 only** on an OS-selected port with actual Network.framework WebSocket transport, in-memory credentials and a recording sink. It writes a private mode-0600 state file containing port, temporary code, permission, session and recorded actions. `SIGUSR1` toggles test permission, `SIGUSR2` revokes test devices, and `SIGTERM` cleans up the file. It neither advertises Bonjour nor posts native events. This harness verifies transport/session behavior, not physical-device reachability or actual OS input delivery.

### YouTube URL routing

`open_url` routes supported YouTube and YouTube Music media links and search results into their respective installed Chrome web apps, using the registered Chrome profile and the full target URL. Voice commands use this same launcher after resolving their target. It discovers app IDs from the installed bundle metadata and Chrome Local State, prefers the app's last-active installed profile, and rejects Guest/System profiles. Missing app/profile errors do not fall back to the default browser. Other HTTP(S) links keep the normal macOS handler. A successful `open_url` result confirms the launch request, not playback. This runs inside the receiver and does not require the companion `testServer` HTTP service. See [gesture action lists](../docs/GESTURE_ACTION_LISTS.md#youtube-links-on-mac).

Explicit search-only requests and YouTube video searches reuse the selected app window through its verified native search field. The receiver submits the query once and waits for that same window's exact requested URL; it never falls back to closing or launching after a failed search submission. A first search with no existing window launches the registered app. Direct YouTube video URLs retain confirmed-close/replacement routing: close the exact selected window once, confirm its disappearance, then launch the requested replacement once. Direct Music URLs instead use the separately enrolled Music extension to update the exact existing Music app tab. Missing or uncertain bridge state never falls back to closing or relaunching that window. All paths retain the registered profile's saved sign-in session, are serialized, and respect cancellation and deadlines. Search-only commands and subsequent scrolling/visible-result selection keep their existing behavior.

Music voice-play commands first resolve the query through the anonymous `music/get_search_suggestions` endpoint. The Mac fetches and caches the current public Music client version, then extracts the first valid playable video ID from the suggestion sections. It passes `https://music.youtube.com/watch?v=<videoID>` directly through the Music extension's exact-tab navigation path. The extension checks the retained tab/window IDs and expected current Music URL before one update. It never types that URL into search, selects a search result, or clicks Open player page for this path. Success requires the exact native window identity, matching watch URL, and matching playing state; a matching paused player may receive one Play press. A first app launch requires the bridge to confirm that no Music app tabs exist. The resolver does not copy browser cookies or captured authorization headers. Missing, malformed, expired, canceled, or mismatched results fail without choosing another song or replaying navigation. The internal endpoint can change independently of the app; no phone update or API credential is required for this flow.

See [Music extension setup](../docs/YOUTUBE_MUSIC_EXTENSION.md) for the permission review, staging command, explicit native-host installation, Chrome profile selection, ten-minute initial enrollment, and reversible removal. Preparing `dist/youtube-music-extension` does not install it or modify Chrome. Loading the extension in the registered profile is a separate approval step.

Chrome's auxiliary windows stay in the window inventory but cannot be selected or closed. The replacement is identified by its exact requested query or media IDs, so unrelated pages restored by Chrome do not prevent playback. Temporary read failures during shutdown are retried without sending Close or launch twice.
