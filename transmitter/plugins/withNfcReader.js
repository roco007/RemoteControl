const { withAndroidManifest, withEntitlementsPlist, withInfoPlist, withMainActivity } = require('expo/config-plugins');

const NFC_ACTIONS = ['android.nfc.action.NDEF_DISCOVERED', 'android.nfc.action.TECH_DISCOVERED', 'android.nfc.action.TAG_DISCOVERED'];

function configureMainActivity(contents) {
  const guard = 'com.remotemac.nfc.NfcLaunchIntentGuard.prepare(this, savedInstanceState != null)';
  if (contents.includes(guard)) return contents;
  const declaration = /override\s+fun\s+onCreate\(savedInstanceState:\s*Bundle\?\)\s*\{/;
  if (!declaration.test(contents)) throw new Error('NFC restoration protection requires the Kotlin MainActivity onCreate callback.');
  return contents.replace(declaration, match => `${match}\n    ${guard}`);
}

function configureManifest(manifest) {
  const app = manifest.application?.[0];
  const main = app?.activity?.find(item => item.$?.['android:name']?.endsWith('MainActivity'));
  if (!main) throw new Error('NFC tag delivery requires the Remote Mac MainActivity configuration.');
  // Migrate old builds: physical NFC never launches the React UI. Keep normal app links.
  main['intent-filter'] = (main['intent-filter'] ?? []).map(filter => ({
    ...filter, action: (filter.action ?? []).filter(action => !NFC_ACTIONS.includes(action.$?.['android:name'])),
  })).filter(filter => filter.action.length > 0);
  main['meta-data'] = (main['meta-data'] ?? []).filter(item => item.$?.['android:name'] !== NFC_ACTIONS[1]);
  let activity = app.activity.find(item => item.$?.['android:name'] === 'com.remotemac.nfc.NfcDispatchActivity');
  if (!activity) { activity = { $: { 'android:name': 'com.remotemac.nfc.NfcDispatchActivity' } }; app.activity.push(activity); }
  Object.assign(activity.$, {
    'android:exported': 'true', 'android:permission': 'android.permission.NFC',
    'android:noHistory': 'true', 'android:excludeFromRecents': 'true', 'android:finishOnTaskLaunch': 'true',
    'android:taskAffinity': '${applicationId}.nfcdispatch', 'android:theme': '@style/RemoteMacNfcDispatchTheme',
  });
  activity['intent-filter'] ??= [];
  for (const name of NFC_ACTIONS) {
    if (activity['intent-filter'].some(filter => filter.action?.some(action => action.$?.['android:name'] === name))) continue;
    const filter = {
      action: [{ $: { 'android:name': name } }],
      category: [{ $: { 'android:name': 'android.intent.category.DEFAULT' } }],
    };
    if (name === NFC_ACTIONS[0]) filter.data = [{ $: { 'android:mimeType': '*/*' } }];
    activity['intent-filter'].push(filter);
  }
  activity['meta-data'] = (activity['meta-data'] ?? []).filter(item => item.$?.['android:name'] !== NFC_ACTIONS[1]);
  activity['meta-data'].push({ $: { 'android:name': NFC_ACTIONS[1], 'android:resource': '@xml/remote_mac_nfc_tech_filter' } });
  return manifest;
}

function withNfcReader(config) {
  config = withMainActivity(config, result => {
    result.modResults.contents = configureMainActivity(result.modResults.contents);
    return result;
  });
  config = withAndroidManifest(config, result => {
    result.modResults.manifest = configureManifest(result.modResults.manifest);
    return result;
  });
  config = withInfoPlist(config, result => {
    result.modResults.NFCReaderUsageDescription = 'Read your NFC tags to run saved phone and Mac actions.';
    // NDEF application identifier also admits the Type 4 tags read by nfcport.
    const identifiers = result.modResults['com.apple.developer.nfc.readersession.iso7816.select-identifiers'] ?? [];
    result.modResults['com.apple.developer.nfc.readersession.iso7816.select-identifiers'] = [...new Set([...identifiers, 'D2760000850101'])];
    return result;
  });
  return withEntitlementsPlist(config, result => {
    const existing = result.modResults['com.apple.developer.nfc.readersession.formats'] ?? [];
    result.modResults['com.apple.developer.nfc.readersession.formats'] = [...new Set([...existing, 'TAG'])];
    return result;
  });
}
module.exports = withNfcReader;
module.exports.configureManifest = configureManifest;
module.exports.configureMainActivity = configureMainActivity;
