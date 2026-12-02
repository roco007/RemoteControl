interface Dependencies {
  client: { whenDisconnected(): Promise<void> };
  runtime: { beginBackground(): () => void; flushPairingPersistence(): Promise<void> };
  gesture: { acquireBackgroundConnection(owner: string): Promise<boolean>; releaseBackgroundConnection(owner: string): Promise<void> } | null;
  bluetooth: { setBackgroundExecution?(owner: string, active: boolean): Promise<unknown> } | null;
}

async function boundedCleanup(work: Promise<unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { await Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error('Background connection cleanup timed out.')), 2_000); })]); }
  finally { clearTimeout(timer); }
}

/** NFC and launcher controls share the same native/JS ownership and teardown order. */
export async function acquireBackgroundConnectionLease(deps: Dependencies, owner: string, signal: AbortSignal,
  assertActive: () => void = () => { if (signal.aborted) throw Error('Background action ended.'); }): Promise<() => Promise<void>> {
  if (!deps.gesture?.acquireBackgroundConnection) throw Error('Install the updated Android app to use background controls.');
  let nativeLease = false; let bleLease = false; let releaseShared: (() => void) | undefined;
  let releasing: Promise<void> | undefined;
  const release = () => releasing ??= (async () => {
    if (!nativeLease && !bleLease && !releaseShared) return;
    try {
      const releaseJS = releaseShared; releaseShared = undefined; releaseJS?.();
      // A native gesture session must wait for physical GATT/socket teardown.
      await boundedCleanup(deps.client.whenDisconnected());
    } finally {
      try {
        if (bleLease) { bleLease = false; await boundedCleanup(deps.bluetooth?.setBackgroundExecution?.(owner, false) ?? Promise.resolve()); }
      } finally {
        if (nativeLease) { nativeLease = false; await boundedCleanup(deps.gesture?.releaseBackgroundConnection(owner) ?? Promise.resolve()); }
      }
    }
    await boundedCleanup(deps.runtime.flushPairingPersistence()).catch(() => {});
  })();
  try {
    assertActive();
    nativeLease = await deps.gesture.acquireBackgroundConnection(owner);
    if (!nativeLease) throw Error('Another remote action is still running. Try again when it finishes.');
    assertActive();
    if (deps.bluetooth?.setBackgroundExecution) {
      // A rejected bridge promise may already have handed ownership to native.
      bleLease = true; await deps.bluetooth.setBackgroundExecution(owner, true);
    }
    assertActive();
    releaseShared = deps.runtime.beginBackground();
    return release;
  } catch (error) { await release().catch(() => {}); throw error; }
}
