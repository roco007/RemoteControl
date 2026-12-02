# Lock-screen Voice, Sound/Light, Mouse and NFC controls

This feature adds a Remote Mac lock-screen panel with **Voice**, **Sound / Light**, **Mouse** and **NFC** sections. A notification opens the panel and provides shortcuts to the first three sections in your saved order. Sound/Light and Mouse use the same controls as the home-screen floating panels; NFC provides read-only access to saved routines and actions. It does not add icons to Nothing's built-in lock-screen widget picker.

## Setup

1. After installing an updated native app, open Remote Mac while the phone is unlocked and save/connect to your Mac.
2. In **Settings**, find **Lock-screen controls**, enable the feature, and allow notifications when Android asks.
3. Allow the Remote Mac controls notification on the lock screen in Android's notification settings. Notification privacy and channel settings remain controlled by Android and Nothing OS.
4. For Voice, enable microphone permission in Remote Mac Settings while the phone is unlocked.
5. Lock and wake the phone, expand the Remote Mac notification if needed, and tap a shortcut or the notification itself. Tap a section name at the top to switch controls. In Voice, tap the microphone and say one command. For Sound/Light or Mouse, touch the control to connect, then start a fresh gesture once it is ready. In NFC, tap **Run routine**, or expand a routine and run an individual action.

The setting is off by default. Enabling it allows someone using the locked phone to control the paired Mac and run saved NFC actions through these panels. Turning it off removes the notification and closes the dedicated control panel.

The Sound/Light panel controls Mac volume and Mac display brightness. Mouse includes its touchpad, click/drag controls, Control-arrow shortcuts, and separate plain-arrow row. The selected panel can be closed without dismissing the phone's lock screen.

## Reorder sections

Hold a section name at the top, drag it left or right, and release it in its new position. The order is saved for the next time the panel opens. A normal tap still selects the section; dragging changes its position without switching the active control. Accessibility users can use the section's **Move left** and **Move right** actions. Canceled drags do not save changes.

The default order is Voice, Sound / Light, Mouse, NFC. Android supports [up to three notification action buttons](https://developer.android.com/develop/ui/compose/notifications/create-notification#Actions), so the first three saved sections become notification shortcuts. All four remain available in the panel. Reordering changes only the layout, not any saved NFC routine or action.

## Voice

Opening Voice does not activate the microphone. Tap to speak, then say one short command; tap again to cancel. The panel shows recognition and execution status and uses the existing command interpreter and saved Mac connection. It shares microphone ownership with the app and home-screen Voice widget.

Listening is limited to 20 seconds, with a 90-second overall operation limit. Recording ends before command execution. Switching sections, losing focus, turning off the screen, closing the panel or disabling lock-screen controls cancels recording and work that has not yet been dispatched. An already dispatched command cannot be undone and is never retried automatically.

Missing microphone permission is explained in the panel; it never opens a permission dialog or unlocks the phone. Enable permission from the unlocked app. Android requires microphone service access to begin while a [visible Activity or applicable exemption is present](https://developer.android.com/develop/background-work/services/fgs/restrictions-bg-start); this implementation begins it only after an explicit tap on the focused panel. Speech-service availability and actual locked-phone recording require device verification.

## Saved NFC routines

The NFC panel lists the routines already saved in the app. It supports running an entire routine in its saved order or one individual action. There are no editing, adding, deleting, importing, pairing or server-configuration controls in this panel, even if the phone is subsequently unlocked. Unlock the phone and open the main app's NFC section to change those settings.

Mac actions and HTTP triggers use the existing executor. Actions that open a phone app or browser are labeled unavailable; run those from the main NFC section after unlocking. A mixed routine continues through its other actions and reports any failures. If delivery becomes uncertain, remaining actions stop and nothing is retried automatically. Closing the panel or switching tabs cancels work that has not yet been sent; an already dispatched action cannot be undone.

Refresh reloads the saved list. A changed configuration or expired catalog requires refreshing before Run is accepted. The list is limited to 100 routines and 500 actions, with a five-minute catalog lifetime. Loading it does not acquire a Mac connection or repair/rewrite malformed saved settings. This feature manually runs saved NFC mappings; it does not change when Android scans physical NFC tags.

## Android behavior

The dedicated Activity uses Android's [`showWhenLocked`](https://developer.android.com/reference/android/app/Activity#setShowWhenLocked(boolean)) support. Its content does not require **Display over other apps**; the ordinary floating home-screen controls still require that permission. No phone-unlock request, full-screen notification intent, or automatic screen wake is used.

Android and Nothing OS decide whether notification actions are visible and whether authentication is required. In particular, [`setAuthenticationRequired(false)`](https://developer.android.com/reference/android/app/Notification.Action.Builder#setAuthenticationRequired(boolean)) leaves that decision to the OS; it does not override lock-screen policy. The intended no-unlock interaction must be verified on the actual phone after installation.

The phone must have been unlocked once after reboot so its saved connection data is available. An enabled notification is restored after normal boot/package replacement and when the app refreshes status. Force-stopping the app prevents normal background delivery until it is opened again.

## Implementation and validation boundary

`LockScreenControls` owns notification preferences and posting. `LockScreenControlsActivity` hosts the existing native touch views through an identity-bound host. `FloatingDialService` and `FloatingMouseService` retain the existing bounded session, event, connection, and release behavior. Losing the active host cancels input; old host requests cannot attach to a replacement panel.

`LockScreenNfcService` hosts the read-only list and admits only selections from its current catalog and exact visible Activity host. `RemoteMacLockScreenNfc` loads or executes a bounded operation; JavaScript revalidates the persisted document and connection before resolving an opaque selection ID. Execution shares `nfcBatchGate` with foreground and physical-tag NFC. No native editor or arbitrary-action bridge is exposed.

`LockScreenVoiceService` owns one explicit microphone operation and submits a final transcript through `RemoteMacLockScreenVoiceAction`. That entry has a separate strict host-owned payload and reuses `BackgroundWidgetTask`'s parser, target checks and shared connection lease. `LockScreenSections` persists a validated permutation independently of active control sessions and NFC configuration.

Only source/host verification is authorized for this revision. No phone prebuild, application build, installation, synchronization, or injected touch test is part of this change. Physical acceptance must cover notification visibility, locked entry without authentication where permitted, spinning, dragging and release, closing/disable, screen-off, rotation, switching controls, and saved Wi-Fi/Bluetooth connection behavior. Voice acceptance must cover microphone permission denial, explicit start/cancel, recognition and one command result, mic shutdown on section switch/screen-off, and rejection of late speech results. Reordering acceptance must cover tap versus long-press, dragging in both directions, cancel/outside drops, persistence after reopening/rotation, accessibility moves and the matching notification shortcut order. NFC acceptance must also cover cold list loading, whole-routine and individual Run, unavailable phone-app steps, progress, stale-list refresh, and stopping remaining work on close/screen-off while the phone stays locked.

November 1 source validation including Voice and reorderable sections passed **1,349 Vitest tests across 63 files**, TypeScript, production web export, and the complete native host policy/document runner. New coverage checks strict lock-screen voice ownership, rejected mixed launcher/host payloads, cancellation during settings/connection work, speech final-result validation and expiry, preserved launcher Voice behavior, staged reorder persistence/cancellation/save failure, accessibility reorder operations, and stable notification identities in the saved order. Existing NFC read-only, gate, cancellation and unknown-delivery coverage also passes. All widget Kotlin sources compiled against the installed Android SDK, React Native and Expo libraries. Private service/component registration, resource XML and native resource references, plus `git diff --check`, passed. Independent source review found no remaining concrete blocker. These checks do not establish physical Nothing OS lock-screen recording, gesture or notification behavior.
