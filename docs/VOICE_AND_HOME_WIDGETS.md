# Voice Control and configurable Home widgets

The transmitter opens a Home dashboard with the microphone card and circular Sound / Light control directly on the page. Mouse, Keyboard, and Gestures remain available; Settings → Home widgets controls the Voice Control, Lights / Sound, and NFC controls and tabs. Preferences extend `remote-mac.settings.v1` in AsyncStorage. Old settings migrate with all three optional widgets enabled. Settings provides explicit Add / Remove buttons for each optional in-app card. Removing NFC changes navigation only; its existing mounted scanner and saved routines remain intact.

## Android home-screen widgets

Settings also provides **Add Voice icon (1×1)**, **Add Sound & Light icon (1×1)**, and **Add Mouse icon (1×1)** in the phone home-screen section. Android asks the user to confirm placement. A successful pin request means that the launcher accepted the request; it does not mean the user confirmed placement. Launchers without pinning support can use their normal widget picker. These native widgets require an updated Android build; web and iOS do not expose Android launcher pinning.

**Remove phone widgets** lets the user select Voice, Sound / Light, Mouse, Gestures, or all Remote Mac launcher widgets, then confirm removal. The native bridge enumerates only this app's known providers and verifies the remaining registrations after requesting deletion. It keeps the providers available for adding widgets again and preserves saved pairing, gesture settings, and in-app cards. Launcher removal can vary; if a tile remains, touch and hold it and choose Remove. Older native builds show these manual instructions instead of pretending to remove anything. The removal controls require a future updated native build and have not been exercised on the phone yet.

The microphone widget requests **one launcher cell (1×1)** and starts one speech session from its microphone foreground service, without launching Remote Mac's screen. Grant microphone access once using **Settings → Phone Home Screen → Enable microphone for Voice widget**. Missing permission produces feedback without opening the app. While listening, the widget and notification offer cancellation, and Android shows its microphone indicator. Capture ends after recognition, cancellation, failure, or 20 seconds.

The widget uses a direct, private, immutable foreground-service PendingIntent. Android permits microphone services started by widget interaction ([while-in-use exceptions](https://developer.android.com/develop/background-work/services/fgs/restrictions-bg-start#wiu-restrictions)). There is no silent background trigger or automatic listening retry. A bounded native microphone owner prevents overlap with in-app capture.

The Sound / Light widget now requests **one launcher cell (1×1)** and displays a 48dp icon. Tap it to show or hide the same floating disc. It does not open Remote Mac or a rectangular popup panel. Grant **Display over other apps** from the explicit Settings control; returning from Android settings only refreshes permission status. Settings also has Show/Hide buttons. The disc can appear over other apps, as chosen by the user.

The floating control has a round charcoal background, sage center, and tick ring. Touch the disc to connect to the saved Mac; once ready, start a fresh stroke. Spin clockwise to increase volume/brightness and anticlockwise to decrease it; tap the center to switch Sound/Light. Only the separate move handle moves the window, and × closes it. The ring owns a gesture from DOWN until UP/CANCEL, including movement outside its initial bounds. Its window stays clear of system bars; gestures beginning on system bars are still system gestures.

Motion uses the same 64 fine media-key steps per full turn as the in-app control. Motion before readiness, after cancellation, or across readiness changes is discarded. Connection work ends after inactivity or its bounded lifetime; the disc stays visible and idle until another touch reconnects. Closing the disc, Voice activation, overlay permission loss, or removal of its launcher entry ends its operation. The ring reflects motion, not an invented volume/brightness percentage.

The normal Remote Compose launcher disc is no longer rendered. Physical monitoring showed Nothing Launcher intercepting ring strokes; framework and installed-launcher inspection found no supported all-direction containment switch for that surface. See [gesture containment findings](WIDGET_GESTURE_CONTAINMENT.md). The new app-owned window needs a future native build and physical verification; source checks alone do not establish smooth device behavior.

Sound actions and recognized voice commands use bounded JavaScript tasks, the saved connection, and shared Wi-Fi/Bluetooth runtime, then release ownership. Voice reuses the conservative interpreter; ambiguous speech requests a clearer command instead of guessing. There is no separate transport, credential copy, polling connection, or automatic action replay. Open Remote Mac manually to reconnect or clear an uncertain command. Android Force Stop requires reopening the app.

Voice, Sound / Light, and Mouse launcher widgets request one cell and use the same 48dp icon size. The launcher controls actual cell spacing and existing placements; an old large tile may need resizing to 1×1 or removing and adding again after updating.

## Mouse widget

**Settings → Phone Home Screen → Add Mouse icon (1×1)** adds a compact launcher entry. It toggles a floating panel containing the touchpad, one-finger/two-finger hints, the existing Control-arrow row, Left click / ×2 / Right click strip, and four additional plain arrow buttons below the click strip. Move and close affordances sit inside the Touchpad header. Settings also provides Show/Hide controls using the shared overlay permission. Opening Mouse closes the Sound / Light disc and vice versa; the in-app Mouse screen is unchanged.

Touch the pad to connect, then start a fresh gesture once ready. One pad finger moves the pointer; two scroll. A pad tap clicks when the saved tap-to-click setting is enabled. Hold Left or Right click with one finger and move another finger on the pad to drag. ×2 double-clicks. The upper direction row uses the same Control-arrow shortcuts as the in-app Mouse screen. The new bottom row sends only Left, Right, Up, or Down key presses with no modifiers; it clears previous remotely held keys before pressing the arrow. Existing pointer/scroll sensitivities and natural-scroll settings apply.

Each native contact keeps its initial role: a button finger does not become a pad finger, and pad input never moves the panel. Readiness changes, stale input, rotation, cancellation and removal cancel active contacts. Matched button releases do not wait behind motion. A completed short press becomes one balanced click; canceled or expired presses are discarded.

Mouse uses the existing shared connection and protocol. Idle/maximum connection expiry leaves the panel visible until another touch reconnects. Native cancellation retains an eight-second cleanup grace so JS can release held input before its lease. Failed release closes only the same connection; actual radio-loss cleanup depends on the receiver's existing disconnect/heartbeat handling. The new widget requires an authorized native update and physical verification; host tests do not prove real-device drag behavior.

## Lock-screen access

An optional **Lock-screen controls** setting adds notification shortcuts for the first three of your saved Voice, Sound / Light, Mouse and NFC sections. They open a dedicated native panel using the saved Mac connection while leaving the phone's keyguard in place. Hold and drag the panel’s section names to reorder them; a normal tap switches sections. Voice listens only after an explicit microphone tap. This is separate from home-screen pinning and Nothing's built-in lock-screen widgets. See [lock-screen setup and verification limits](LOCK_SCREEN_CONTROLS.md). It requires an updated native app and permission to show the controls notification on the lock screen.

## Commands

| Wording | Action |
| --- | --- |
| Open Chrome; Please open Chrome; Can you open Chrome? | Installed-app lookup, then safe app launch |
| Launch Spotify; Start Visual Studio Code; Open app Obsidian | Explicit app launch |
| Open Interstellar trailer; Open the Interstellar trailer video; Play Interstellar trailer on YouTube; Play bb ki vines latest video | Resolve YouTube search results and play the exact video in the installed YouTube app |
| Play bb ki vines playlist on YouTube | Resolve a YouTube playlist and replace playback in the same YouTube tab |
| Play Blinding Lights; Play the song Blinding Lights; Open the song Blinding Lights; Play Blinding Lights on YouTube Music | Resolve Music's first playable suggestion and open its exact watch URL in the installed Music app |
| Search Interstellar trailer on YouTube; Search Blinding Lights on YouTube Music | Search only; leave results open |
| Scroll down; Scroll up | Scroll the active YouTube/Music search results |
| Play the 2nd video present on the screen; Play the second song | Play that ordinal among eligible results visible now |
| Slide / move / go left, right, up, down | Control + the corresponding arrow |
| Play; Resume; Pause; Pause the music | Resume or pause YouTube Music directly, including in the background |
| Next song; Previous song | Use the current YouTube Music queue |
| Next video; Previous video | Use YouTube's next recommendation or queue item, or its previous playlist item, in the background |
| Volume up; Volume down; Set music volume to 30 percent; Mute music; Unmute music | Control the YouTube Music player's volume and mute state |
| Play the video; Pause the video | Space in the focused Mac application |
| Lock; Lock Mac; Lock my Mac | Lock only; an already-locked Mac stays locked |
| Unlock; Unlock Mac; Unlock my Mac | Unlock only using the Mac receiver's saved local credential; an already-unlocked Mac stays unlocked |

Application names are dynamic. The phone may query the existing installed-app catalog to interpret an unqualified “open …” request. If the target could mean an app, video, or song, the in-app controls offer clarification choices; the launcher widget asks for a clearer command such as “open app,” “open video,” or “play song.” Explicit app requests are resolved again on the Mac against installed applications; missing or ambiguous matches fail. Compound, negated, unknown, overly long, and shell-like requests do not execute.

YouTube commands use the installed **YouTube** or **YouTube Music** Chrome app. The receiver discovers the app and its registered, last-active Chrome profile, preserving that profile's sign-in session. Guest/System profiles are rejected. Missing apps or profiles return an error instead of falling back to an unrelated browser session. Explicit search requests retain the existing search-only behavior. Named YouTube video playback resolves the first eligible search result on the Mac. Visible ordinal selection recaptures the current foreground search viewport, orders eligible results top-to-bottom then left-to-right, deduplicates thumbnail/title links, and revalidates before selecting. Off-screen items, navigation/player links, ads, playlists, albums, artists, and episodes are excluded. If the requested result cannot be established, the command fails rather than choosing another item.

Music playback resolves the query through `music/get_search_suggestions` on the Mac. For ordinary song requests it reads the first valid playable video overlay across the returned suggestion sections and builds `https://music.youtube.com/watch?v=<videoID>`. A query containing the whole-word playlist marker instead selects the first valid `watchPlaylistEndpoint.playlistId` and builds `https://music.youtube.com/watch?list=<playlistID>`; a missing playlist never falls back to a song. The anonymous request uses a current public Music client version; captured cookies, authorization headers, visitor identifiers, and browser credentials are not stored or sent. The receiver passes that watch URL directly to the installed Music app through the separately installed [Music extension](YOUTUBE_MUSIC_EXTENSION.md). For an existing Music app window, the enrolled extension verifies the exact tab/window and expected current URL, then updates that same tab once. It does not close the window, type the URL into search, or click a search result or an Open player page control. If no Music app tab exists, a first launch is allowed only after the bridge confirms its absence. A missing or mismatched result cannot fall back to another song. This endpoint is internal to YouTube Music; an incompatible response produces a clear failure without an automatic replay.

YouTube video playback uses the anonymous `youtubei/v1/search` endpoint with the WEB client. It scans primary item sections for valid video results, or typed playable playlist results when the query requests a playlist. It builds `https://www.youtube.com/watch?v=<videoID>` or, for a playlist, `https://www.youtube.com/watch?v=<firstVideoID>&list=<playlistID>`. Playlist confirmation requires both IDs; a missing starting video or direct list-only YouTube URL fails before navigation. Music's list-only playlist URLs remain supported. Array positions are not fixed; ads and unrelated result types are skipped. The supplied browser cookies and authorization headers are not used. The word “latest” remains part of the search query and is not a guarantee of channel identity or upload chronology. YouTube and Music each retain their own app tab through the extension. Explicit searches still open results for manual browsing and visible-result commands.

Playback reporting uses scoped player state. Resolved Music and YouTube playback requires the requested video or playlist identity, retained or newly launched tab/window/document identity, and advancing playback before reporting success. Song-to-playlist, playlist-to-song, and playlist-to-playlist changes all reuse the same background tab. Unconfirmed playback reports failure without another navigation or launch. The visible-result path distinguishes an observed playback state from a playback request. Bare “Play” and “Pause” set the corresponding state in Music's existing player without using Space or changing focus. Next/previous song use its queue; volume commands affect the Music player, independently of Mac master volume. Next/previous video target the existing YouTube player in the background. Previous requires an available preceding playlist item; it does not rewind the current video or use browser history. See [voice player controls](YOUTUBE_MUSIC_EXTENSION.md#voice-player-controls) for examples and update requirements.

Explicit search-only commands reuse the selected window of the installed app. The receiver focuses its verified search field, sets the requested query, submits once, and waits for that same window to show the exact query. Search-only commands leave the results open. If no window exists, it launches one in the registered profile. A failed or uncertain search submission does not fall back to closing the app or opening another window. Direct playback URLs and resolved Music/YouTube voice-play requests use the enrolled extension's existing-tab path. Missing or uncertain bridge state stops navigation rather than reverting to window replacement. All paths share one receiver queue and respect cancellation and deadlines.

## Architecture and security

`VoiceControlPanel → VoiceController → SpeechRecognizer → local command registry → shared protocol validation → ConnectionManager.performSystemAction → existing RemoteClient/transport → ReceiverSession → SystemActionGate → existing native input/app/URL functions`.

No new phone-to-Mac connection, receiver, database, cloud interpreter, or shell execution path was introduced. Wi-Fi remains preferred in Automatic mode and Bluetooth remains its existing fallback. Only structured intent parameters travel to the receiver; microphone audio and full speech transcripts do not. Music's structured song query is sent to YouTube Music for ID resolution.

Voice is an extension of the existing completion-tracked `system_action` message:

```json
{"v":1,"type":"system_action","seq":1,"timestamp":0,"id":"voice-example","action":"voice_command","intent":"OPEN_APP","appName":"Chrome"}
```

`voice_commands` gates the original intents: `OPEN_APP`, `OPEN_YOUTUBE_VIDEO`, `OPEN_YOUTUBE_MUSIC`, `KEYBOARD_SHORTCUT`, `MEDIA_PLAY_PAUSE`, `LOCK`, and `UNLOCK`. The additional `youtube_navigation` capability gates `PLAY_YOUTUBE_VIDEO`, `PLAY_YOUTUBE_MUSIC`, `MEDIA_SCROLL`, `PLAY_VISIBLE_MEDIA_RESULT` (integer ordinal 1–20), `MUSIC_PLAYER_CONTROL`, and `YOUTUBE_PLAYER_CONTROL`. Music controls carry an allowlisted `control` and, only for `set_volume`, an integer `value` from 0 through 100. YouTube controls carry only `control: "next"` or `control: "previous"`. Receivers without these capabilities get an update message before dispatch; older receivers that advertise navigation but lack a player-control intent reject it. The 20-capability handshake is unchanged. Each intent has a strict parameter shape; legacy `command`, `url`, `appId`, password fields, and arbitrary keyboard combinations are rejected. Every voice parameter participates in the existing request fingerprint. Query/application text is redacted in command logs.

Voice LOCK calls `ScreenLockController.lockOnly()` and never accesses stored credentials, the legacy toggle action, or the unlock path. The existing gesture/NFC actions retain their behavior.

Voice UNLOCK calls the existing `ScreenLockController.unlock()` path. Credentials stay on the Mac; the receiver checks the active console session and Accessibility permission and reports the observed result. It never calls the lock/unlock toggle. Missing credentials produce setup instructions without keyboard input. This needs a running receiver in an already logged-in session; it cannot unlock FileVault or perform the first login after reboot.

The in-app UI shows transcription, recognized action, listening/processing/execution state, and the receiver response. In-app listening stops on leaving the screen/backgrounding/cancellation; launcher listening is owned by its foreground service. Low recognition confidence asks the user to repeat. Disconnection retains the transcript and action without replaying it. For a receiver restart or unknown outcome, **Clear uncertain command** clears the existing pending-operation block only after an explicit user press; it never resends the command and tells the user it may already have run.

## Speech recognition and dependencies

The local Expo module uses Android `SpeechRecognizer` and iOS `SFSpeechRecognizer` with `AVAudioEngine`. Microphone and speech permissions are requested on a microphone press, not at app startup. Sessions are bounded and callbacks are tied to a generation/session identifier. On-device speech is preferred where supported; the platform fallback may require internet and send audio to the platform speech service. English (`en-US`) is the initial recognition locale.

No new npm, Swift package, third-party speech, or smart-home dependencies were added. The config plugin provides Android microphone/service-query declarations and iOS usage descriptions. A future native build is required to include the new module. Web/Expo Go show recognition as unavailable and provide a typed-command fallback. See the [native module notes](../transmitter/modules/speech-recognizer/README.md).

## Sound and lights

The existing circular `system_adjust` volume/display-brightness controls remain. Added buttons provide volume up/down, mute/unmute, current volume refresh, and Space play/pause. `audio_state` capability gates the four audio actions `audio_status`, `audio_volume_up`, `audio_volume_down`, and `audio_mute_toggle`; their existing completion result can include paired `volume` (0–100) and `muted` values.

The receiver reads actual CoreAudio default-output state. It confirms changes before reporting success, discards device-change assumptions, and reports unsupported hardware instead of inventing a level. The UI clears stale levels after connection or circular-control changes; Refresh reads again. Hardware with fixed volume or unavailable mute properties can report unavailable. Existing brightness-key limitations still apply to external displays.

There is no smart-light backend. The widget explicitly distinguishes Mac display brightness from smart lights. A future lighting adapter needs the selected device's documented protocol/API, discovery/addressing, credentials where required, and confirmed device state; it should use the existing authenticated receiver/action path when controlling from the Mac. No platform was selected or simulated.

## Important modules

- Mobile voice: `transmitter/voice/{CommandInterpreter,VoiceController,SpeechRecognizer}.ts`, `components/VoiceControlPanel.tsx`.
- Native speech: `transmitter/modules/speech-recognizer/`, `plugins/withSpeechRecognizer.js`, `app.config.ts`.
- Android launcher widgets: `transmitter/modules/control-widgets/`, `plugins/withControlWidgets.js`, `transmitter/widgets/`.
- Home/preferences: `transmitter/App.tsx`, `screens/{HomeScreen,SettingsScreen}.tsx`, `services/{homeWidgets,settings}.ts`.
- Sound: `transmitter/services/AudioController.ts`, `components/SoundLightPanel.tsx`.
- Protocol/transport: `shared/{protocol.ts,protocol-manifest.json,fixtures.json}`, generated constants, `transmitter/networking/{RemoteClient,ConnectionManager,types}.ts`.
- Receiver: `ReceiverCore/{VoiceCommand,Protocol,InputController,SystemActionGate,Session,CommandLog}.swift`, `RemoteMacReceiver/{NativeInput,ApplicationCatalog,ScreenLockController,MacAudioController}.swift`.
- Media navigation: `RemoteMacReceiver/{YouTubeNavigationController,YouTubeAccessibilityAdapter,YouTubeVisibleResults,YouTubeWebAppLauncher}.swift`.
- Floating Mouse: `transmitter/widgets/MouseWidgetTask.ts`, native `FloatingMouseService`, `FloatingMouseView`, `FloatingMouseGesture`, and `FloatingMouseSession`.
- Floating disc: `transmitter/widgets/DialOverlayTask.ts`, native `FloatingDialService`, `FloatingDialView`, `FloatingDialGesture`, and `FloatingDialSession`. Legacy Remote Compose sources remain for regression/reference but are no longer rendered by the widget provider.

## Verification boundary

Automated tests cover phrase variants and ambiguity, strict TS/Swift conformance, command generation, permissions/errors, stale recognition callbacks, one execution at a time, unknown-outcome recovery without replay, dynamic app resolution, lock-only credential isolation, keyboard event reuse, observed audio state, settings migration/persistence, and existing connectivity behavior. A new transport regression covers an uncertain command during Wi-Fi → Bluetooth handoff and recovery without a redundant reconnect.

Run `npm run check`, `npm run test:integration`, and the transmitter web export for repeatable local verification. Receiver integration tests use a loopback recording harness, not live Mac input.

Initial voice/Home implementation verified on November 1, 2026, before the follow-up launcher widgets and installed-app search routing:

- `npm run check`: protocol parity and TypeScript passed; 981 Vitest tests across 51 files, five receiver-script tests plus application-selection checks, and 176 Swift tests across 24 suites passed. The existing opt-in live native smoke test stayed skipped.
- `npm run test:integration`: all 18 loopback WebSocket integration tests passed.
- Production web export completed successfully; `git diff --check` passed.
- Native speech Swift syntax, Kotlin syntax, podspec, and config-plugin checks passed. These are not Android/iOS SDK compilation or device execution.
- Chrome preview visibly rendered Home cards, Voice Control, widget switches, and retained the recognized “Slide left” command with a disconnected response. The direct browser host was unavailable; native Chrome control worked partially but later timed out/lost its window. Widget persistence is verified by automated storage/reload tests, not a completed browser toggle/reload round trip.

No phone build, installation, or synchronization was performed for this change. Physical acceptance remains necessary for native speech on Android/iOS, first-use permissions, interruption/cancellation, recognition without internet, Wi-Fi-off Bluetooth commands, radio loss/recovery, phone/receiver restart, actual app launch/keyboard/media/lock/audio behavior, and persisted preferences after a native app restart. Browser UI and tests cannot establish those device outcomes.

### Follow-up verification: both widget surfaces and installed-app searches

On November 1, the installed-app search fix and both Home surfaces were reviewed together. The follow-up passed protocol/type checks, all **1,041 Vitest tests across 57 files**, five receiver-script tests and selection checks, **181 Swift tests across 24 suites**, all **18 loopback integration tests**, production web export, and `git diff --check`.

The native Chrome preview visibly showed the embedded microphone card, circular Sound / Light dial, and separate in-app/phone-home-screen Settings sections. Hiding Voice removed both its card and tab; the setting survived a reload and was restored afterward. This verifies the browser preference path, not phone widget placement or microphone permissions. The preview's unsupported web BackHandler call was also removed by restricting it to Android.

Review regressions cover a second voice-widget event arriving as the previous consumption settles, cancellation before delayed work resumes, and changing the selected Mac during widget connection. A command stays bound to its original connection configuration and fails if the selection changes before dispatch. Native review also addressed warm launch intents, task-start errors during React teardown, private one-use microphone tokens, and a service-owned bounded wake lock.

The Mac receiver was rebuilt and updated using `npm run sync:receiver`. Its exact live bundle passed signature verification; its port-9876 hello advertised `voice_commands` and `audio_state` and reported Accessibility permission granted on the final check. Both existing YouTube apps were found registered to a real installed profile. Search-launch tests intercept native launches; an actual signed-in search-result navigation was not performed during this follow-up.

Expo autolinking discovers `remote-control-widgets`; all ten Android XML files and six Kotlin source files passed parsing. Standalone Kotlin/JVM admission and intent-delivery tests passed using the existing cached toolchain, including Activity recreation after an external intent. These tests compile only the pure policy/test files, not an Android application.

The Android module/resources and pinning option are implemented locally. No Android/iOS SDK application build, phone installation, synchronization, or launcher placement was performed. Physical acceptance still needs the launcher pin/cancel flow, warm/cold voice launch, foreground permission handling, multiple widget instances, resizing/font scaling, saved Wi-Fi/Bluetooth connection behavior, and task interruption/recovery.

### Compact-widget and unlock revision

The subsequent November 1 revision replaces the earlier Activity-launch/token mechanism with direct microphone-service capture and compact responsive layouts. It also adds explicit voice UNLOCK through the existing Mac-local unlock-only implementation. The earlier Activity tests above describe the retired version.

- `npm run check` passed protocol parity/typechecking, **1,088 Vitest tests across 57 files**, five receiver-script tests plus selection checks, and **183 Swift tests across 24 suites**.
- All **18 loopback integration tests** passed on a sequential rerun. The first invocation's Swift harness build exited with segmentation fault while the full Swift check was running; it did not execute the integration tests. The isolated rerun built and passed.
- Production web export and `git diff --check` passed. Three standalone Kotlin/JVM programs passed action admission, voice session/microphone ownership, and presentation policy regressions. Eleven Kotlin source files and thirteen XML files passed parsing. These are source/host checks, not Android SDK compilation.
- Regression tests cover parameter-free UNLOCK, an already-unlocked no-op without credential access, missing local credentials without keyboard input, malformed fields, cancellation before JS subscription, target changes before applying saved configuration, and late results after task cancellation.
- The exact receiver bundle was rebuilt using `npm run sync:receiver`, passed signature verification, and was opened through native app control after the script's launch did not establish a listener. Its live port-9876 hello advertised voice, audio, and unlock capabilities. Accessibility initially reported false after replacement; the **final live check reported permission true**. The UI still showed a saved local unlock password. No credential was read or changed, and no physical lock/unlock attempt was made.

No phone prebuild, Android/iOS application build, install, sync, or physical microphone/widget test was performed. After installing a future authorized build, grant widget microphone permission in Settings and shrink or re-add the existing widgets. Device acceptance must confirm launcher cell allocation, responsive sizing/font scaling, cold/warm capture without app navigation, notification/second-tap cancellation, competing foreground capture, speech-service fallback, shared Wi-Fi/Bluetooth behavior, and actual lock/unlock outcomes. The in-app Home cards retain their existing layout.

### Media navigation and floating-disc revision

The earlier November 1 floating-disc revision superseded the compact Sound / Light strip with a round launcher preview and a real floating spinning disc, following the user's explicit overlay choice. Media commands now play the first eligible result by default; wording containing “search” stays search-only. Scroll and ordinal commands use the currently visible search results.

- Protocol generation checks, TypeScript checking, and all **1,201 Vitest tests across 59 files** passed. The production web export passed again after updating the Voice Control instructions.
- All **208 Swift tests across 26 suites** and **18 loopback WebSocket integration tests** passed sequentially. Five receiver-script tests and the application-selection checks also passed. The opt-in live native smoke test remains skipped.
- Two standalone Kotlin/JVM programs passed floating-disc gesture and session regressions. Native source/resource parsing and widget/plugin checks passed; these do not constitute an Android SDK application build.
- Review regressions cover current viewport ordering, duplicate links, sponsored sibling markers, occlusion, changed pages, cancellation during blocking capture, post-capture deadlines, and Play/Pause changes immediately before a press. The overlay rejects stale/overlapping motion, changed receivers, and late callbacks, and reserves time to release the existing background transport lease.
- Native computer-use inspection confirmed that the installed YouTube Music app exposes Song/Video metadata, result buttons and player state. A manual result click played the selected video while the page retained its search URL; it was paused afterward. This informed the Music confirmation logic. It was a UI-structure probe, **not an end-to-end test of the new receiver action**. The existing YouTube video was left playing during inspection. The browser preview could not authenticate to the receiver because its default browser-origin restriction remains enabled.
- `npm run sync:receiver` rebuilt and signed this checkout's Mac app. After opening the exact bundle through native app control, PID 14711 listened on port 9876, the signature verified, and its hello advertised `youtube_navigation` and `voice_commands` within the 20-capability limit. Accessibility initially reported false after replacement; the **final live check reported permission true**. The agent did not change any security setting or saved credential.

No phone prebuild, SDK application build, installation, or sync was performed, following the standing user preference. The new phone behavior requires a future authorized native build. Physical acceptance remains for overlay permission, pinning/resizing, actual spin/drag/close, cold startup, Voice preemption, Wi-Fi/Bluetooth ownership and interruption, and the complete spoken-command → current-screen selection → observed playback path. Test counts and web rendering do not establish those device outcomes.


### Direct launcher-disc revision

The earlier November 1 direct-disc revision replaced the floating window with a spinning disc on the widget surface itself. It uses Android 16's V6 Remote Compose drawing support, a windowless native service, and the existing bounded shared connection. The center switches Sound / Mac display brightness. Motion starts only after the connection is ready; touching the idle disc connects, then a fresh stroke adjusts. Overlay permission, popup launch, and the retired floating-window classes are removed. A direct − / + fallback is available automatically on unsupported hosts and through **Settings → Use tap controls for Sound & Light**.

- TypeScript checking and all **1,210 Vitest tests across 59 files** passed. After the final wording changes, all **38 focused tests across four files** passed again. Production web export also passed.
- Host JVM checks compile the pure widget policies and the real V6 document writer. They execute the serialized document against both the AndroidX engine and the commit-pinned Android 16 platform core. Coverage includes initial silence, live/throttled movement, coordinate normalization after resizing, coalesced taps, canceled/stale strokes, document ownership, expiry, and actual platform-formatted callback metadata flowing into the native angular policy.
- The checked-in runner is `python3 transmitter/modules/control-widgets/testing/run-dial-host-tests.py --java-home <JDK17-path>`. It uses pinned official artifacts and platform source, without Gradle, an Android SDK application build, or a device. See the module README for prerequisites.
- Native source/resource checks and `git diff --check` passed. The configuration-plugin regression verifies removal of the old overlay permission/service and registration of the private windowless service. The Mac receiver was not changed or rebuilt for this revision.

No phone prebuild, application build, installation, or sync was performed. The installed phone app therefore retains its previous behavior until an authorized update. Host tests do not establish that Nothing Launcher renders this document or delivers circular input/PendingIntent callbacks correctly. Physical acceptance still needs launcher rendering and gesture handling, resizing, cold startup/readiness, direct center switching, manual fallback persistence, multiple widgets, Voice preemption, Wi-Fi/Bluetooth ownership, expiry and reconnect. Newer platform engines remain on tap controls until their changed action behavior is revalidated.


### Physical monitoring and removal controls

On November 1, the user performed physical strokes while read-only monitoring captured touchscreen events, 42 screen snapshots, app connection logs, receiver adjustments, and actual Mac volume. The phone already had version 1.0.26 (27), installed at 09:46:50 before monitoring began. This observation pass performed no build, installation, injected touch, or device-setting change.

The disc appeared directly on the launcher. Four volume and six brightness commands were dispatched; Mac volume visibly changed in the readout from 100 to 98 to 97 to 95. Actual brightness level was not measured. Fourteen ring strokes during one ready interval produced only two −1 volume commands, and the screen captures show the entire launcher page moving during the test. The existing 68-second JS deadline also ended one session. These findings establish uneven real behavior, not full spinning acceptance. Callback phases/ages/rejection reasons were not logged, so additional dropped-input causes remain possible. Evidence is saved in `dist/widget-monitor/20261101-095054/FINDINGS.md` and adjacent files. All captures were stopped.

The subsequent source update adds explicit in-app Add / Remove buttons and confirmed phone-widget removal controls. Phone removal uses the public `AppWidgetHost.deleteAppWidgetId` method only for enumerated owned providers; Android 16's service authorizes the provider and notifies the actual launcher. The app verifies registration deletion but cannot claim the launcher removed its visible tile without device testing. See the [Android 16 implementation](https://android.googlesource.com/platform/frameworks/base/+/android16-release/services/appwidget/java/com/android/server/appwidget/AppWidgetServiceImpl.java#1344). No installed widgets were removed to test the new source controls, and no phone build or installation was performed for them.

Removal-control verification passed TypeScript checking, **1,223 Vitest tests across 60 files**, production web export, and host JVM policy/document checks. After final fallback wording/recovery changes, 24 focused UI tests and the targeted native removal tests passed again. These verify source behavior and scoped removal logic; they are not a phone SDK application build or proof of a launcher tile disappearing.


### Contained floating disc and compact launcher icon

After the launcher/framework investigation, the user selected one floating disc and requested an app-icon-sized launcher entry. Both widgets now request 1×1 cells with 48dp icons. Sound / Light toggles one app-owned circular overlay with separate move and close controls; the old large launcher disc is no longer rendered. Settings exposes explicit overlay permission and Show/Hide actions. Motion owns its native touch stream and is discarded across readiness changes, cancellation, multitouch, stale delivery, or geometry changes. A connection timeout leaves the disc idle; closing it removes the window and releases work.

Validation for this revision: all **1,232 Vitest tests across 60 files**, TypeScript, web export, and the complete host Kotlin policy/document runner passed. New native coverage includes 14 floating gesture scenarios plus session ownership, expiry, widget admission, and display bounds. All widget Kotlin sources compiled against cached Android SDK, React Native, and Expo libraries using temporary resource symbols; source resource references and XML were checked separately. This is an API compilation check, not an Android application package/build. Independent reviews covered native lifetime and input routing.

No phone prebuild, app build, installation, sync, or physical overlay test was performed. The installed app still needs an authorized native update. Existing large launcher allocations may need resizing to 1×1 or removing and re-adding. Acceptance must verify real spins do not open the shade, drawer, or neighboring pages, and cover rotation, permission revocation, close/removal, idle reconnect, Voice preemption, and Wi-Fi/Bluetooth ownership.

### Mouse widget revision

The Mouse launcher icon requests one cell and opens only the pictured touchpad, direction arrows, and click strip. The floating panel defaults to 340×520dp within available screen bounds. Its move and close affordances remain inside the Touchpad header. Mouse and Sound / Light replace one another; Settings supports explicit show, hide, pin, and scoped removal.

Validation passed **1,269 Vitest tests across 61 files**, TypeScript, web export, the complete host Kotlin policy/document runner, and the final Mouse runner with **13 gesture scenarios** plus session/geometry checks. All widget Kotlin sources passed API compilation against existing Android SDK, React Native, and Expo libraries. All 14 resource XML files, the manifest, and native resource references passed separate checks. Independent review covered async input ordering, held-button release, cancellation, exact operation ownership, overlay replacement, and removal.

No phone prebuild, application build, installation, sync, or physical test was performed. Device acceptance remains for launcher pinning, actual touch and two-finger scrolling, button-plus-pad dragging and release, window movement/rotation, permission loss, Voice preemption, and Wi-Fi/Bluetooth interruption. Host tests and API compilation do not establish those physical outcomes.

### Additional plain-arrow row

The original Control-arrow row remains above the click band. Four additional plain-arrow buttons sit below Left click / ×2 / Right click. The upper labels now identify their Control combinations; the new bottom row shows only arrow glyphs. Preferred panel height is 584dp (minimum 424dp), preserving the previous touchpad area while making space for the extra row.

The new `arrow` input is validated separately from `navigate` and sends an unmodified arrow down/up pair after clearing remotely held input. All **1,278 Vitest tests across 61 files**, TypeScript, **16 native gesture/layout scenarios** plus session checks, widget Kotlin API compilation, and `git diff --check` passed. Physical button behavior remains unverified; no phone application build or installation was performed.
