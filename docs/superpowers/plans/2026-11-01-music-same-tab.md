# YouTube Music Same-Tab Playback Implementation Plan

Historical plan: the foreground `tabs.update` path below is superseded for resolved song playback by the 2026-11-02 background update in `docs/YOUTUBE_MUSIC_EXTENSION.md`. That update adds Music-scoped `scripting` and in-page playback checks.

> **For agentic workers:** Use independent file ownership and serial Swift builds. The user approved the extension approach in the conversation; execute and verify it before requesting the final browser installation permission.

**Goal:** Resolve a song to its canonical Music watch URL and navigate the existing installed Music app tab, opening an app window only when none exists.

**Architecture:** A Manifest V3 extension restricted to `https://music.youtube.com/*` uses `tabs.update` on a uniquely verified app tab. Chrome native messaging connects it to a receiver-owned Unix socket; no HTTP listener or new LAN endpoint is added. The receiver retains its native app/profile/window checks and verifies actual playback afterward.

**Tech Stack:** Swift/Foundation/Darwin, Chrome extension APIs, dependency-free JavaScript and Node tests.

**Spec:** Approved conversation: first song opens the installed app; all later songs reuse its tab, window and current account.

## Global Constraints

- Preserve all existing staged/worktree changes; do not commit or reset the user's index.
- No mobile build, install or sync.
- Music direct playback never closes an existing window or silently falls back to launching another.
- Explicit search, YouTube video and visible-ordinal commands retain their current behavior.
- Extension permissions: `nativeMessaging`, `storage`, and only the Music host; no content scripts, arbitrary JavaScript execution, cookies or broad tab access.
- Persist one extension instance ID after a time-limited installation enrollment. Reject another profile instance and mismatched installed-app profile/data directory.
- Unix directory mode0700, config/socket mode0600; validate same-user peers and native messaging origin. Never log the pairing secret.
- Each navigation ID admits one URL update. Expired, disconnected, ambiguous and uncertain requests are not replayed.

## Protocol

Chrome framing and the Unix connection use a four-byte little-endian JSON byte length, maximum16384 bytes. Extension hello is `{kind:"hello",version:1,instanceID:UUID}`. The native host checks its Chrome extension-origin argument and injects the local secret before forwarding to the receiver. Receiver acknowledgement is `{kind:"ready",version:1}`.

Receiver requests are `{kind:"request",id:UUID,operation:"inspect"|"navigate",expectedURL?:string,url?:string,expiresAt:epochMilliseconds}`. Replies are `{kind:"reply",id,ok,code?,tabCount?,tabID?,windowID?,url?}`. Only canonical HTTPS Music watch URLs with an 11-character video ID or validated playlist ID are navigation targets; existing autoplay, start, time and index parameters remain supported. Expected current URLs must belong to Music. Inspect only enumerates app-window Music tabs. Navigate retains and revalidates exact tab/window IDs and expected current URL, then updates once and focuses that exact window.

## Tasks

1. Extension worker, state and popup: write failing Node tests for exact binding, duplicate admission, expiry, disconnect, ambiguity and missing tabs; implement the worker and native-port lifecycle; run those tests.
2. Receiver IPC and native host: test frame bounds/truncation, config validation, enrollment and profile checks, single-peer lifecycle and request correlation using local temporary sockets. Implement bounded framing, same-user native host relay and receiver connection management. Wire lifecycle and the native-host CLI before AppKit startup.
3. Music router: write regressions requiring same-window direct navigation and no-close failures. Add guarded direct-navigation and no-tabs-before-launch hooks. Keep native revalidation and exact returned-window playback confirmation.
4. Installation artifacts: prepare a deterministic extension ID, staged extension and reviewable installation plan. Test that staging does not touch Chrome; implement separate reversible host installation with strict existing-file ownership checks and no secret output.
5. Run the complete Swift suite serially, extension/installer tests, signature and whitespace checks. Build the Mac receiver through `npm run sync:receiver`.
6. Present the concrete extension permissions and request the required final approval for browser installation. After approval install through Chrome UI in the registered profile, verify bridge connection, then test consecutive phone commands and unchanged Music window/tab IDs. Record observed results and limitations.
