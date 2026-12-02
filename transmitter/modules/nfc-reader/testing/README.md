# Android headless smoke test

`NfcHeadlessSmokeTest.java` tests the real bundled JavaScript and private native service without creating any activity. The first test sends a fresh random unknown identifier, expects the JavaScript completion callback within 75 seconds, and verifies that ReactHost started. The second writes a tag and empty Wi-Fi configuration into the isolated QA package's AsyncStorage before JS starts, then asserts that the native gesture and Bluetooth leases were acquired and released. Its Mac URL cannot run because the fixture has no receiver address or Bluetooth peer. Fixture writes refuse any package other than `com.remotemac.transmitter.nfcqa`.

These tests do not emulate the NFC radio, a physical Tag parcel, Android's NFC resolver, or peer-device command delivery.

Use an Android device, an installed JDK/SDK, and a bundled release build. Preserve the normal production APK separately before applying this generated-only QA setup. The fixture belongs in the generated app's instrumentation source set, never the production source set. From `transmitter`:

```sh
npx expo prebuild --platform android --no-install
mkdir -p android/app/src/androidTest/java/com/remotemac/transmitter
cp modules/nfc-reader/testing/NfcHeadlessSmokeTest.java android/app/src/androidTest/java/com/remotemac/transmitter/
cat >> android/app/build.gradle <<'GRADLE'

android {
    testBuildType "release"
    buildTypes { release { minifyEnabled false; shrinkResources false } }
    defaultConfig {
        applicationId 'com.remotemac.transmitter.nfcqa'
        testInstrumentationRunner "androidx.test.runner.AndroidJUnitRunner"
    }
}
dependencies {
    androidTestImplementation 'androidx.test:runner:1.6.2'
    androidTestImplementation 'junit:junit:4.13.2'
}
GRADLE
cd android
NODE_ENV=production ./gradlew :app:assembleRelease :app:assembleReleaseAndroidTest -PreactNativeArchitectures=arm64-v8a --no-daemon --max-workers=2
```

Set `JAVA_HOME`, `ANDROID_HOME`, and `ANDROID_SERIAL` for the local toolchain/device. This QA package leaves the original application and its data untouched. Ensure the QA package is new or is your own disposable fixture. Never uninstall the user's app to work around a signing mismatch.

The QA release keeps bundled Hermes JavaScript and release runtime behavior, with shrinking disabled only in this generated test setup. Otherwise the target app's R8 optimization can remove `androidx.tracing.Trace` needed by AndroidJUnitRunner before the test starts. This is distinct from a production NFC failure and does not validate the production package's optimized runtime. No production debug entry is added.

```sh
adb install -r app/build/outputs/apk/release/app-release.apk
adb install -r app/build/outputs/apk/androidTest/release/app-release-androidTest.apk
adb shell am force-stop com.remotemac.transmitter.nfcqa
adb shell am instrument -w -e class com.remotemac.transmitter.NfcHeadlessSmokeTest#coldUnknownTagCompletesInJsWithoutMainActivity com.remotemac.transmitter.nfcqa.test/androidx.test.runner.AndroidJUnitRunner
adb shell am force-stop com.remotemac.transmitter.nfcqa
adb shell am instrument -w -e class com.remotemac.transmitter.NfcHeadlessSmokeTest#coldMacTagAcquiresAndReleasesNativeLeasesWithoutReceiverOrActivity com.remotemac.transmitter.nfcqa.test/androidx.test.runner.AndroidJUnitRunner
```

Expected result: `OK (1 test)` for each invocation. Run the methods in separate invocations because each requires a cold ReactHost. Remove only `com.remotemac.transmitter.nfcqa.test` and `com.remotemac.transmitter.nfcqa` after testing. Regenerate Android with prebuild to restore the production application ID and build configuration.

The generated `android/` directory is ignored and prebuild regenerates it. Keep the fixture here so future verification can reproduce the test without adding an exported service, synthetic NFC endpoint, or launch action to the app.
