import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { configureManifest } = require('./withShareTarget.js');

type IntentFilter = {
  action?: { $: Record<string, string> }[];
  data?: { $: Record<string, string> }[];
  category?: { $: Record<string, string> }[];
};

function sendActions(activity: { 'intent-filter': { action?: { $: Record<string, string> }[] }[] }) {
  return activity['intent-filter']
    .flatMap(f => f.action ?? [])
    .map(a => a.$['android:name'])
    .filter(name => name === 'android.intent.action.SEND');
}

describe('withShareTarget', () => {
  it('adds ACTION_SEND / text/plain intent-filter to MainActivity', () => {
    const main: { $: Record<string, string>; 'intent-filter': IntentFilter[] } = {
      $: { 'android:name': '.MainActivity', 'android:launchMode': 'singleTask' },
      'intent-filter': [
        { action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }] },
      ],
    };
    const manifest = { application: [{ activity: [main] }] };
    configureManifest(manifest);

    const sendFilters = main['intent-filter'].filter(f =>
      f.action?.some(a => a.$['android:name'] === 'android.intent.action.SEND')
    );
    expect(sendFilters).toHaveLength(1);
    expect(sendFilters[0]!.data![0]!.$['android:mimeType']).toBe('text/plain');
    expect(sendFilters[0]!.category![0]!.$['android:name']).toBe('android.intent.category.DEFAULT');
  });

  it('is idempotent — running twice does not add duplicate filters', () => {
    const main = {
      $: { 'android:name': 'com.remotemac.transmitter.MainActivity' },
      'intent-filter': [
        { action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }] },
      ],
    };
    const manifest = { application: [{ activity: [main] }] };
    configureManifest(manifest);
    configureManifest(manifest);

    expect(sendActions(main)).toHaveLength(1);
  });

  it('preserves existing intent-filters on MainActivity', () => {
    const main = {
      $: { 'android:name': '.MainActivity' },
      'intent-filter': [
        { action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }] },
        { action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }], data: [{ $: { 'android:scheme': 'remotemac' } }] },
      ],
    };
    const manifest = { application: [{ activity: [main] }] };
    configureManifest(manifest);

    const names = main['intent-filter'].flatMap(f => f.action ?? []).map(a => a.$['android:name']);
    expect(names).toContain('android.intent.action.MAIN');
    expect(names).toContain('android.intent.action.VIEW');
    expect(names).toContain('android.intent.action.SEND');
  });

  it('throws if MainActivity is missing', () => {
    expect(() => configureManifest({ application: [{ activity: [] }] })).toThrow('MainActivity');
  });
});

