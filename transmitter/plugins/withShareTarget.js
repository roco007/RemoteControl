const { withAndroidManifest } = require('expo/config-plugins');

/** Adds an ACTION_SEND / text/plain intent-filter to MainActivity so Android
 *  includes Remote Mac in the native share sheet. */
function configureManifest(manifest) {
  const app = manifest.application?.[0];
  const main = app?.activity?.find(item =>
    item.$?.['android:name']?.endsWith('MainActivity')
  );
  if (!main) throw new Error('Share target requires the Remote Mac MainActivity.');

  main['intent-filter'] = main['intent-filter'] ?? [];
  const alreadyRegistered = main['intent-filter'].some(filter =>
    filter.action?.some(a => a.$?.['android:name'] === 'android.intent.action.SEND')
  );

  if (!alreadyRegistered) {
    main['intent-filter'].push({
      action: [{ $: { 'android:name': 'android.intent.action.SEND' } }],
      category: [{ $: { 'android:name': 'android.intent.category.DEFAULT' } }],
      data: [{ $: { 'android:mimeType': 'text/plain' } }],
    });
  }

  return manifest;
}

function withShareTarget(config) {
  return withAndroidManifest(config, result => {
    result.modResults.manifest = configureManifest(result.modResults.manifest);
    return result;
  });
}

module.exports = withShareTarget;
module.exports.configureManifest = configureManifest;

