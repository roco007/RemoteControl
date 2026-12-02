# NFC receiver integration

NFC server actions run in the existing Swift receiver. There is no Node launcher, HTTP listener on port 3001, second Bluetooth bridge, or separate trust store. The mobile adapter converts saved launcher actions into RemoteControl's JSON v1 messages over its active Wi-Fi/WebSocket or Bluetooth transport.

## Source workflow mapping

| `testServer` workflow | RemoteControl receiver path |
| --- | --- |
| `GET /apps` | Existing authenticated `apps_list` / `apps_list_result` with bounded pages, names and PNG icons. |
| `GET/POST /open/<name>` | Resolve the saved name against the existing catalog and send `system_action` with `action: open_app` and the installed app's stable path. `ApplicationCatalog` validates the path against the current scan before opening it. |
| `GET/POST /open-url?url=…` | Existing `system_action` with `action: open_url`. `HTTPURL` validates the URL; `NativeInput` uses the system URL handler. |
| `GET/POST /play?url=…` | The mobile compatibility adapter validates a YouTube media URL and uses `open_url`. `YouTubeMediaTarget` and `YouTubeWebAppLauncher` handle video/playlist/shorts/live/embed links and installed YouTube or YouTube Music Chrome web apps. |
| `GET/POST /unlock` | Additive `system_action` with `action: unlock` and a required correlation `id`. It uses `ScreenLockController` and the Mac's existing Keychain/environment credential provider. |
| `GET /unlock/status` | Authenticated `receiver_status` reports current Accessibility `permission` without sending keys. |
| `GET/HEAD /health` | Authenticated `receiver_status` reports runtime identity, monotonic uptime, permission, and command deduplication support. |

The existing `lock` action continues to toggle lock/unlock. The new `unlock` action succeeds without input when the Mac is already unlocked. It never turns an NFC unlock command into a lock operation and never sends a password to an unknown or changed login session. No credential is migrated from the launcher source or accepted over the protocol.

## Additive protocol

Requests keep the normal `v`, `seq`, and `timestamp` envelope:

```json
{"v":1,"seq":2,"timestamp":1,"type":"receiver_status","id":"nfc-health"}
```

```json
{"v":1,"seq":2,"timestamp":1,"type":"receiver_status_result","id":"nfc-health","serverSessionId":"aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee","platform":"darwin","uptimeSeconds":12,"permission":true,"requestDeduplication":true}
```

`serverSessionId` is shared across sessions and transports for this receiver runtime. It changes when the receiver restarts. It is separate from the stable pairing `serverId`. Status requests require pairing but work while Accessibility is disabled. They produce a redacted structured log tagged `NFC` and perform no native input.

The receiver advertises `nfc_actions`, `receiver_status`, and `unlock` capabilities. Existing actions retain their messages and behavior. An older receiver cannot understand the added status request or unlock action, so the phone must check capabilities before sending them.

## Completion and reconnection

NFC uses existing `system_action_result` responses and `system_action_status` queries. One `SystemActionGate` spans all sessions and transports, prevents concurrent native actions, detects reused IDs with changed parameters, and retains the latest 64 completed results. An operation can finish after its initiating socket closes; its response is suppressed on the closed session and its outcome remains queryable after reconnecting.

This cache is bounded and in memory. A missing result after eviction or restart is `unknown`, not permission to replay a side effect. The transmitter must report uncertainty rather than automatically executing an uncertain command again. The NFC module does not create transport connections, retries, listeners, or discovery independently.

## Receiver UI and limits

The receiver window includes an NFC Receiver section driven by the existing server snapshot, paired phone, actual active transport, and Accessibility permission. Mac unlock configuration stays in the existing credential controls.

The new protocol does not expose legacy HTTP endpoints to arbitrary callers. Old standalone `nfcPort` installations continue to require their old launcher until migrated to the combined application. Wi-Fi/Bluetooth authentication and encryption properties remain those of RemoteControl.

Opening a URL confirms handoff to macOS, not page loading. Launching a YouTube web app does not establish audible playback; YouTube may still require Play. Source and protocol tests do not establish physical NFC reading, radio fallback, peer-device delivery, or a locked-screen unlock. Those require the rebuilt native mobile application and the physical Mac/phone.
