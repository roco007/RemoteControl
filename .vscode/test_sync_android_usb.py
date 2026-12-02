"""Behavior tests for the manual USB sync helper; no Android tools are invoked."""

import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import zipfile


SPEC = importlib.util.spec_from_file_location(
    "sync_android_usb", Path(__file__).with_name("sync-android-usb.py")
)
sync = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(sync)


class ToolEnvironmentTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.bin = self.root / "bin"
        self.sdk = self.root / "sdk"
        self.java = self.root / "java"
        for relative in (
            "bin/node", "bin/npm", "bin/git", "bin/eas",
            "sdk/build-tools/37.0.0/aapt", "sdk/build-tools/37.0.0/apksigner",
            "sdk/platform-tools/adb", "java/bin/javac", "node_modules/expo/bin/cli",
        ):
            path = self.root / relative
            path.parent.mkdir(parents=True, exist_ok=True)
            path.touch()
            path.chmod(0o755)
        self.environment = {
            "PATH": str(self.bin), "NVM_DIR": str(self.root / "nvm"),
            "NODE_BINARY": str(self.bin / "node"), "EAS_BINARY": str(self.bin / "eas"),
            "ANDROID_HOME": str(self.sdk), "JAVA_HOME": str(self.java),
        }
        self.probes = []

    def capture_probe(self, args, *, env=None, cwd=None):
        self.probes.append((args, env))
        if Path(args[0]).name == "node":
            return "v22.23.2\n"
        if Path(args[0]).name == "javac":
            return "javac 17.0.13\n"
        if str(args[0]) == "/usr/libexec/java_home":
            return str(self.java)
        raise AssertionError(f"Unexpected tool probe: {args}")

    def test_vscode_debugger_handoff_is_removed_from_build_and_probe_environments(self):
        node_options = '--max-old-space-size=6144 --require "/VS Code/ms-vscode.js-debug/src/bootloader.js"'
        inherited = {**self.environment, "NODE_OPTIONS": node_options,
                     "VSCODE_INSPECTOR_OPTIONS": '{"autoAttachMode":"always","inspectorIpc":"/debug-ipc"}'}
        with patch.dict(sync.os.environ, inherited, clear=True), patch.object(sync, "ROOT", self.root), \
                patch.object(sync, "capture", side_effect=self.capture_probe):
            env, *_ = sync.tools_environment()
            self.assertNotIn("VSCODE_INSPECTOR_OPTIONS", env)
            self.assertEqual(env["NODE_OPTIONS"], node_options)
            self.assertEqual(sync.os.environ["VSCODE_INSPECTOR_OPTIONS"], inherited["VSCODE_INSPECTOR_OPTIONS"])
        self.assertTrue(self.probes)
        for args, probe_env in self.probes:
            with self.subTest(tool=Path(args[0]).name):
                self.assertIs(probe_env, env)
                self.assertNotIn("VSCODE_INSPECTOR_OPTIONS", probe_env)

    def test_regular_node_options_are_unchanged_without_debugger_injection(self):
        node_options = "--max-old-space-size=6144 --use-system-ca"
        with patch.dict(sync.os.environ, {**self.environment, "NODE_OPTIONS": node_options}, clear=True), \
                patch.object(sync, "ROOT", self.root), patch.object(sync, "capture", side_effect=self.capture_probe):
            env, *_ = sync.tools_environment()
        self.assertEqual(env["NODE_OPTIONS"], node_options)
        self.assertNotIn("VSCODE_INSPECTOR_OPTIONS", env)


class UsbDeviceSelectionTests(unittest.TestCase):
    def test_selects_one_authorized_usb_phone(self):
        output = (
            "List of devices attached\n"
            "PHONE123 device usb:1-2 product:phone model:Phone transport_id:1\n"
        )
        self.assertEqual(sync.choose_usb_device(output), "PHONE123")

    def test_multiple_usb_phones_require_serial(self):
        output = (
            "FIRST device usb:1-2 product:phone transport_id:1\n"
            "SECOND device usb:1-3 product:phone transport_id:2\n"
        )
        with self.assertRaisesRegex(sync.SyncError, "Multiple USB phones"):
            sync.choose_usb_device(output)
        self.assertEqual(sync.choose_usb_device(output, "SECOND"), "SECOND")

    def test_rejects_unauthorized_and_offline_usb_phones(self):
        for state in ("unauthorized", "offline"):
            with self.subTest(state=state):
                output = f"PHONE123 {state} usb:1-2 transport_id:1\n"
                with self.assertRaisesRegex(sync.SyncError, state):
                    sync.choose_usb_device(output)
                with self.assertRaisesRegex(sync.SyncError, state):
                    sync.choose_usb_device(output, "PHONE123")

    def test_wireless_devices_and_emulators_are_not_usb_candidates(self):
        entries = (
            "192.168.1.25:5555 device product:phone model:Phone transport_id:2",
            "adb-PHONE123-example._adb-tls-connect._tcp device product:phone transport_id:3",
            "emulator-5554 device product:sdk_gphone64_arm64 model:sdk_gphone64_arm64 transport_id:4",
        )
        for entry in entries:
            with self.subTest(entry=entry):
                with self.assertRaisesRegex(sync.SyncError, "No USB phone"):
                    sync.choose_usb_device(entry)
                with self.assertRaisesRegex(sync.SyncError, "was not found"):
                    sync.choose_usb_device(entry, entry.split()[0])

    def test_ignores_wireless_and_emulator_when_usb_phone_is_present(self):
        output = (
            "192.168.1.25:5555 device product:phone transport_id:1\n"
            "PHONE123 device usb:1-2 product:phone transport_id:2\n"
            "emulator-5554 device product:sdk_gphone64_arm64 transport_id:3\n"
        )
        self.assertEqual(sync.choose_usb_device(output), "PHONE123")

    def test_requested_missing_usb_serial_is_rejected(self):
        with self.assertRaisesRegex(sync.SyncError, "was not found"):
            sync.choose_usb_device("PHONE123 device usb:1-2", "MISSING")


class UpdateVersionTests(unittest.TestCase):
    def test_same_version_and_increased_version_are_allowed(self):
        installed = {"versionCode": 42}
        for candidate in (42, 43):
            with self.subTest(candidate=candidate):
                sync.ensure_update_version(installed, candidate)

    def test_first_install_is_allowed(self):
        sync.ensure_update_version(None, 1)

    def test_downgrade_is_rejected(self):
        with self.assertRaisesRegex(sync.SyncError, "newer versionCode"):
            sync.ensure_update_version({"versionCode": 42}, 41)


class SourceSnapshotTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name) / "checkout"
        self.root.mkdir()
        self.stage = Path(self.temporary.name) / "stage"
        self.stage.mkdir()
        self.git("init", "--quiet")
        self.write(
            ".gitignore",
            "node_modules/\ntransmitter/android/\ntransmitter/ios/\n"
            ".env*\ncredentials.json\n*.keystore\n*.jks\n*.p12\n*.p8\n"
            "*.mobileprovision\n*.provisionprofile\n",
        )
        self.write("package.json", '{"private":true}\n')
        self.write("transmitter/App.tsx", "export default 'committed app';\n")
        self.write("transmitter/app.config.ts", "export default {version: '1.0.0'};\n")
        self.write("shared/protocol.ts", "export const protocol = 1;\n")
        self.native_path = "transmitter/modules/example/android/src/Example.kt"
        self.write(self.native_path, "class Example\n")
        self.write("receiver/main.swift", "print(\"separate receiver\")\n")
        self.write(".vscode/settings.json", "{}\n")
        self.git("add", ".")
        self.git(
            "-c", "user.name=USB Sync Test", "-c", "user.email=usb-test@example.invalid",
            "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "fixture",
        )
        (self.root / "node_modules").mkdir()

        original_capture = sync.capture

        def capture_in_fixture(args, *, env=None, cwd=None):
            # capture's default cwd is bound when the production module is imported.
            return original_capture(args, env=env, cwd=self.root if cwd is None else cwd)

        self.addCleanup(patch.stopall)
        patch.object(sync, "ROOT", self.root).start()
        patch.object(sync, "capture", side_effect=capture_in_fixture).start()

    def git(self, *args):
        return subprocess.run(
            ["git", *args], cwd=self.root, check=True, text=True,
            stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        ).stdout

    def write(self, relative, content):
        path = self.root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)
        return path

    def test_stages_current_unstaged_and_untracked_sources(self):
        updated = "export default 'current unstaged app';\n"
        untracked = "export const newFeature = true;\n"
        self.write("transmitter/App.tsx", updated)
        self.write("transmitter/new-feature.ts", untracked)
        self.write(self.native_path, "class Example { val current = true }\n")
        manifest = sync.stage_sources(self.stage)

        self.assertEqual((self.stage / "transmitter/App.tsx").read_text(), updated)
        self.assertEqual((self.stage / "transmitter/new-feature.ts").read_text(), untracked)
        self.assertEqual(
            manifest["transmitter/App.tsx"], hashlib.sha256(updated.encode()).hexdigest()
        )
        self.assertEqual(
            (self.stage / self.native_path).read_bytes(), (self.root / self.native_path).read_bytes()
        )
        self.assertIn(self.native_path, manifest)
        self.assertNotIn("receiver/main.swift", manifest)
        self.assertNotIn(".vscode/settings.json", manifest)
        self.assertTrue((self.stage / "node_modules").is_symlink())
        self.assertEqual((self.stage / "node_modules").resolve(), (self.root / "node_modules").resolve())
        sync.verify_current_sources(manifest)

    def test_generated_projects_and_force_tracked_credentials_are_excluded(self):
        excluded = (
            "transmitter/android/app/build.gradle",
            "transmitter/ios/Project.xcodeproj/project.pbxproj",
            ".env", "transmitter/.env.local", "transmitter/credentials.json",
            "transmitter/release.keystore", "shared/key.jks", "shared/certificate.p12",
            "shared/signing.p8", "shared/app.mobileprovision", "shared/app.provisionprofile",
        )
        for relative in excluded:
            self.write(relative, "synthetic excluded fixture\n")
        self.git("add", "--force", *excluded)
        manifest = sync.stage_sources(self.stage)

        for relative in excluded:
            with self.subTest(relative=relative):
                self.assertNotIn(relative, manifest)
                self.assertFalse((self.stage / relative).exists())
        self.assertIn(self.native_path, manifest)
        self.assertTrue((self.stage / self.native_path).is_file())

    def test_source_edit_after_staging_is_rejected(self):
        manifest = sync.stage_sources(self.stage)
        self.write("transmitter/App.tsx", "export default 'changed during build';\n")
        with self.assertRaisesRegex(sync.SyncError, "Source changed during the build"):
            sync.verify_current_sources(manifest)

    def test_untracked_source_addition_after_staging_is_rejected(self):
        manifest = sync.stage_sources(self.stage)
        self.write("shared/added.ts", "export const added = true;\n")
        with self.assertRaisesRegex(sync.SyncError, "added or removed"):
            sync.verify_current_sources(manifest)

    def test_source_removal_after_staging_is_rejected(self):
        manifest = sync.stage_sources(self.stage)
        (self.root / "shared/protocol.ts").unlink()
        with self.assertRaisesRegex(sync.SyncError, "added or removed"):
            sync.verify_current_sources(manifest)


class BuildVerificationTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.local = Path(self.temporary.name)
        self.root = self.local / "build"
        self.generated = self.root / "transmitter/android/app/build/generated"
        self.bundle = self.generated / "assets/react/release/index.android.bundle"
        self.bundle.parent.mkdir(parents=True)
        self.bundle.write_bytes(b"compiled Hermes fixture")
        self.source_map = self.generated / "sourcemaps/react/release/index.android.bundle.packager.map"
        self.source_map.parent.mkdir(parents=True)
        self.app = "transmitter/App.tsx"
        self.asset = "transmitter/assets/themes/symbiote-pad.png"
        self.native = "transmitter/modules/example/android/src/Example.kt"
        self.inputs = {
            self.app: b"export default 'current app';\n",
            self.asset: b"\x89PNG\r\n\x1a\n\x00\xffbinary image fixture",
            self.native: b"class Example\n",
        }
        for relative, content in self.inputs.items():
            path = self.root / relative
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(content)
        self.manifest = {
            relative: hashlib.sha256(content).hexdigest()
            for relative, content in self.inputs.items()
        }
        # Metro deliberately emits empty sourcesContent for js/module/asset.
        self.contents = [self.inputs[self.app].decode(), ""]
        self.apk = self.local / "app.apk"
        self.write_apk()
        self.capture = patch.object(sync, "capture", return_value=(
            "package: name='com.example.app' versionCode='27' versionName='1.0.26'\n"
            "native-code: 'arm64-v8a'\n"
        ))
        self.capture.start()
        self.addCleanup(self.capture.stop)

    def write_apk(self, bundle=None):
        with zipfile.ZipFile(self.apk, "w") as archive:
            archive.writestr("assets/index.android.bundle", self.bundle.read_bytes() if bundle is None else bundle)

    def verify(self):
        self.source_map.write_text(json.dumps({
            "sources": [str(self.root / self.app), str(self.root / self.asset)],
            "sourcesContent": self.contents,
        }))
        return sync.verify_build(
            self.apk, self.local, self.manifest, "1.0.26", 27,
            "com.example.app", self.local / "build-tools", {},
        )

    def test_png_with_empty_metro_source_content_verifies_its_build_input(self):
        report = self.verify()
        self.assertEqual(report["assetInputsVerified"], 1)
        self.assertEqual(report["bundledSourcesVerified"], 1)
        self.assertEqual(report["nativeInputsVerified"], 1)
        self.assertTrue(report["packagedBundleVerified"])

    def test_changed_png_build_input_is_rejected(self):
        (self.root / self.asset).write_bytes(b"\x89PNG\r\n\x1a\nchanged image")
        with self.assertRaisesRegex(sync.SyncError, "Asset build input mismatch"):
            self.verify()

    def test_missing_png_build_input_is_rejected(self):
        (self.root / self.asset).unlink()
        with self.assertRaisesRegex(sync.SyncError, "Asset build input mismatch"):
            self.verify()

    def test_png_variant_without_its_own_source_map_entry_is_verified(self):
        relative = "transmitter/assets/themes/symbiote-pad@2x.png"
        path = self.root / relative
        path.write_bytes(self.inputs[self.asset])
        self.manifest[relative] = sync.digest(path)
        self.assertEqual(self.verify()["assetInputsVerified"], 2)
        path.write_bytes(b"stale variant")
        with self.assertRaisesRegex(sync.SyncError, "Asset build input mismatch"):
            self.verify()

    def test_empty_javascript_source_is_still_rejected(self):
        self.contents[0] = ""
        with self.assertRaisesRegex(sync.SyncError, "Bundled source mismatch: transmitter/App.tsx"):
            self.verify()

    def test_changed_javascript_source_is_still_rejected(self):
        self.contents[0] = "export default 'stale app';\n"
        with self.assertRaisesRegex(sync.SyncError, "Bundled source mismatch: transmitter/App.tsx"):
            self.verify()

    def test_mismatched_packaged_bundle_is_still_rejected(self):
        self.write_apk(b"different compiled app")
        with self.assertRaisesRegex(sync.SyncError, "Packaged JavaScript does not match"):
            self.verify()

    def test_changed_native_build_input_is_still_rejected(self):
        (self.root / self.native).write_text("class StaleExample\n")
        with self.assertRaisesRegex(sync.SyncError, "Native build input mismatch"):
            self.verify()


if __name__ == "__main__":
    unittest.main()
