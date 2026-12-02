import { expect, it, vi } from 'vitest';
import { NfcController } from './NfcController';
import { SystemActionDispatchError } from '../networking/types';

const tag = { serial: 'AA:BB', normalizedSerial: 'AABB', name: 'Desk', actions: [{ actionType: 'open_url' as const, val: 'first' }, { actionType: 'open_url' as const, val: 'second' }] };
it('admits one batch synchronously, snapshots actions and continues after a definite failure', async () => {
  let release!: () => void;
  const first = new Promise<void>(resolve => { release = resolve; });
  const execute = vi.fn(async (_action, _id, index) => { if (index === 0) { await first; throw Error('App missing'); } });
  const controller = new NfcController(execute);
  const copy = structuredClone(tag);
  const running = controller.run(copy);
  expect(await controller.run(tag)).toBe(false);
  copy.actions[1]!.val = 'mutated';
  release(); expect(await running).toBe(true);
  expect(execute.mock.calls.map(call => call[0].val)).toEqual(['first', 'second']);
  expect(controller.getSnapshot().tagStatuses.AABB).toMatchObject({ state: 'error', message: expect.stringContaining('1 of 2') });
});
it('never proceeds to another action after uncertain delivery is cleared', async () => {
  const execute = vi.fn(async () => { throw new SystemActionDispatchError('unknown', 'Completion unknown'); });
  const controller = new NfcController(execute);
  await controller.run(tag);
  expect(execute).toHaveBeenCalledOnce();
  expect(controller.getSnapshot().actionStatuses['AABB:1']?.message).toMatch(/not run/i);
});
it('single-action runs preserve the original index and unique request IDs', async () => {
  const execute = vi.fn(async (_action: unknown, _id: string, _index: number) => {});
  const controller = new NfcController(execute);
  await controller.run(tag, 1); await controller.run(tag, 1);
  expect(execute.mock.calls).toHaveLength(2);
  expect(execute.mock.calls[0]![1]).not.toEqual(execute.mock.calls[1]![1]);
  expect(controller.getSnapshot().actionStatuses['AABB:1']?.state).toBe('success');
});
it('resumes after an effect cleanup and setup cycle without admitting work while disposed', async () => {
  const execute = vi.fn(async () => {});
  const controller = new NfcController(execute);
  controller.dispose(); expect(await controller.run(tag)).toBe(false);
  controller.activate(); expect(await controller.run(tag)).toBe(true);
  expect(execute).toHaveBeenCalledTimes(2);
});
it('keeps one receiver binding for every action in the batch', async () => {
  let serverId = 'first'; const bindings: unknown[] = [];
  const controller = new NfcController(async (_action, _id, _index, receiver) => { bindings.push(receiver); serverId = 'replacement'; }, () => ({ serverId, host: 'first.local' }));
  await controller.run(tag);
  expect(bindings).toEqual([{ serverId: 'first', host: 'first.local' }, { serverId: 'first', host: 'first.local' }]);
});
it('pauses after a phone launch and only continues the remaining actions on explicit return', async () => {
  const execute = vi.fn(async () => {});
  const controller = new NfcController(execute, undefined, true);
  const running = controller.run(tag);
  for (let index = 0; index < 5; ++index) await Promise.resolve();
  expect(controller.getSnapshot().pausedForPhoneAction).toBe(true); expect(execute).toHaveBeenCalledOnce();
  controller.continueActions(); await running;
  expect(execute).toHaveBeenCalledTimes(2); expect(controller.getSnapshot().pausedForPhoneAction).toBe(false);
});
it('can stop the remainder of a paused phone-action list without replay', async () => {
  const execute = vi.fn(async () => {});
  const controller = new NfcController(execute, undefined, true);
  const running = controller.run(tag);
  for (let index = 0; index < 5; ++index) await Promise.resolve();
  controller.cancelRemaining(); await running;
  expect(execute).toHaveBeenCalledOnce(); expect(controller.getSnapshot().actionStatuses['AABB:1']?.message).toMatch(/not run/i);
});
