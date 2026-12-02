#!/bin/bash
set -euo pipefail

RECEIVER_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REPO_ROOT="$(cd "$RECEIVER_ROOT/.." && pwd)"
APP_PATH="$REPO_ROOT/dist/Remote Mac Control.app"
RECEIVER_PORT="${REMOTE_MAC_PORT:-9876}"

if ! [[ "$RECEIVER_PORT" =~ ^[1-9][0-9]{0,4}$ ]] || (( RECEIVER_PORT > 65535 )); then
  printf 'Invalid REMOTE_MAC_PORT: %s\n' "$RECEIVER_PORT" >&2
  exit 1
fi

# Keep the current receiver running if the updated source fails to compile.
bash "$RECEIVER_ROOT/scripts/swift.sh" build -c release --product RemoteMacReceiver

# A copied checkout may need to replace an older receiver on the selected port.
LISTENER_PIDS="$(/usr/sbin/lsof -nP -a -iTCP:"$RECEIVER_PORT" -sTCP:LISTEN -t)" || {
  LISTENER_STATUS=$?
  if (( LISTENER_STATUS != 1 )); then
    printf 'Could not inspect listeners on port %s. No apps were stopped.\n' "$RECEIVER_PORT" >&2
    exit "$LISTENER_STATUS"
  fi
}

# Preflight every listener before quitting this checkout or a known old receiver.
{
  cat "$RECEIVER_ROOT/scripts/sync-application-selection.swift"
  cat <<'SWIFT'
import AppKit

let executablePath = URL(fileURLWithPath: CommandLine.arguments[1])
    .resolvingSymlinksInPath().path
let port = CommandLine.arguments[2]
let listenerPIDs = Set(CommandLine.arguments[3].split(whereSeparator: \.isWhitespace).compactMap { Int32($0) })
var applicationsByPID: [Int32: NSRunningApplication] = [:]
for application in NSWorkspace.shared.runningApplications {
    applicationsByPID[application.processIdentifier] = application
}
for pid in listenerPIDs {
    if let application = NSRunningApplication(processIdentifier: pid) {
        applicationsByPID[pid] = application
    }
}
let metadata = applicationsByPID.values.map {
    SyncApplication(
        processIdentifier: $0.processIdentifier,
        bundleIdentifier: $0.bundleIdentifier,
        bundlePath: $0.bundleURL?.resolvingSymlinksInPath().path,
        executablePath: $0.executableURL?.resolvingSymlinksInPath().path
    )
}
let selectedPIDs: Set<Int32>
do {
    selectedPIDs = try syncApplicationsToQuit(
        applications: metadata, listenerPIDs: listenerPIDs, executablePath: executablePath
    )
} catch {
    fputs("Cannot update receiver on port \(port): \(error)\n", stderr)
    exit(1)
}
let applications = selectedPIDs.compactMap { applicationsByPID[$0] }
for application in applications {
    if application.isTerminated { continue }
    guard application.terminate() || application.isTerminated else {
        fputs("Could not quit receiver PID \(application.processIdentifier). Quit it from its menu and retry.\n", stderr)
        exit(1)
    }
}

let deadline = Date().addingTimeInterval(10)
while applications.contains(where: { !$0.isTerminated }) && Date() < deadline {
    RunLoop.current.run(until: Date().addingTimeInterval(0.1))
}
guard applications.allSatisfy({ $0.isTerminated }) else {
    fputs("Receiver did not quit within 10 seconds. Its app bundle was not replaced.\n", stderr)
    exit(1)
}
SWIFT
} | swift - "$APP_PATH/Contents/MacOS/RemoteMacReceiver" "$RECEIVER_PORT" "$LISTENER_PIDS"

if /usr/sbin/lsof -nP -iTCP:"$RECEIVER_PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  printf 'Port %s is still in use. Quit the other receiver/process and retry.\n' "$RECEIVER_PORT" >&2
  exit 1
fi

# The second Swift build is incremental; reuse the existing packaging/signing flow.
bash "$RECEIVER_ROOT/scripts/package.sh"
/usr/bin/open -n \
  --env "REMOTE_MAC_PORT=$RECEIVER_PORT" \
  --env "REMOTE_MAC_ALLOWED_ORIGINS=${REMOTE_MAC_ALLOWED_ORIGINS:-}" \
  "$APP_PATH"

printf 'Updated and opened %s\n' "$APP_PATH"
