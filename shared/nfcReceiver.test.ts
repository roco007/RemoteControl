import { describe, expect, it } from 'vitest';
import { isMessage } from './protocol';

const base = { v: 1, seq: 1, timestamp: 1 };
const status = { ...base, type: 'receiver_status_result', id: 'nfc-health', serverSessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', platform: 'darwin', uptimeSeconds: 12, permission: false, requestDeduplication: true };

describe('NFC receiver protocol', () => {
  it('uses the existing action completion contract for unlock-only commands', () => {
    expect(isMessage({ ...base, type: 'system_action', id: 'nfc-unlock', action: 'unlock' })).toBe(true);
    expect(isMessage({ ...base, type: 'system_action', action: 'unlock' })).toBe(false);
    expect(isMessage({ ...base, type: 'system_action', id: 'nfc-unlock', action: 'unlock', command: 'secret' })).toBe(false);
    expect(isMessage({ ...base, type: 'system_action_result', id: 'nfc-unlock', action: 'unlock', ok: true })).toBe(true);
    expect(isMessage({ ...base, type: 'system_action_status', id: 'nfc-unlock', action: 'unlock' })).toBe(true);
    expect(isMessage({ ...base, type: 'system_action', action: 'lock' })).toBe(true);
  });

  it('validates correlated receiver health without exposing credentials', () => {
    expect(isMessage({ ...base, type: 'receiver_status', id: 'nfc-health' })).toBe(true);
    expect(isMessage(status)).toBe(true);
    for (const changes of [{ id: '' }, { uptimeSeconds: -1 }, { uptimeSeconds: 0.5 }, { uptimeSeconds: true }, { permission: 'yes' }, { requestDeduplication: false }, { platform: 'unknown' }, { serverSessionId: 'bad' }, { token: 'secret' }]) {
      expect(isMessage({ ...status, ...changes })).toBe(false);
    }
  });
});
