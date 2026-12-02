import type { NfcAction } from "./tag-routing";

export type ActionBatchResult =
  | { index: number; status: "success"; error?: never }
  | { index: number; status: "error"; error: unknown };

export type ActionBatchProgress =
  | { index: number; status: "running"; error?: never }
  | ActionBatchResult;

/** Execute the selected actions once, in order, even when an earlier action fails. */
export async function executeActionBatch(
  actions: readonly NfcAction[],
  execute: (action: NfcAction, index: number) => Promise<void>,
  onProgress?: (progress: ActionBatchProgress) => void,
): Promise<ActionBatchResult[]> {
  // All launch fields are primitive values. Copy both the array and each action
  // before the first await so later editor changes cannot alter queued actions.
  const queued = actions.map((action) => ({ ...action }));
  const results: ActionBatchResult[] = [];
  const report = (progress: ActionBatchProgress) => {
    try {
      onProgress?.(progress);
    } catch {
      // A progress display failure must not prevent the remaining actions.
    }
  };

  for (let index = 0; index < queued.length; index++) {
    report({ index, status: "running" });
    let result: ActionBatchResult;
    try {
      await execute(queued[index]!, index);
      result = { index, status: "success" };
    } catch (error) {
      result = { index, status: "error", error };
    }
    results.push(result);
    report(result);
  }
  return results;
}
