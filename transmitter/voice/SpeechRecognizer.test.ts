import { describe, expect, it, vi } from 'vitest';
import { NativeSpeechRecognizer, type SpeechBridge } from './SpeechRecognizer';

function native() {
  const listeners = new Map<string, Set<(value: any) => void>>();
  const bridge = {
    start: vi.fn(async (_id: string) => {}), cancel: vi.fn(async () => {}),
    addListener(name: string, listener: (value: any) => void) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name)!.add(listener);
      return { remove: () => { listeners.get(name)!.delete(listener); } };
    },
  } satisfies SpeechBridge;
  const emit = (name: string, value: unknown) => listeners.get(name)?.forEach(listener => listener(value));
  return { bridge, emit, recognizer: new NativeSpeechRecognizer(bridge) };
}
describe('native speech adapter', () => {
  it('accepts only callbacks for the current native session and removes them on cancel', async () => {
    const { recognizer, bridge, emit } = native(); const result = vi.fn();
    await recognizer.start({ result, error: vi.fn() }); const id = bridge.start.mock.calls[0]![0];
    emit('onResult', { sessionId: 'old', text: 'Lock', final: true }); expect(result).not.toHaveBeenCalled();
    emit('onResult', { sessionId: id, text: 'Pause', final: true }); expect(result).toHaveBeenCalledOnce();
    await recognizer.cancel(); emit('onResult', { sessionId: id, text: 'Lock', final: true }); expect(result).toHaveBeenCalledOnce();
  });
  it('does not start the microphone if canceled while awaiting native cleanup', async () => {
    const { recognizer, bridge } = native(); let release!: () => void;
    bridge.cancel.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
    const starting = recognizer.start({ result: vi.fn(), error: vi.fn() });
    await recognizer.cancel(); release(); await starting;
    expect(bridge.start).not.toHaveBeenCalled();
  });
  it('ignores a permission-delayed native start and its events after cancellation', async () => {
    const { recognizer, bridge, emit } = native(); const result = vi.fn(); let finishPermission!: () => void;
    bridge.start.mockImplementationOnce(() => new Promise<void>(resolve => { finishPermission = resolve; }));
    const starting = recognizer.start({ result, error: vi.fn() });
    await Promise.resolve();
    const oldSession = bridge.start.mock.calls[0]![0];
    await recognizer.cancel(); finishPermission(); await starting;
    emit('onResult', { sessionId: oldSession, text: 'Lock', final: true });
    expect(result).not.toHaveBeenCalled();
    await recognizer.start({ result, error: vi.fn() });
    emit('onResult', { sessionId: oldSession, text: 'Lock', final: true });
    expect(result).not.toHaveBeenCalled();
    const newSession = bridge.start.mock.calls[1]![0];
    emit('onResult', { sessionId: newSession, text: 'Pause', final: true });
    expect(result).toHaveBeenCalledOnce();
  });
  it('reports unavailable native recognition explicitly', async () => {
    const recognizer = new NativeSpeechRecognizer(null);
    expect(recognizer.available).toBe(false);
    await expect(recognizer.start({ result: vi.fn(), error: vi.fn() })).rejects.toThrow('native Remote Mac build');
  });
});
