import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const plugin = () => require('./withSpeechRecognizer.js');

describe('native speech permission configuration', () => {
  it('adds microphone permission and recognition-service visibility without duplicates', () => {
    const { configureManifest } = plugin();
    const manifest = { 'uses-permission': [{ $: { 'android:name': 'android.permission.INTERNET' } }],
      queries: [{ package: [{ $: { 'android:name': 'com.example.existing' } }] }] };
    configureManifest(manifest); configureManifest(manifest);
    expect(manifest['uses-permission'].map(item => item.$['android:name'])).toEqual(['android.permission.INTERNET', 'android.permission.RECORD_AUDIO']);
    expect(manifest.queries[0]?.package).toEqual([{ $: { 'android:name': 'com.example.existing' } }]);
    expect((manifest.queries[0] as any).intent).toEqual([{ action: [{ $: { 'android:name': 'android.speech.RecognitionService' } }] }]);
  });
  it('preserves existing permission and intent-query entries', () => {
    const { configureManifest } = plugin();
    const manifest = { 'uses-permission': [{ $: { 'android:name': 'android.permission.RECORD_AUDIO' } }], queries: [{ intent: [
      { action: [{ $: { 'android:name': 'android.speech.RecognitionService' } }] },
      { action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }] },
    ] }] };
    const before = JSON.stringify(manifest); configureManifest(manifest);
    expect(JSON.stringify(manifest)).toBe(before);
  });
  it('explains microphone and platform speech processing while preserving custom usage copy', () => {
    const { configureInfoPlist } = plugin();
    const info: Record<string, string> = { NSCameraUsageDescription: 'Keep camera description.' };
    configureInfoPlist(info);
    expect(info.NSMicrophoneUsageDescription).toMatch(/voice commands/i);
    expect(info.NSSpeechRecognitionUsageDescription).toMatch(/Apple/i);
    expect(info.NSCameraUsageDescription).toBe('Keep camera description.');
    info.NSSpeechRecognitionUsageDescription = 'Custom speech purpose.';
    configureInfoPlist(info); expect(info.NSSpeechRecognitionUsageDescription).toBe('Custom speech purpose.');
  });
});
