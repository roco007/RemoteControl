/** Foreground controls and Android headless scans share one action-list admission gate. */
export class NfcBatchGate {
  private owner?: object;
  acquire(): (() => void) | undefined {
    if (this.owner) return undefined;
    const owner = {}; this.owner = owner;
    return () => { if (this.owner === owner) this.owner = undefined; };
  }
}
export const nfcBatchGate = new NfcBatchGate();
