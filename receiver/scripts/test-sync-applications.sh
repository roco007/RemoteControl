#!/bin/bash
set -euo pipefail

SCRIPT_ROOT="$(cd "$(dirname "$0")" && pwd)"
{
  cat "$SCRIPT_ROOT/sync-application-selection.swift"
  cat <<'SWIFT'

let currentBundle = "/tmp/RemoteControl combined/dist/Remote Mac Control.app"
let oldBundle = "/tmp/RemoteControl/dist/Remote Mac Control.app"
let currentExecutable = currentBundle + "/Contents/MacOS/RemoteMacReceiver"

func receiver(_ pid: Int32, _ bundlePath: String) -> SyncApplication {
    SyncApplication(
        processIdentifier: pid,
        bundleIdentifier: "com.remotemac.receiver",
        bundlePath: bundlePath,
        executablePath: bundlePath + "/Contents/MacOS/RemoteMacReceiver"
    )
}

var failures = 0
func expectSelection(_ name: String, _ applications: [SyncApplication],
                     listeners: Set<Int32>, expected: Set<Int32>) {
    do {
        let result = try syncApplicationsToQuit(
            applications: applications,
            listenerPIDs: listeners,
            executablePath: currentExecutable
        )
        guard result == expected else {
            print("FAIL: \(name): selected \(result.sorted()), expected \(expected.sorted())")
            failures += 1
            return
        }
        print("PASS: \(name)")
    } catch {
        print("FAIL: \(name): \(error)")
        failures += 1
    }
}

func expectRejected(_ name: String, _ listener: SyncApplication?) {
    let applications = [receiver(10, currentBundle)] + (listener.map { [$0] } ?? [])
    do {
        _ = try syncApplicationsToQuit(
            applications: applications,
            listenerPIDs: [20],
            executablePath: currentExecutable
        )
        print("FAIL: \(name): unrecognized listener was accepted")
        failures += 1
    } catch {
        print("PASS: \(name)")
    }
}

expectSelection("replace the old checkout listening on the selected port",
                [receiver(20, oldBundle)], listeners: [20], expected: [20])
expectSelection("leave receivers on other ports running",
                [receiver(20, oldBundle)], listeners: [], expected: [])
expectSelection("quit this checkout before replacing its bundle",
                [receiver(10, currentBundle)], listeners: [], expected: [10])
expectSelection("select this checkout and the old listener once each",
                [receiver(10, currentBundle), receiver(20, oldBundle)],
                listeners: [10, 20], expected: [10, 20])
expectRejected("reject a listener that is not a registered application", nil)
expectRejected("reject an unrelated listener before returning any apps to quit",
               SyncApplication(processIdentifier: 20, bundleIdentifier: "other.application",
                               bundlePath: oldBundle,
                               executablePath: oldBundle + "/Contents/MacOS/RemoteMacReceiver"))
expectRejected("reject a receiver identity with an executable outside its bundle",
               SyncApplication(processIdentifier: 20, bundleIdentifier: "com.remotemac.receiver",
                               bundlePath: oldBundle, executablePath: "/tmp/RemoteMacReceiver"))
expectRejected("reject a receiver with missing bundle metadata",
               SyncApplication(processIdentifier: 20, bundleIdentifier: "com.remotemac.receiver",
                               bundlePath: nil,
                               executablePath: oldBundle + "/Contents/MacOS/RemoteMacReceiver"))

if failures > 0 { exit(1) }
SWIFT
} | swift -
