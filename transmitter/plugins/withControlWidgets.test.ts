import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
const require = createRequire(import.meta.url);
describe('Android launcher widget configuration', () => {
  it('declares private widget entry points and a connected-device service idempotently', () => {
    const { configureManifest } = require('./withControlWidgets.js');
    const manifest: any = { 'uses-permission': [{ $: { 'android:name': 'android.permission.SYSTEM_ALERT_WINDOW' } }], application: [{ activity: [
      { $: { 'android:name': '.MainActivity', 'android:exported': 'true' } },
      { $: { 'android:name': 'com.remotemac.widgets.ControlWidgetLaunchActivity', 'android:exported': 'false' } },
    ], service: [{ $: { 'android:name': 'com.remotemac.widgets.FloatingDialService' } }] }] };
    configureManifest(manifest); const once = JSON.stringify(manifest); configureManifest(manifest);
    expect(JSON.stringify(manifest)).toBe(once);
    const app = manifest.application[0];
    expect(app.activity.some((entry: any) => entry.$['android:name'].endsWith('ControlWidgetLaunchActivity'))).toBe(false);
    expect(app.receiver).toHaveLength(4);
    expect(app.receiver.every((entry: any) => entry.$['android:exported'] === 'false')).toBe(true);
    expect(app.receiver.filter((entry: any) => entry['meta-data']).map((entry: any) => entry['meta-data'][0].$['android:resource'])).toEqual(['@xml/remote_mac_voice_widget_info', '@xml/remote_mac_sound_widget_info', '@xml/remote_mac_mouse_widget_info']);
    expect(app.activity.find((entry: any) => entry.$['android:name'].endsWith('LockScreenControlsActivity')).$).toMatchObject({
      'android:exported': 'false', 'android:showWhenLocked': 'true', 'android:turnScreenOn': 'false',
      'android:excludeFromRecents': 'true', 'android:taskAffinity': '', 'android:launchMode': 'singleTop',
    });
    expect(app.receiver.find((entry: any) => entry.$['android:name'].endsWith('LockScreenControlsRefreshReceiver'))['intent-filter'][0].action)
      .toEqual([{ $: { 'android:name': 'android.intent.action.BOOT_COMPLETED' } }, { $: { 'android:name': 'android.intent.action.MY_PACKAGE_REPLACED' } }]);
    const permissions = manifest['uses-permission'].map((item: any) => item.$['android:name']);
    expect(permissions).toContain('android.permission.RECEIVE_BOOT_COMPLETED');
    expect(permissions).not.toContain('android.permission.USE_FULL_SCREEN_INTENT');
    expect(permissions).not.toContain('android.permission.DISABLE_KEYGUARD');
    expect(app.service[0].$).toMatchObject({ 'android:exported': 'false', 'android:foregroundServiceType': 'connectedDevice', 'android:stopWithTask': 'false' });
    expect(app.service.find((entry: any) => entry.$['android:name'].endsWith('ControlWidgetVoiceService')).$)
      .toMatchObject({ 'android:exported': 'false', 'android:foregroundServiceType': 'microphone|connectedDevice', 'android:stopWithTask': 'false' });
    expect(manifest['uses-permission'].map((item: any) => item.$['android:name'])).toContain('android.permission.FOREGROUND_SERVICE_CONNECTED_DEVICE');
    expect(manifest['uses-permission'].map((item: any) => item.$['android:name'])).toContain('android.permission.FOREGROUND_SERVICE_MICROPHONE');
    expect(manifest['uses-permission'].map((item: any) => item.$['android:name'])).toContain('android.permission.RECORD_AUDIO');
    expect(manifest['uses-permission'].filter((item: any) => item.$['android:name'] === 'android.permission.SYSTEM_ALERT_WINDOW')).toHaveLength(1);
    expect(app.service.find((entry: any) => entry.$['android:name'].endsWith('FloatingDialService')).$)
      .toMatchObject({ 'android:exported': 'false', 'android:foregroundServiceType': 'connectedDevice', 'android:stopWithTask': 'false' });
    expect(app.service.find((entry: any) => entry.$['android:name'].endsWith('WidgetDialService')).$)
      .toMatchObject({ 'android:exported': 'false', 'android:foregroundServiceType': 'connectedDevice', 'android:stopWithTask': 'false' });
    expect(app.service.find((entry: any) => entry.$['android:name'].endsWith('FloatingMouseService')).$)
      .toMatchObject({ 'android:exported': 'false', 'android:foregroundServiceType': 'connectedDevice', 'android:stopWithTask': 'false' });
    expect(app.service.find((entry: any) => entry.$['android:name'].endsWith('LockScreenNfcService')).$)
      .toMatchObject({ 'android:exported': 'false', 'android:foregroundServiceType': 'connectedDevice', 'android:stopWithTask': 'false' });
    expect(app.service.find((entry: any) => entry.$['android:name'].endsWith('LockScreenVoiceService')).$)
      .toMatchObject({ 'android:exported': 'false', 'android:foregroundServiceType': 'microphone|connectedDevice', 'android:stopWithTask': 'false' });
    expect(app.activity[0].$['android:exported']).toBe('true');
  });
});
