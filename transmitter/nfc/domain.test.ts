import { describe, expect, it } from 'vitest';
import { findTagForSerial, parseNfcConfig, parseNfcConfigJson } from './tag-routing';
import { configFromDraft, draftFromConfig, exportDraftAsJson, importDraftFromJson, newActionDraft } from './mapping-editor';
import { executeActionBatch } from './action-batch';

describe('NFC mapping compatibility', () => {
  it('reads legacy arrays and action spelling while preserving extension fields', () => {
    const config = parseNfcConfig({ 'aa:01': [{ ationType: 'open_application', val: 'com.example.app', extra: 7 }] });
    expect(findTagForSerial(config, 'AA-01')?.actions[0]).toMatchObject({ actionType: 'open_application', val: 'com.example.app', extra: 7 });
  });
  it('allows a server action to use the paired receiver without a second address', () => {
    expect(parseNfcConfig({ 'AA:01': { name: 'Desk', actions: [{ actionType: 'open_application', target: 'server', val: 'Safari' }] } })['AA:01']?.actions[0]).not.toHaveProperty('serverBaseUrl');
    expect(newActionDraft('action').serverBaseUrl).toBe('');
    expect(() => parseNfcConfig({ AA: { name: 'Desk', actions: [{ actionType: 'open_application', target: 'server', val: 'Safari', serverBaseUrl: 42 }] } })).toThrow('server URL');
  });
  it('round-trips unknown tag and action fields without saving editor IDs', () => {
    const config = parseNfcConfig({ 'AA:01': { name: 'Desk', color: 'lime', actions: [{ actionType: 'open_url', val: 'https://example.com', custom: { value: true } }] } });
    let id = 0;
    const draft = draftFromConfig(config, () => String(++id));
    const roundTrip = parseNfcConfigJson(exportDraftAsJson(draft));
    expect(roundTrip).toMatchObject(config);
    expect(roundTrip['AA:01']).not.toHaveProperty('id');
  });
  it('rejects duplicate normalized serials and incomplete hexadecimal bytes before importing', () => {
    for (const value of [
      { 'AA:01': { name: 'A', actions: [] }, aa01: { name: 'B', actions: [] } },
      { 'AA:1': { name: 'A', actions: [] } },
    ]) expect(() => importDraftFromJson(JSON.stringify(value), () => 'id')).toThrow();
  });
  it('keeps HTTP triggers distinct from URL launches and rejects unsafe command paths', () => {
    expect(() => parseNfcConfig({ AA: { name: 'A', actions: [{ actionType: 'trigger', val: 'mailto:x@example.com' }] } })).toThrow('HTTP');
    expect(() => parseNfcConfig({ AA: { name: 'A', actions: [{ actionType: 'command', target: 'server', val: '../unlock' }] } })).toThrow();
  });
  it('keeps imported HTTP triggers unchanged until the execution context can identify the receiver', () => {
    const draft = importDraftFromJson(JSON.stringify({ AA: { name: 'A', actions: [{ actionType: 'trigger', val: 'http://old-mac:3001/open/Safari' }] } }), () => 'id');
    expect(configFromDraft(draft).AA?.actions[0]).toMatchObject({ actionType: 'trigger', val: 'http://old-mac:3001/open/Safari' });
    expect(configFromDraft(draft).AA?.actions[0]).not.toHaveProperty('target');
  });
  it('does not reinterpret an unrelated service open or play endpoint as a Mac action', () => {
    for (const val of ['https://service.example/open/Safari', 'https://service.example/play?url=https://example.com']) {
      const config = { AA: { name: 'A', actions: [{ actionType: 'trigger' as const, val }] } };
      expect(configFromDraft(draftFromConfig(config, () => 'id'))).toMatchObject(config);
    }
  });
});

describe('NFC action batches', () => {
  it('snapshots actions, runs in order, continues after failures and tolerates a broken progress listener', async () => {
    const actions = [{ actionType: 'open_url' as const, val: 'one' }, { actionType: 'open_url' as const, val: 'two' }];
    const calls: string[] = [];
    const results = await executeActionBatch(actions, async action => {
      calls.push(action.val);
      actions[1]!.val = 'changed';
      if (action.val === 'one') throw Error('failed');
    }, () => { throw Error('view unmounted'); });
    expect(calls).toEqual(['one', 'two']);
    expect(results.map(result => result.status)).toEqual(['error', 'success']);
  });
});
