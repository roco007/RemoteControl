# Android NFC without opening Remote Mac

User requirement: after setup, scanning a saved NFC tag on the phone should execute its Mac actions, such as opening YouTube, without displaying the Remote Mac phone application.

## Implementation

1. Replace MainActivity NFC routing with a transparent, no-history dispatcher and bounded Android foreground service. Start the existing ReactHost through Headless JS without mounting a React screen.
2. Extract the existing ConnectionManager into a process-wide shared runtime. Visible controls and headless NFC share configuration, credentials, Wi-Fi priority, BLE fallback and action acknowledgement handling.
3. Lease connection ownership from native background gestures, refusing pending operations. Permit the existing BLE bridge to connect in the background only with previously granted permissions and an already-bonded peer. Restore normal lifecycle policy after completion.
4. Load the same saved NFC JSON and execute through the existing action adapter. Share batch admission with foreground NFC; suppress duplicate scans; preserve receiver identity; stop after uncertain delivery; never redeliver/retry side effects.
5. Enforce JS cancellation at each async/dispatch boundary plus an absolute deadline before native expiry. Clean up listeners, GATT, native leases and the foreground notification even on errors.

## Verification

- Unit tests exercise YouTube on the Mac without any phone URL/app launcher call, duplicate/busy/stale scans, failed and unknown actions, late catalog and lease responses, absolute deadlines, shared manager lifecycle and cleanup.
- Build and test native Android modules and inspect the merged manifest for the separate NFC dispatcher, private service and missing MainActivity NFC filters.
- Attempt a device headless-start smoke test without real tag/Mac side effects. A synthetic service invocation can establish that JavaScript starts and finishes without MainActivity, but physical NFC radio delivery and real YouTube opening remain distinct acceptance checks.

The Android implementation uses [React Native Headless JS](https://reactnative.dev/docs/headless-js-android). iOS continues to require an interactive Core NFC reader session; no silent background iOS serial dispatch is claimed.
