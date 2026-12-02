# Mouse widget implementation plan

**Goal:** Add an Android Mouse launcher widget whose floating surface contains only the touchpad, direction arrows, and click strip from the user's screenshot.

**Architecture:** A 1×1 launcher icon toggles an app-owned floating mouse surface, using the already approved overlay permission and shared Wi-Fi/Bluetooth connection. Native pointer roles support holding a click button with one finger while moving on the pad with another. The existing mouse/keyboard protocol is unchanged. Only one floating control is visible at a time; the in-app Mouse screen remains as it is.

**Constraints:** Preserve worktree changes. No phone prebuild, APK build, install, sync, or receiver changes. Panel content is limited to the pictured section, with movement/close affordances inside its header. Use the saved pointer/scroll preferences. Do not replay input after reconnect. Keep native work bounded to 80 seconds plus an 8-second cleanup grace, with 30 seconds ready-idle; JS ends its work by 68 seconds and releases held inputs before its lease.

## Interfaces

`RemoteMacMouseOverlaySession` receives `{operationId, deadlineAt}`. Native `onMouseInput` events contain `{operationId, sequence, createdAt}` plus one action:

```ts
type MouseAction =
  | { kind: 'move' | 'scroll'; dx: number; dy: number }
  | { kind: 'click'; button: 'left' | 'right'; count: 1 | 2 }
  | { kind: 'down' | 'up'; button: 'left' | 'right'; pressId: number }
  | { kind: 'navigate'; direction: 'left' | 'right' | 'up' | 'down' }
  | { kind: 'cancel' };
```

The bridge adds optional `showFloatingMouse()`, `hideFloatingMouse()`, `setMouseReady(id, ready, message)`, visibility/count status, and pin/removal kind `mouse`. Existing native liveness/completion/task-ended APIs retain exact operation ownership. Old native modules never receive the new kind from the UI.

## Tasks and acceptance

- [x] Native view/policy: `FloatingMouseView`, `FloatingMouseGesture`, host tests. Test pointer identities, one-finger movement, two-finger scroll, tap versus drag, simultaneous held button + pad movement, matched down/up tokens, cancellation, stale input, readiness, rotation, and header-only window movement. Layout matches the screenshot's section, without extra app controls.
- [x] Native service/integration: `FloatingMouseService`, `FloatingMouseSession`, module/provider/resources/removal policy. Test exact IDs, deadlines, admission, safe geometry and cleanup grace. Showing a mouse closes the disc and vice versa. Native ending rejects new input immediately, then allows bounded JS release before finishing the task/native lease. Voice, removal, screen-off and permission revocation end work.
- [x] Shared JS mouse task: `MouseWidgetTask.ts` and tests plus `widgets/background.ts`. Test stale/late input, pending-down cancellation, matching release tokens, target/transport changes, bounded leases, failed sends, cleanup release/disconnect, mouse protocol payloads, and Control-arrow navigation. No second transport or credentials.
- [x] Settings/bridge/removal UI and tests: explicit Show/Hide, shared permission control, 1×1 pinning, Mouse removal, busy/status guards, and older-native compatibility.
- [x] Plugin/manifest migration, full Vitest/typecheck, host Kotlin policies and API compilation, XML/resource references, web export, independent review, and setup/verification notes.

Focused checks use `npx vitest run transmitter/widgets/MouseWidgetTask.test.ts transmitter/widgets/background.test.ts` and the existing host runners. Full validation uses `npm test`, `npm run typecheck`, and a web-only Expo export. Host Kotlin compilation is separate from an APK build. Physical gesture, drag-release, and Wi-Fi/Bluetooth behavior remain unverified until a later authorized phone update.

Completed source validation: 1,269 Vitest tests across 61 files, TypeScript, web export, the complete host Kotlin runner, 13 final Mouse gesture scenarios plus session policies, final Android/RN/Expo API compilation, all 14 resource XML files and manifest, resource references, and independent review. No phone prebuild, application build, install, sync, or physical input test was performed.
