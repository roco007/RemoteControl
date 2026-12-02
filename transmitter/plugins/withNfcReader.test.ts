import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { configureManifest, configureMainActivity } = require('./withNfcReader.js');
const actions = (filters: { action: { $: Record<string, string> }[] }[]) =>
  filters.flatMap(filter => filter.action.map(action => action.$['android:name']));

describe('NFC Android activity integration', () => {
  it('migrates NFC from the UI into one invisible dispatcher, preserving launcher and deep links', () => {
    const main = { $: { 'android:name': '.MainActivity' }, 'intent-filter': [
      { action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }] },
      { action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }], data: [{ $: { 'android:scheme': 'remotemac' } }] },
      { action: [{ $: { 'android:name': 'android.nfc.action.TECH_DISCOVERED' } }] },
    ], 'meta-data': [
      { $: { 'android:name': 'keep-me', 'android:value': 'true' } },
      { $: { 'android:name': 'android.nfc.action.TECH_DISCOVERED', 'android:resource': '@xml/remote_mac_nfc_tech_filter' } },
    ] };
    const manifest = { application: [{ activity: [main] }] };
    configureManifest(manifest);
    configureManifest(manifest);
    expect(manifest.application[0]?.activity).toHaveLength(2);
    expect(actions(main['intent-filter'])).toEqual([
      'android.intent.action.MAIN', 'android.intent.action.VIEW',
    ]);
    expect(main['meta-data']).toEqual([
      { $: { 'android:name': 'keep-me', 'android:value': 'true' } },
    ]);
    const dispatcher = manifest.application[0]?.activity[1];
    expect(dispatcher?.$).toMatchObject({
      'android:name': 'com.remotemac.nfc.NfcDispatchActivity',
      'android:noHistory': 'true', 'android:excludeFromRecents': 'true',
      'android:theme': '@style/RemoteMacNfcDispatchTheme',
    });
    expect(actions(dispatcher!['intent-filter'])).toEqual([
      'android.nfc.action.NDEF_DISCOVERED', 'android.nfc.action.TECH_DISCOVERED', 'android.nfc.action.TAG_DISCOVERED',
    ]);
    expect(dispatcher!['meta-data']).toEqual([
      { $: { 'android:name': 'android.nfc.action.TECH_DISCOVERED', 'android:resource': '@xml/remote_mac_nfc_tech_filter' } },
    ]);
  });
  it('fails visibly if there is no app activity instead of registering a second owner', () => {
    expect(() => configureManifest({ application: [{ activity: [] }] })).toThrow('MainActivity');
  });
  it('checks saved restoration state before Expo discards it, without duplicate injection', () => {
    const original = 'override fun onCreate(savedInstanceState: Bundle?) {\n  setTheme(R.style.AppTheme)\n  super.onCreate(null)\n}';
    const once = configureMainActivity(original);
    const twice = configureMainActivity(once);
    const guard = 'com.remotemac.nfc.NfcLaunchIntentGuard.prepare(this, savedInstanceState != null)';
    expect(twice).toBe(once);
    expect(once.split(guard)).toHaveLength(2);
    expect(once.indexOf(guard)).toBeLessThan(once.indexOf('super.onCreate(null)'));
    expect(once).toContain('setTheme(R.style.AppTheme)');
  });
  it('fails the native build if its restoration hook cannot be installed safely', () => {
    expect(() => configureMainActivity('class MainActivity {}')).toThrow('onCreate');
  });
});
