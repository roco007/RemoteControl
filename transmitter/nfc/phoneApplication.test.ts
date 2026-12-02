import { expect, it, vi } from 'vitest';
import { openPhoneApplication } from './phoneApplication';
it('migrates friendly phone app names to package IDs without using the Mac catalog', async () => {
  const bridge = { listInstalledApps: vi.fn(async () => [{ id: 'com.example.notes', name: 'Notes' }]), openMobileApp: vi.fn(async () => {}) };
  const openUrl = vi.fn(async () => {});
  await openPhoneApplication('notes', bridge, openUrl, 'android');
  expect(bridge.openMobileApp).toHaveBeenCalledWith('com.example.notes'); expect(openUrl).not.toHaveBeenCalled();
});
it('preserves explicit URI and YouTube fallback behavior', async () => {
  const bridge = { listInstalledApps: vi.fn(async () => []), openMobileApp: vi.fn(async () => {}) };
  const openUrl = vi.fn(async (value: string) => { if (value === 'vnd.youtube://') throw Error('Not installed'); });
  await openPhoneApplication('customapp://profile', bridge, openUrl, 'android');
  await openPhoneApplication('YouTube', bridge, openUrl, 'android');
  expect(openUrl.mock.calls.map(call => call[0])).toEqual(['customapp://profile', 'vnd.youtube://', 'https://www.youtube.com/']);
  expect(bridge.openMobileApp).not.toHaveBeenCalled();
});
it('rejects ambiguous names rather than launching an arbitrary app', async () => {
  const bridge = { listInstalledApps: async () => [{ id: 'one', name: 'Notes' }, { id: 'two', name: 'Notes' }], openMobileApp: vi.fn(async () => {}) };
  await expect(openPhoneApplication('Notes', bridge, async () => {}, 'android')).rejects.toThrow(/several/i);
  expect(bridge.openMobileApp).not.toHaveBeenCalled();
});
