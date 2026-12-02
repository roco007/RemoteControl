export interface SpeechResult { text: string; final: boolean; confidence?: number }
export interface SpeechCallbacks { result(value: SpeechResult): void; error(message: string): void }
export interface SpeechRecognizer {
  readonly available: boolean;
  start(callbacks: SpeechCallbacks): Promise<void>;
  cancel(): Promise<void>;
}
export interface SpeechBridge {
  start(sessionId: string): Promise<void>;
  cancel(): Promise<void>;
  addListener(name: 'onResult', listener: (event: SpeechResult & { sessionId: string }) => void): { remove(): void };
  addListener(name: 'onError', listener: (event: { sessionId: string; message: string }) => void): { remove(): void };
}

let speechSequence = 0;
/** Platform audio only; it has no connection or command-execution access. */
export class NativeSpeechRecognizer implements SpeechRecognizer {
  private generation = 0;
  private subscriptions: { remove(): void }[] = [];
  get available() { return !!this.bridge; }
  constructor(private bridge: SpeechBridge | null) {}
  async start(callbacks: SpeechCallbacks) {
    const generation = ++this.generation;
    this.clearListeners();
    await this.bridge?.cancel();
    if (generation !== this.generation) return;
    if (!this.bridge) throw Error('Voice recognition requires a native Remote Mac build. You can type a command below.');
    const sessionId = `speech-${Date.now()}-${++speechSequence}`;
    this.subscriptions = [
      this.bridge.addListener('onResult', event => {
        if (generation === this.generation && event.sessionId === sessionId) callbacks.result(event);
      }),
      this.bridge.addListener('onError', event => {
        if (generation === this.generation && event.sessionId === sessionId) callbacks.error(event.message);
      }),
    ];
    try { await this.bridge.start(sessionId); }
    catch (error) { if (generation === this.generation) await this.cancel(); throw error; }
  }
  async cancel() {
    ++this.generation;
    this.clearListeners();
    await this.bridge?.cancel();
  }
  private clearListeners() {
    this.subscriptions.forEach(subscription => subscription.remove());
    this.subscriptions = [];
  }
}
