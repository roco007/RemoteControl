# NFC integration architecture

The implementation follows `instr.md` in this checkout. The two source projects remain unchanged. Existing staged and unstaged RemoteControl changes are preserved.

## Discovery and ownership

| Source | Existing behavior | RemoteControl destination |
| --- | --- | --- |
| nfcport `tag-routing.ts`, `mapping-editor.ts` | Serial-keyed named tags, ordered client/server actions, legacy array and `ationType` formats | `transmitter/nfc` domain and editor |
| nfcport `action-batch.ts` | Sequential execution, continue after failures, per-action outcomes | NFC controller using one shared ConnectionManager |
| nfcport tag cards and action editor | Scan, add/edit/delete, expand, run one/all, app suggestions, JSON import/export | NFC tab using existing theme and app picker |
| nfcport `server-mapping-api.ts`, `use-server-mappings.ts` | SQL-backed server profile CRUD | Versioned local JSON service, no HTTP/backend calls |
| nfcport backend tag mapping/polling | Remote tag document, account/API-key settings | Local tag document with explicit JSON import/export; no account or polling requirement |
| nfcport native tag dispatch | Serial read, cold launch, foreground listening; no tag-writing implementation exists | Transport-free native NFC reader/intent bridge |
| testServer `/open`, `/open-url`, `/play` | Mac app/URL/YouTube launch | Existing acknowledged `system_action` and native launchers |
| testServer `/apps` | Mac app catalog/icons | Existing paginated `apps_list` protocol |
| testServer `/unlock` | Unlock only | New acknowledged `unlock` action; existing `lock` toggle unchanged |
| testServer `/health`, `/unlock/status` | Liveness, process identity, Accessibility check without keys | Authenticated `receiver_status` on existing session |
| testServer listener/auth/Bluetooth bridge | Standalone HTTP and Bluetooth service | Not imported; existing RemoteControl receiver lifecycle, pairing, framing, session gate and deduplication |

## Data flow

Tag serial -> local mapping -> ordered action runner -> ConnectionManager -> existing Wi-Fi-first/Bluetooth-fallback transport -> ReceiverSessionCoordinator -> existing native action pipeline -> correlated acknowledgement.

Phone app/URL actions use the existing mobile launcher. Third-party HTTP triggers remain HTTP-only and never open a browser. Editing/importing a trigger preserves its type and destination. At execution, exact legacy testServer routes on the selected receiver host are translated to shared receiver commands; unrelated HTTP endpoints are not reinterpreted.

Connection host/port/Bluetooth remain authoritative in `services/settings.ts` (`remote-mac.settings.v1`). NFC tag mappings and legacy named server profiles use a separately versioned local document, without duplicating an active connection configuration. The phone uses the existing connection settings to select its Mac. Legacy port 3001 is not used as a second server.

## Compatibility decisions

- Preserve NFC serial normalization, legacy tag/action formats and unknown document fields where possible.
- Retain legacy `serverBaseUrl` as import metadata; server actions execute through the user's selected, paired RemoteControl receiver. Do not silently connect to an unpaired legacy host.
- Imported server actions naming a different host fail with an explicit rebind message. The editor's **Use connected Mac** control removes that legacy destination only after the user saves the draft.
- Every action list captures its receiver identity once. Changing Macs cannot redirect later steps, including after an asynchronous app lookup. A Wi-Fi address is associated with a Bluetooth receiver only after authenticated Wi-Fi confirms that identity; otherwise an imported address requires explicit rebinding or one Wi-Fi connection.
- A cold Android tag enters a transparent, immediately finishing NFC dispatcher. A short foreground service starts a React Native Headless JS task without mounting the Remote Mac screen. The task loads the saved mapping and uses the same process-wide ConnectionManager as the visible controls, with Wi-Fi first and saved Bluetooth fallback. No second transport or credential store is introduced.
- Background NFC temporarily leases connection ownership from the native gesture service. Pending gesture operations reject the scan instead of competing or replaying. BLE background connections require permissions and bonding already completed during setup. The task releases its connection and restores the prior gesture policy when finished.
- The task has a 70-second JS budget (also bounded by scan age) and a 90-second native service deadline. Every dispatch checks an absolute deadline; expired native/JS work cannot launch a late action. The service is `START_NOT_STICKY`, with no retries or persisted action queue. A held tag is shared across foreground and background admission gates.
- Save and pair once, then scan with the Android phone unlocked: a **Mac / Open URL / https://www.youtube.com/** action opens YouTube on the Mac without opening Remote Mac on the phone. A short system service notification may appear. Android must be allowed to dispatch NFC to this app; competing handlers or OS NFC restrictions still apply.
- Use a blank technology tag or a text/MIME tag dispatched to Remote Mac. Save the YouTube URL in the tag's **Mac action mapping**, not as a web URL written onto the physical tag: Android can send URL-encoded tags directly to the phone browser before NFC technology matching. This matches the source app's MIME/technology filters; the integration does not register as a general web-link handler.
- Mac actions and HTTP-only triggers run headlessly. Phone app/URL actions are reported as requiring the foreground NFC section, because Android does not reliably allow an app launch from a background service; later definitive-failure steps still continue.
- When a phone app/URL action opens another app and more actions remain, the list pauses. Return to Remote Mac and choose **Continue NFC actions**, or **Stop remaining actions**. Continuing waits for the existing connection manager to recover and never sends through a parallel background connection.
- Android automatic re-admission requires physical tag removal. Manual reads retain the same presentation latch through editing. Restored/history launch intents and service redelivery are discarded; fresh background scans are admitted once and never queued behind an active batch.
- No tag write/erase feature is claimed: neither source implements it. iOS requires an interactive NFC session; browser cannot read native tags.
- Unknown delivery remains visible and requires explicit recovery. Never replay side effects after reconnect or restart.

## Validation boundaries

Baseline: TypeScript passes; 30 JavaScript test files / 603 tests pass before migration.

Automated acceptance covers local persistence/recovery, schema compatibility, action ordering, transport failover and no-replay behavior, strict shared protocol, receiver commands, native compilation and web export. Physical tag reads, Bluetooth radio loss/pairing, locked-screen unlock and mobile lifecycle behavior require device testing and will be reported separately.

## Mobile UI and local configuration

`NfcScreen.tsx` opens directly to tag scanning and saved actions. The phone has no Receiver pane or Transmitter/Receiver labels. The connection chip opens the existing Mac connection settings. Tag names and chevrons expand cards; the separate run icon executes saved actions in order. Individual action controls show progress and errors. Editing and JSON import pause automatic scanning; the explicit scan control only reads a serial. The editor supports tag/action CRUD, action reordering, the existing phone/Mac app picker, draft save/discard, file or pasted JSON import with preview, and tag/settings file export. Saved server profiles remain in compatible settings backups; their former Receiver-pane editor is no longer displayed.

`localConfig.ts` is the only NFC document persistence owner. Its `remote-mac.nfc.v1` AsyncStorage value is deterministic JSON:

```json
{
  "schemaVersion": 1,
  "tags": {},
  "servers": [{ "id": 1, "serverName": "Desk Mac", "ipAddress": "192.168.1.5" }]
}
```

Writes are serialized and published to subscribers only after storage succeeds. Missing fields receive defaults; invalid JSON is backed up before recovery; unsupported future schema versions remain untouched. Unknown document, tag, action, and profile fields survive editing. Profile updates preserve stable IDs. The service has no backend URL, SQL client, API key, HTTP request, polling loop, or synchronization job.

The existing `remote-mac.settings.v1` document remains the sole source for the active host, port, transport mode and Bluetooth peer. The NFC header's connection chip opens those settings. Legacy profile data and migration helpers remain compatible with existing backups, but no profile editor appears on the NFC screen. Saved profiles do not create connections or transport managers.

## Added dependencies and focused validation

- `expo-document-picker` (`~58.0.4`): native JSON file selection.
- `expo-file-system` (`~58.0.13`): bounded import reads and export file creation.
- `expo-sharing` (`~58.0.21`): share/export the completed JSON file on native devices.

These Expo-aligned packages preserve the source file import/export workflow. Native NFC reading uses the local module and adds no third-party NFC or connectivity dependency.

Coverage includes legacy schema handling, unchanged third-party triggers, duplicate serial rejection, ordered action failures, concurrent local updates, process-restart persistence, corrupt backup/recovery, future-version preservation, failed-write recovery, profile validation/extensions, and awaiting file bytes before sharing. See [NFC_VERIFICATION.md](NFC_VERIFICATION.md) for final checks and device boundaries.
