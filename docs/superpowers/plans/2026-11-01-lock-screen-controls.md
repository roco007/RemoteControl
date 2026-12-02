# Lock-screen controls implementation plan

**Goal:** Make Sound/Light and Mouse accessible through lock-screen notification buttons, as selected by the user.

**Architecture:** A private `showWhenLocked` native Activity hosts the existing touch views. Existing services retain session ownership, shared Wi-Fi/Bluetooth transport, event validation, and cleanup. An explicit Settings switch enables a public notification containing only generic control labels; the default is disabled.

**Tech stack:** Kotlin Android/Expo module, React Native Settings, existing bounded headless tasks, Vitest and standalone Kotlin host checks.

**Accepted design:** The user's November 1 choice was “Lock-screen notification buttons (Recommended).” Opening a notification action presents the selected native control above the lock screen. Nothing's built-in widget picker is outside this feature. Close returns to the underlying screen; the feature never dismisses the phone's keyguard.

## Constraints

- Preserve existing worktree edits, controls, and transport behavior.
- No phone prebuild, application build, installation, sync, or injected device input. Cached SDK API compilation and host tests are permitted source checks.
- Do not use full-screen notification intents, automatic screen wake, keyguard dismissal, or direct-boot credential storage.
- Use one visible control and fresh input after readiness/host changes. On pause, stop, screen-off, disable, or close, cancel contacts and owned operations; preserve Mouse's bounded release grace.
- Activity hosting must not require overlay permission; floating home-screen controls retain their permission requirement.
- Notification availability reflects posting permission and channel state, not a claim that OEM lock-screen settings expose it.

## Contracts

`LockScreenControls` owns default-off preference, notification posting, and restore after `BOOT_COMPLETED`/`MY_PACKAGE_REPLACED`. It exposes `isEnabled(context)`, `status(context)`, `setEnabled(context, enabled)`, `refresh(context)`, and `openNotificationSettings(activity)`.

Notification intents are explicit immutable Activity PendingIntents. Action is `com.remotemac.widgets.OPEN_LOCK_SCREEN_CONTROLS`, data is `remotemac-lock-controls://{mode}`, and mode is exactly `soundLight` or `mouse`. The Activity rejects disabled, malformed, stale-host, or pre-first-unlock access. `LockScreenControlsActivity.closeActive()` ends its current host on disable.

The optional JS bridge adds `notificationPermission`, `lockScreenControlsEnabled`, and `lockScreenNotificationReady` status fields, plus `requestWidgetNotificationPermission()`, `setLockScreenControlsEnabled(enabled)`, and `openLockScreenNotificationSettings()`. Older native builds hide this section. Permission return refreshes status without opening controls.

## Implementation and acceptance

- [x] Native hosts: add an exact-identity, expiring Activity-host request path to both services. Reuse views and operations; separate hosted visibility from overlay visibility. Test host request expiry, stale identity, focus/resume transitions, cancellation, and cleanup. Keep existing gesture/session regressions passing.
- [x] Notification configuration and bridge: validate exact intent mode/action/data, permission/channel status, default-off enable/disable, first-unlock handling, and restore-only broadcasts. Disable cancels the notification and active Activity. Test pure policy branches and compile the real Android integration.
- [x] Settings: explicit enable/disable and notification settings controls; serialize permission/mutation work and refresh status; report denied/blocked states without claiming success. Test older native compatibility, enable/denial, disable, and return-to-app behavior.
- [x] Manifest/plugin: private Activity with `showWhenLocked=true`, `turnScreenOn=false`, independent task and no recents; private restore receiver and `RECEIVE_BOOT_COMPLETED`. Verify idempotence and preservation of existing components.
- [x] Verification: full Vitest/typecheck, native policy checks, Android/RN/Expo API compilation, manifest/resource parsing, independent lifecycle review, and user-facing setup documentation. Record device testing as outstanding.

## Platform references

- Android Activity `setShowWhenLocked`: https://developer.android.com/reference/android/app/Activity#setShowWhenLocked(boolean)
- Notification action authentication remains OS-controlled: https://developer.android.com/reference/android/app/Notification.Action.Builder#setAuthenticationRequired(boolean)
- Lock-screen widget hosting is manufacturer-dependent: https://android-developers.googleblog.com/2025/03/widgets-on-lock-screen-faq.html

Read-only device verification found Nothing A024, Android 16/API 36, Nothing OS 4.1, build `B4.1-260624-1457`. This identifies the acceptance target; it does not prove the new Activity/notification behavior on that device.

Completed source validation: 1,291 Vitest tests across 61 files, TypeScript, web export, full native host policies/documents, final Android/RN/Expo API compilation, manifest/component/resource checks, and independent review. No phone application build, install, sync, or physical lock-screen input test was performed.
