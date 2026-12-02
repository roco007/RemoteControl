# Direct spinning home-screen disc implementation plan

**Goal:** Control Sound/Light on the Android launcher surface without opening Remote Mac or a floating window.

**Architecture:** Replace the static XML launcher entry with an Android 16-compatible Remote Compose drawing document. The launcher handles circular touch state and sends narrowly scoped input through a private PendingIntent to a windowless foreground service. That service borrows the existing bounded background connection using the existing dial task contract. Older or unsupported environments retain a round widget with direct tap controls. Voice remains unchanged.

**Constraints:** The user approved this implementation following the feasibility discussion. Preserve unrelated worktree changes. No phone prebuild, application build, installation or sync. Host-only compiler/policy/document tests are allowed and do not establish launcher compatibility. Do not introduce a second connection, store Mac credentials in widget metadata, open an Activity, or retain overlay permission requirements.

- [x] Verify the exact AndroidX document APIs and Android 16 operation profile before choosing touch/callback operations.
- [x] Implement the disc document with circular motion, center mode switching, scoped callbacks, readable readiness/status, and supported-version gating.
- [x] Test native widget/document ownership, generation/token binding, stale/replayed input, connect-before-motion, expiry and cleanup.
- [x] Implement a windowless native service using the existing shared JS dial task and connection lease.
- [x] Replace the popup launch entry and permission flow; keep a direct tap fallback and remove obsolete overlay registration.
- [x] Run focused JS, host Kotlin/document tests, source/resource checks, typecheck and relevant regressions. Review native event handling and lifecycle separately.
- [x] Document final gesture semantics and device acceptance still required after a future authorized phone build.
