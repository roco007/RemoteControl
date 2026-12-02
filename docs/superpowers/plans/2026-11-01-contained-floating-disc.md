# Contained spinning disc with an icon-sized launcher entry

The user approved one floating disc after physical tests and framework/launcher inspection showed that Nothing Launcher takes over the normal widget's circular strokes. The follow-up requirement is a one-cell launcher widget, as small as an app icon.

Use a private application-overlay service with one transparent window containing a circular disc and separate move/close controls. The launcher icon only shows or hides that same disc. A gesture beginning on the ring stays with its native View until UP/CANCEL; no ring gesture moves the window. The center switches Sound/Light. Only the move handle repositions the window. Keep the disc away from system bars and clamp its position after a configuration change.

Keep the current shared JS connection and native lease: an active operation lasts at most 80 seconds natively/68 seconds in JS, or 30 seconds without input. Ending an operation leaves the disc visible and idle. The next touch reconnects; a new stroke is required after readiness. Closing, voice activation, permission loss, and widget removal cancel work and clean up the overlay. No pre-ready motion is queued.

Settings explicitly opens the Android overlay permission screen and provides Show/Hide controls. Returning from permissions only refreshes status. Both launcher widgets request 1×1 cells; existing large placements may need resizing or replacing because the launcher owns their grid allocation. Preserve the existing in-app cards and removal controls.

Validation: pure Kotlin gesture/session policies, host-only native compilation, manifest migration tests, focused UI tests, typecheck, and relevant JS regressions. No phone prebuild, app build, install, or sync; a later authorized native build and physical spin test are still needed.

- [x] Implement native circular view, touch ownership, and gesture regression tests.
- [x] Implement a single overlay window and bounded connection lifecycle.
- [x] Wire the 1×1 icon, permission/status bridge, Settings, and removal/preemption.
- [x] Run source/host checks and independent review; document device verification boundary.

Completed source validation: 1,232 Vitest tests / 60 files, TypeScript, web export, the full host Kotlin policy/document runner, and all widget Kotlin API compilation against cached Android/RN/Expo libraries. The API check generated temporary resource symbols; XML and source resource references were checked separately. Independent reviews corrected stale React startup-listener ownership and an idle center touch surviving an unchanged-size rotation. No phone update or physical acceptance was performed.
