# Widget gesture containment — Android 16 / Nothing Launcher

Investigated November 1, 2026 after the user reported notification-shade, app-drawer, and horizontal page gestures during disc rotation. This pass only read installed launcher code and framework sources; no app code, phone settings, or installed apps were changed.

## Device evidence

The existing physical capture is documented in `dist/widget-monitor/20261101-095054/FINDINGS.md`. It shows real Mac volume changes but only two volume commands from fourteen ring strokes in one ready interval, along with visible launcher-page movement. The user additionally reported shade/drawer gestures on vertical arcs.

Read-only inspection identified Nothing Launcher 4.0.20 (40020116), APK SHA-256 `57ebac65447e0c63a608937f4b1e790c74dd225bbefbf4685c2ec0603746fd5e`. Scoped touch-routing disassembly is saved beside the capture in `nothing-launcher-touch-routing.txt`; the full APK is not added to the project.

## Why the current widget loses input

The app sends a Remote Compose V6 drawing document. Android's framework player, inside the launcher process, owns the actual View and MotionEvent stream. The Android 16 player receives touch events but never requests that its parent chain refrain from intercepting them. The installed launcher can therefore take the stream when its own gesture threshold is crossed.

The installed launcher's widget host detects scrollability by looking for an AdapterView descendant. Its DOWN handler can ask DragLayer not to intercept. That request does not mark the intermediate Workspace/PagedView as protected; horizontal paging remains independently active. The generic `isScrollContainer` property does not change this AdapterView check.

## Paths checked

- **Newer writer or header flag:** insufficient. Google's later AndroidX player fix adds the native interception call, but updating this app's creation library does not replace the framework player used by RemoteViews on the phone.
- **RemoteViews.setBoolean:** cannot invoke requestDisallowInterceptTouchEvent; RemoteViews reflection requires a RemotableViewMethod annotation that this ViewGroup method lacks. A one-time update would not replace a per-stroke ownership request anyway.
- **Inert ListView sibling:** can activate the launcher's vertical guard without consuming the disc's own input, but leaves horizontal Workspace gestures active. It would not meet the requested all-direction containment.
- **ListView/StackView parent:** those containers take over vertical drags themselves and cancel the child stream. Moving the disc into a collection does not provide free circular input.

No supported API36/V6 document or RemoteViews setting was found that reliably captures every direction against this installed launcher. Do not present a partial wrapper as a completed fix.

A fully controlled interaction surface needs launcher/framework cooperation or an app-owned View. A single floating disc can own strokes without opening a separate popup panel, but requires overlay permission and can appear over other apps. The user selected that floating-disc behavior and then requested an app-icon-sized launcher entry. The source implementation now uses a 1×1, 48dp Sound / Light icon to toggle one circular floating control. The disc has no enclosing popup card, and its separate move handle prevents ring strokes from dragging the window. The normal Remote Compose surface is no longer rendered. See `superpowers/plans/2026-11-01-contained-floating-disc.md` for the approved implementation constraints. No phone update has been performed for this change; physical acceptance is still required.

## Primary references

- [Android 16 RemoteComposeCanvas touch handling](https://android.googlesource.com/platform/frameworks/base/+/99b01a65cc4c104933788b3143285ab6bae65827/core/java/com/android/internal/widget/remotecompose/player/platform/RemoteComposeCanvas.java)
- [AndroidX fix that disallows parent interception](https://android.googlesource.com/platform/frameworks/support/+/6be9a12840bf10d79a2164f5d137996baf74d9f0)
- [Android 16 RemoteViews implementation and reflection restrictions](https://android.googlesource.com/platform/frameworks/base/+/99b01a65cc4c104933788b3143285ab6bae65827/core/java/android/widget/RemoteViews.java)
- [AOSP launcher widget touch handling](https://android.googlesource.com/platform/packages/apps/Launcher3/+/android16-release/src/com/android/launcher3/widget/LauncherAppWidgetHostView.java#166)
- [ViewGroup request propagation](https://android.googlesource.com/platform/frameworks/base/+/android16-release/core/java/android/view/ViewGroup.java#3258)
