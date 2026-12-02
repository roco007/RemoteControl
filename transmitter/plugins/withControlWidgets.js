const { withAndroidManifest } = require('expo/config-plugins');

function configureManifest(manifest) {
  manifest['uses-permission'] ??= [];
  for (const permission of ['INTERNET', 'FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_CONNECTED_DEVICE', 'FOREGROUND_SERVICE_MICROPHONE', 'RECORD_AUDIO', 'CHANGE_WIFI_STATE', 'WAKE_LOCK', 'POST_NOTIFICATIONS', 'SYSTEM_ALERT_WINDOW', 'RECEIVE_BOOT_COMPLETED']) {
    const name = `android.permission.${permission}`;
    if (!manifest['uses-permission'].some(item => item.$?.['android:name'] === name)) manifest['uses-permission'].push({ $: { 'android:name': name } });
  }
  const app = manifest.application?.[0];
  if (!app) throw Error('Launcher widgets require the Android application manifest.');
  function component(kind, name, attributes) {
    app[kind] ??= [];
    let entry = app[kind].find(item => item.$?.['android:name'] === name);
    if (!entry) { entry = { $: { 'android:name': name } }; app[kind].push(entry); }
    Object.assign(entry.$, attributes);
    return entry;
  }
  for (const [name, resource, label] of [
    ['VoiceControlWidgetProvider', 'remote_mac_voice_widget_info', 'Remote Mac Voice'],
    ['SoundLightWidgetProvider', 'remote_mac_sound_widget_info', 'Remote Mac Sound / Light'],
    ['MouseControlWidgetProvider', 'remote_mac_mouse_widget_info', 'Remote Mac Mouse'],
  ]) {
    const receiver = component('receiver', `com.remotemac.widgets.${name}`, { 'android:exported': 'false', 'android:label': label });
    receiver['intent-filter'] ??= [];
    if (!receiver['intent-filter'].some(filter => filter.action?.some(action => action.$?.['android:name'] === 'android.appwidget.action.APPWIDGET_UPDATE'))) {
      receiver['intent-filter'].push({ action: [{ $: { 'android:name': 'android.appwidget.action.APPWIDGET_UPDATE' } }] });
    }
    receiver['meta-data'] = (receiver['meta-data'] ?? []).filter(item => item.$?.['android:name'] !== 'android.appwidget.provider');
    receiver['meta-data'].push({ $: { 'android:name': 'android.appwidget.provider', 'android:resource': `@xml/${resource}` } });
  }
  // Remove the retired app-opening route from previously generated native projects.
  app.activity = (app.activity ?? []).filter(entry => entry.$?.['android:name'] !== 'com.remotemac.widgets.ControlWidgetLaunchActivity');
  component('activity', 'com.remotemac.widgets.LockScreenControlsActivity', {
    'android:exported': 'false', 'android:showWhenLocked': 'true', 'android:turnScreenOn': 'false',
    'android:excludeFromRecents': 'true', 'android:taskAffinity': '', 'android:launchMode': 'singleTop',
    'android:theme': '@android:style/Theme.Material.NoActionBar',
  });
  const restore = component('receiver', 'com.remotemac.widgets.LockScreenControlsRefreshReceiver', { 'android:exported': 'false' });
  restore['intent-filter'] = [{ action: [
    { $: { 'android:name': 'android.intent.action.BOOT_COMPLETED' } },
    { $: { 'android:name': 'android.intent.action.MY_PACKAGE_REPLACED' } },
  ] }];
  component('service', 'com.remotemac.widgets.ControlWidgetActionService', {
    'android:exported': 'false', 'android:stopWithTask': 'false', 'android:foregroundServiceType': 'connectedDevice',
  });
  component('service', 'com.remotemac.widgets.ControlWidgetVoiceService', {
    'android:exported': 'false', 'android:stopWithTask': 'false', 'android:foregroundServiceType': 'microphone|connectedDevice',
  });
  component('service', 'com.remotemac.widgets.FloatingDialService', {
    'android:exported': 'false', 'android:stopWithTask': 'false', 'android:foregroundServiceType': 'connectedDevice',
  });
  component('service', 'com.remotemac.widgets.FloatingMouseService', {
    'android:exported': 'false', 'android:stopWithTask': 'false', 'android:foregroundServiceType': 'connectedDevice',
  });
  component('service', 'com.remotemac.widgets.WidgetDialService', {
    'android:exported': 'false', 'android:stopWithTask': 'false', 'android:foregroundServiceType': 'connectedDevice',
  });
  component('service', 'com.remotemac.widgets.LockScreenNfcService', {
    'android:exported': 'false', 'android:stopWithTask': 'false', 'android:foregroundServiceType': 'connectedDevice',
  });
  component('service', 'com.remotemac.widgets.LockScreenVoiceService', {
    'android:exported': 'false', 'android:stopWithTask': 'false', 'android:foregroundServiceType': 'microphone|connectedDevice',
  });
  return manifest;
}
function withControlWidgets(config) {
  return withAndroidManifest(config, result => { result.modResults.manifest = configureManifest(result.modResults.manifest); return result; });
}
module.exports = withControlWidgets;
module.exports.configureManifest = configureManifest;
