# YouTube Music and YouTube extension setup

The extension lets the Mac receiver play songs, videos, and playlists inside the corresponding installed YouTube Music or YouTube app while your current Mac app keeps focus. Each service has its own tab binding. It is separate from the phone app. The receiver resolves spoken names anonymously; the extension checks the requested video or playlist ID and actual player state in the selected app.

Preparation does not install anything into Chrome. Installation, loading the unpacked extension, and granting its permissions are separate explicit steps after reviewing the generated package.

## Prepare and review

From the repository root:

```sh
node scripts/prepare-music-extension.mjs
```

This copies the extension's runtime files to `dist/youtube-music-extension/` and writes `installation-plan.json` there. The plan lists source files and hashes, permissions, extension ID, planned installation paths, the receiver executable, and the registered profile of the installed **YouTube Music.app**. It reads installed app metadata and Chrome's app registration; it does not read browser cookies or change a profile.

To prepare a candidate without changing an already loaded extension directory, use `node scripts/prepare-music-extension.mjs --stage-name youtube-video-extension-review`. The package is written under `dist/youtube-video-extension-review/`. When YouTube.app is installed, the plan also records its registered profile and checks that it matches Music's paired Chrome profile. Installation rechecks both app registrations before writing local helper files.

The stable extension ID is **`bkpofaclimopjhnfliieflokekfdgkeo`**. Its manifest contains a public key; no corresponding private key is retained. Chrome uses the manifest key to keep an unpacked extension's ID stable. [Chrome manifest key documentation](https://developer.chrome.com/docs/extensions/reference/manifest/key).

Review these permissions before proceeding:

| Permission | Purpose |
| --- | --- |
| `nativeMessaging` | Connect to the local host `com.remotemac.youtube_music`, which forwards requests to the running Mac receiver. |
| `storage` | Keep this profile's extension instance ID and bounded tab/request state. |
| `scripting` | Run packaged navigation and playback-check functions inside the bound app tab without focusing its window. |
| `https://music.youtube.com/*` | Inspect and control the bound YouTube Music app tab. |
| `https://www.youtube.com/*` | Inspect and change playback in the separately bound YouTube app tab. |

There is no all-sites, `tabs`, cookie, history, or browser-management permission. Version 1.3 adds the exact `www.youtube.com` host to the existing Music scope. It does not accept arbitrary script text from the receiver or pages. The additional YouTube access requires approval before reloading the installed extension. [Chrome permission updates](https://developer.chrome.com/docs/extensions/develop/concepts/declare-permissions#permissions-with-warnings).

The receiver configuration and native host allow only the extension ID above. User-level native host registration is shared by Chrome profiles, so load this extension **only in the profile named in the plan**. The receiver pins the first enrolled extension instance; the extension cannot independently prove its Chrome profile name.

The installer currently supports Google Chrome's standard user-data directory, `~/Library/Application Support/Google/Chrome`. Guest/System profiles, missing app registrations, modified staged files, and unsafe installation paths are rejected.

## Install after permission approval

First ensure the reviewed receiver build exists at `dist/Remote Mac Control.app/Contents/MacOS/RemoteMacReceiver`. The installer does not build, launch, replace, or restart the receiver.

```sh
node scripts/install-music-extension.mjs
```

This explicit command rechecks the staged package and the registered app profiles, then writes only:

- `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.remotemac.youtube_music.json`
- `~/Library/Application Support/RemoteMacControl/music-native-host`
- `~/Library/Application Support/RemoteMacControl/music-bridge.json`
- `~/Library/Application Support/RemoteMacControl/music-extension-install.json`

The native host manifest allows exactly `chrome-extension://bkpofaclimopjhnfliieflokekfdgkeo/`. Its executable wrapper runs the stable receiver binary with `--music-native-host`; it does not open the main application. This follows Chrome's documented macOS native-host registration and exact-origin allowlist. [Chrome native messaging documentation](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging).

The receiver support directory and executable wrapper are private to the current user (`0700`); configuration and receipt files use `0600`. A new configuration contains a random local pairing secret and a ten-minute enrollment deadline. Secrets are never printed or included in the staged plan. The receiver's `music.sock` is managed by the receiver, not these scripts.

Restart Remote Mac Control after installing the local helper so the receiver opens its private socket. Then, in the Chrome profile named in the plan, open `chrome://extensions`, enable Developer mode, choose **Load unpacked**, and select `dist/youtube-music-extension`. Verify the ID above. Open the extension's popup to connect while the receiver is running and the enrollment window is active. Loading an unpacked extension and accepting its YouTube and Music site access are the explicit browser permission step; the installer never edits Chrome's Preferences or installs the extension silently.

If an unpaired enrollment expires, rerunning the explicit installer creates a fresh ten-minute window and rotates that unused secret. Updating an already paired installation for the same extension, profile, and user-data directory preserves its pairing secret and pinned instance. A different binding is rejected rather than silently replacing the pairing.

## Behavior and limits

For resolved playback in an existing app window, the receiver bypasses native window activation and focused Accessibility controls. The bridge retains the exact app tab and window, revalidates its expected URL, and runs one packaged function in that tab's main frame. Dedicated page adapters dispatch the site's internal navigation event with a validated watch endpoint. This changes playback within the same document instead of reloading the page, avoiding the ordinary Leave-app prompt. Neither a window-focus call nor tab activation is part of this path.

Say `Play arijit singh playlist` to select the first valid playlist play endpoint from Music's search suggestions. The receiver recognizes `playlist`, `playlists`, and `play list` as whole words, reads `watchPlaylistEndpoint.playlistId`, and builds `https://music.youtube.com/watch?list=<playlistID>`. It scans the returned sections in order rather than relying on fixed array positions. A playlist request without a playable playlist result fails; it cannot silently choose a song. Ordinary song requests continue to use `watchEndpoint.videoId` and `watch?v=<videoID>`. Each new song or playlist replaces playback in the same bound tab in the background. `Search arijit singh playlist on YouTube Music` remains search-only.

Say `Play bb ki vines latest video` to resolve YouTube's first eligible video search result and use `https://www.youtube.com/watch?v=<videoID>`. The existing phone parser removes the command's trailing video marker and preserves the rest of the query. `Latest` is a search keyword, not a verified upload-date or channel filter. `Play bb ki vines playlist on YouTube` requests a playlist; unqualified playlist commands retain the Music default. YouTube searches use the anonymous `youtubei/v1/search` endpoint and scan the primary item sections in returned order. A YouTube playlist preserves its first playable video and playlist ID in `https://www.youtube.com/watch?v=<videoID>&list=<playlistID>` and verifies both. A missing first video or a direct list-only YouTube URL fails before navigation; Music's list-only playlist URLs remain supported. Playlist requests cannot substitute individual video results. Explicit `Search ... on YouTube` remains search-only.

Every new native bridge request identifies `music` or `youtube`, and the reply must echo that service. Exact origins, tab bindings, navigation proofs, and request records are separated by service. Missing-service requests from older receivers remain Music-only. The existing local pairing remains unchanged, and both installed apps must use its enrolled Chrome profile.

Separate read-only player checks must confirm the requested video, or the requested playlist with a valid playing track, and advancing playback in the same tab, window, and document before the phone receives success. Navigation is never retried after an uncertain effect. Missing, ambiguous, changed, disconnected, or expired state stops the request; there is no foreground fallback for an existing tab. Explicit search and visible-result commands retain their current behavior.

When no matching app tab exists, the receiver launches that service's registered app once, waits for its page to load, confirms playback, and minimizes that exact window. The first launch can briefly appear before minimization. Existing windows keep their current state. Minimization uses only the bound window ID and a fresh playback check; failure to confirm it is reported separately from successful playback. Minimization itself requires no additional extension permission. [Chrome window updates](https://developer.chrome.com/docs/extensions/reference/api/windows#method-update).

Resolved Music song commands and direct Music playback links also run while the current Mac session is locked or its display is asleep, over the existing authenticated connection. This path does not wake the display or unlock the Mac. Actual system sleep still cancels work and disconnects the receiver; the Mac must remain awake and connected to receive commands. Explicit searches, visible-result selection, and other foreground controls are outside this background playback path. [Apple sleep settings](https://support.apple.com/en-nz/guide/mac-help/mchle41a6ccd/mac).

The search and page navigation/player methods are internal YouTube behavior, not a stable public API. A site change can require an update. Errors must be reported rather than claiming success from the URL alone. YouTube content checks exclude active or unknown ad state. The Chrome API used to run the packaged functions requires both `scripting` and the corresponding site's host permission. [Chrome scripting documentation](https://developer.chrome.com/docs/extensions/reference/api/scripting).

## Voice player controls

The phone's Voice Control sends dedicated player actions. `Next video` and `Previous video` target YouTube; song controls target Music.

| Voice command | YouTube action |
| --- | --- |
| `Next video` | Play YouTube's next queue item or next recommended video. |
| `Previous video` | Play the previous available playlist item, without merely rewinding the current video. |

`Play the next video on YouTube` and `Play the previous video on YouTube` are also accepted. These controls use the existing YouTube app tab in the background. They require a loaded player and an available destination; a missing previous item reports an error without using browser history. They do not open another window or activate YouTube. Confirmation requires a different video and advancing content playback in the same tab, window, and document. Version 1.4 adds these controls without changing extension permissions.

| Voice command | Music action |
| --- | --- |
| `Play` | Resume the current song. |
| `Pause` | Pause the current song. |
| `Next song` | Advance through Music's queue. |
| `Previous song` | Use Music's previous-track control. |
| `Volume up` / `Volume down` | Adjust the Music player's volume. |
| `Set music volume to 30 percent` | Set the player's volume to the requested percentage. |
| `Mute music` / `Unmute music` | Set the player's mute state. |

These commands use the existing installed Music app without bringing it forward. `Play` and `Pause` set the requested state, so repeating either does not toggle it. `Play <song name>` still selects a new song. Player controls require an existing loaded Music player; they do not launch an empty app or send a keyboard fallback. The Mac's master volume and the generic Sound/Light widget controls retain their existing behavior. Explicit video play/pause remains the foreground video shortcut.

The player-control voice phrases require the updated phone parser as well as the matching receiver and extension. Playlist playback uses the existing `PLAY_YOUTUBE_MUSIC` query and needs only the receiver and extension update when that parser is already installed. Updating the receiver alone cannot otherwise change how an already installed phone interprets speech. Phone builds/installations remain a separate manual step.

Tests and staging do not prove background playback in the installed apps. Live acceptance requires successive media requests with another Mac app in front, unchanged tab/window identity for each service, confirmed playback, and no app activation during requests that reuse a window. Test video-to-playlist and playlist-to-video replacement separately from Music playback. Cold-launch acceptance additionally requires verified minimization after playback. Locked/display-off acceptance requires an actual phone command during that state, with the user unlocking the Mac manually afterward. Record live evidence separately from source checks.

## Update, remove, or restore

For an extension update, prepare and review the new package, rerun the installer, then use Chrome's **Reload** control for the unpacked extension in the same profile. The installer backs up its previous owned files before an update. It refuses unrelated or modified installation files.

```sh
node scripts/uninstall-music-extension.mjs
```

Uninstall saves a private backup under `~/Library/Application Support/RemoteMacControl/music-extension-backups/`, then removes only its owned native manifest, wrapper, configuration, and receipt. It does not delete Chrome profiles, the installed Music app, the receiver socket, or unrelated files. It still works if the staged extension or app build has been removed. Remove the unpacked extension through Chrome separately and restart the receiver to end any already-open bridge session.

The command prints the backup directory, never its contents. Backups contain local pairing material and must remain private. To restore after reviewing the same prepared package and profile:

```sh
node scripts/install-music-extension.mjs --restore '/absolute/path/printed/by/uninstall'
```

Restore validates the owned backup and receiver binding and refuses to overwrite an existing installation. It preserves the backed-up paired identity. An expired, unpaired restore still needs a subsequent explicit installer run before enrollment.

## Source checks

```sh
node --test scripts/music-extension.test.mjs
node --test browser-extension/youtube-music/tests/*.test.mjs
```

Installer tests use temporary home directories, synthetic app registrations, and a harmless fixture executable. They exercise staging without profile writes, permissions, shell-safe argument forwarding, paired updates, enrollment expiry, modified/unowned file rejection, and backup/restore. They never install into the actual Chrome profile.
