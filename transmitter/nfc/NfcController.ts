import { SystemActionDispatchError } from '../networking/types';
import type { ConfiguredNfcTag, NfcAction } from './tag-routing';
import { executeActionBatch } from './action-batch';
import type { NfcBatchGate } from './NfcBatchGate';

export interface NfcActionStatus { state: 'running' | 'success' | 'error'; message: string }
export interface NfcRunState {
  busySerials: ReadonlySet<string>;
  tagStatuses: Record<string, NfcActionStatus>;
  actionStatuses: Record<string, NfcActionStatus>;
  operationId?: string;
  pausedForPhoneAction?: boolean;
}
export interface NfcReceiverBinding { serverId: string | null; host?: string; unverifiedHost?: string }
type Execute = (action: NfcAction, id: string, index: number, receiver?: NfcReceiverBinding) => Promise<void>;
/** One NFC batch at a time. The shared RemoteClient also arbitrates against gestures. */
export class NfcController {
  private state: NfcRunState = { busySerials: new Set(), tagStatuses: {}, actionStatuses: {} };
  private listeners = new Set<() => void>();
  private next = 0;
  private stopped = false;
  private continuation?: () => void;
  private canceled = false;
  constructor(private execute: Execute, private receiverBinding?: () => NfcReceiverBinding, private pauseAfterPhoneLaunch = false, private gate?: NfcBatchGate) {}
  getSnapshot = () => this.state;
  activate() { this.stopped = false; }
  clearCompleted() {
    if (!this.state.busySerials.size) this.update({ tagStatuses: {}, actionStatuses: {} });
  }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private update(patch: Partial<NfcRunState>) { this.state = { ...this.state, ...patch }; this.listeners.forEach(listener => listener()); }
  private action(serial: string, index: number, status: NfcActionStatus) { this.update({ actionStatuses: { ...this.state.actionStatuses, [`${serial}:${index}`]: status } }); }
  async run(tag: ConfiguredNfcTag, selected?: number): Promise<boolean> {
    if (this.stopped || this.state.busySerials.size) return false;
    const serial = tag.normalizedSerial;
    const actions = tag.actions.map((action, index) => ({ action: { ...action }, index })).filter(row => selected === undefined || row.index === selected);
    if (!actions.length) {
      this.update({ tagStatuses: { ...this.state.tagStatuses, [serial]: { state: 'error', message: 'No actions saved for this tag.' } } }); return false;
    }
    const release = this.gate?.acquire();
    if (this.gate && !release) return false;
    try {
    const batch = `nfc-${Date.now()}-${++this.next}`;
    this.canceled = false;
    const receiver = this.receiverBinding?.();
    this.update({ busySerials: new Set([serial]), tagStatuses: { ...this.state.tagStatuses, [serial]: { state: 'running', message: 'Starting NFC actions…' } } });
    let successes = 0; let uncertain = false;
    await executeActionBatch(actions.map(row => row.action), async (action, offset) => {
      const index = actions[offset]!.index;
      if (uncertain || this.stopped || this.canceled) throw Error('Not run: the list was stopped or the previous action could not be confirmed.');
      const id = `${batch}-${index}`;
      this.update({ operationId: id });
      console.info('[NFC]', { event: 'action_started', index });
      try {
        await this.execute(action, id, index, receiver); ++successes;
        console.info('[NFC]', { event: 'action_completed', index });
        if (this.pauseAfterPhoneLaunch && action.target !== 'server' && (action.actionType === 'open_url' || action.actionType === 'open_application') && offset < actions.length - 1 && !this.stopped) {
          await new Promise<void>(resolve => { this.continuation = resolve; this.update({ pausedForPhoneAction: true }); });
        }
      } catch (error) {
        uncertain = error instanceof SystemActionDispatchError && error.delivery === 'unknown';
        console.info('[NFC]', { event: 'action_failed', index, delivery: uncertain ? 'unknown' : 'failed' });
        throw error;
      }
    }, progress => this.action(serial, actions[progress.index]!.index, { state: progress.status,
      message: progress.status === 'running' ? 'Running…' : progress.status === 'success' ? 'Completed.' : progress.error instanceof Error ? progress.error.message : 'NFC action failed.',
    }));
    this.update({ busySerials: new Set(), operationId: undefined, pausedForPhoneAction: false, tagStatuses: { ...this.state.tagStatuses, [serial]: {
      state: successes === actions.length ? 'success' : 'error', message: `${successes} of ${actions.length} actions completed.${uncertain ? ' Remaining actions were not run because delivery is unknown.' : ''}`,
    } } });
    return true;
    } finally { release?.(); }
  }
  continueActions = () => { const resume = this.continuation; this.continuation = undefined; this.update({ pausedForPhoneAction: false }); resume?.(); };
  cancelRemaining = () => { if (this.continuation) { this.canceled = true; this.continueActions(); } };
  dispose() { this.stopped = true; this.continueActions(); this.listeners.clear(); }
}
