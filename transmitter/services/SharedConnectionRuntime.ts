import type { ConnectionConfiguration } from '../networking/ConnectionManager';

interface SharedClient {
  setActive(active: boolean): void;
  disconnect(): void;
  configure(configuration: ConnectionConfiguration): void;
  connect(): Promise<void>;
}

/** Lifecycle ownership for the existing manager; this class creates no transport or retry loop. */
export class SharedConnectionRuntime<T extends SharedClient> {
  private foregroundOwners = 0;
  private foregroundWanted = false;
  private background = false;
  private active = false;

  constructor(readonly client: T) {
    // Loading the JS bundle for a headless task must not imply a visible Activity.
    client.setActive(false);
  }
  get isBackgroundActive(): boolean { return this.background; }

  private reconcile() {
    const active = this.background || (this.foregroundOwners > 0 && this.foregroundWanted);
    if (active === this.active) return;
    this.active = active;
    this.client.setActive(active);
  }

  setForegroundActive = (active: boolean): void => {
    this.foregroundWanted = active;
    this.reconcile();
  };

  mountForeground = (): (() => void) => {
    this.foregroundOwners += 1;
    this.reconcile();
    let mounted = true;
    return () => {
      if (!mounted) return;
      mounted = false;
      this.foregroundOwners -= 1;
      if (!this.foregroundOwners) this.foregroundWanted = false;
      this.reconcile();
      if (!this.foregroundOwners && !this.background) this.client.disconnect();
    };
  };

  /** Call only after native services have granted exclusive transport ownership. */
  beginBackground = (): (() => void) => {
    if (this.background) throw Error('A background NFC task is already running.');
    this.background = true;
    this.reconcile();
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      this.background = false;
      this.reconcile();
      if (!this.foregroundOwners) this.client.disconnect();
    };
  };

  /** An Activity mounting during a task adopts its manager without resetting the task's session. */
  initializeForeground = (configuration: ConnectionConfiguration): boolean => {
    if (this.background || !this.foregroundOwners) return false;
    this.client.configure(configuration);
    return true;
  };
  connectForeground = async (): Promise<void> => {
    if (!this.background && this.foregroundOwners > 0) await this.client.connect();
  };
}
