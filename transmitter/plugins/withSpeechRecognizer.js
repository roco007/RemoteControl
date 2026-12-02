const { withAndroidManifest, withInfoPlist } = require('expo/config-plugins');

function configureManifest(manifest) {
  manifest['uses-permission'] ??= [];
  if (!manifest['uses-permission'].some(item => item.$?.['android:name'] === 'android.permission.RECORD_AUDIO')) {
    manifest['uses-permission'].push({ $: { 'android:name': 'android.permission.RECORD_AUDIO' } });
  }
  manifest.queries ??= [];
  if (!manifest.queries.some(query => query.intent?.some(intent => intent.action?.some(action => action.$?.['android:name'] === 'android.speech.RecognitionService')))) {
    if (!manifest.queries.length) manifest.queries.push({});
    manifest.queries[0].intent ??= [];
    manifest.queries[0].intent.push({ action: [{ $: { 'android:name': 'android.speech.RecognitionService' } }] });
  }
  return manifest;
}
function configureInfoPlist(info) {
  info.NSMicrophoneUsageDescription ??= 'Listen while you speak voice commands to control your paired Mac.';
  info.NSSpeechRecognitionUsageDescription ??= 'Turn your voice commands into text. Apple speech recognition may process audio online when on-device recognition is unavailable.';
  return info;
}

function withSpeechRecognizer(config) {
  config = withAndroidManifest(config, result => {
    result.modResults.manifest = configureManifest(result.modResults.manifest);
    return result;
  });
  return withInfoPlist(config, result => {
    result.modResults = configureInfoPlist(result.modResults);
    return result;
  });
}
module.exports = withSpeechRecognizer;
module.exports.configureManifest = configureManifest;
module.exports.configureInfoPlist = configureInfoPlist;
