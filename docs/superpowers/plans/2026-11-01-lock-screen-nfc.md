# Saved NFC routines on the lock screen

User scope: add NFC to the existing opt-in lock-screen notification and panel; allow running saved routines and individual actions without exposing editing while locked. Source work only; no phone build/install/sync.

## Design

- Add a third private notification destination and native panel tab, **NFC**. Never mount the React NFC editor in the lock-screen Activity.
- Show saved routine names, expandable action labels, Run buttons, progress and Refresh. Phone-app/browser actions are unavailable here; mixed routines continue through other actions and report the unavailable entries.
- Load persisted NFC data through a non-mutating reader. A catalog contains only bounded display labels and opaque selection IDs, scoped to the current host. Native Run sends an ID, never an action payload.
- Before Run, re-read the saved document and connection and reject stale/expired catalogs. Use the shared NFC batch gate, action executor and connection lease. Stop on cancellation or uncertain delivery; never replay.
- Host close, focus loss, screen-off, switching or disable revokes outstanding work. A catalog request is bounded to 15 seconds and a run to 90 seconds. No automatic refresh or execution.

## Work and validation

- [x] Native panel, admission/lifecycle policy and third notification action.
- [x] Read-only persistence, catalog and execution task with cancellation/target guards.
- [x] Native/TypeScript bridge, service registration, Settings copy and documentation.
- [x] Tests for no storage writes, stale/unknown selections, gate/connection ownership, blocked phone launches, cancellation, no replay and unknown delivery.
- [x] Source-only TypeScript, tests, native host/API compilation and web export; document physical acceptance boundary.

Validation: 1,328 Vitest tests across 63 files, TypeScript, web export, full native host/document checks, all-widget Kotlin API compilation, private component/XML checks and diff checks passed. No APK was built or installed. Physical lock-screen access and action delivery remain unverified.
