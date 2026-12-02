import { beforeEach, describe, expect, it, vi } from "vitest";

const nativeFiles = vi.hoisted(() => ({
  files: new Map<string, string>(),
  shared: [] as { uri: string; contents: string | undefined }[],
  writeBarrier: Promise.resolve(),
  writeError: null as Error | null,
  onWrite: () => {},
}));

vi.mock("react-native", () => ({ Platform: { OS: "android" } }));
vi.mock("expo-document-picker", () => ({}));
vi.mock("expo-file-system", () => ({
  Paths: { cache: "file:///cache" },
  File: class {
    uri: string;
    constructor(directory: string, name: string) {
      this.uri = `${directory}/${name}`;
    }
    create() {
      nativeFiles.files.set(this.uri, "");
    }
    async write(contents: string) {
      nativeFiles.onWrite();
      await nativeFiles.writeBarrier;
      if (nativeFiles.writeError) throw nativeFiles.writeError;
      nativeFiles.files.set(this.uri, contents);
    }
  },
}));
vi.mock("expo-sharing", () => ({
  isAvailableAsync: async () => true,
  shareAsync: async (uri: string) => {
    nativeFiles.shared.push({ uri, contents: nativeFiles.files.get(uri) });
  },
}));

import { exportMappingJsonFile } from "./mapping-file-io";

beforeEach(() => {
  nativeFiles.files.clear();
  nativeFiles.shared = [];
  nativeFiles.writeBarrier = Promise.resolve();
  nativeFiles.writeError = null;
  nativeFiles.onWrite = () => {};
});

describe("native mapping file export", () => {
  it("waits for the file bytes before opening the share sheet", async () => {
    let finishWrite!: () => void;
    nativeFiles.writeBarrier = new Promise<void>((resolve) => {
      finishWrite = resolve;
    });
    const writeStarted = new Promise<void>((resolve) => {
      nativeFiles.onWrite = resolve;
    });
    const contents = JSON.stringify({ "AA:BB": { name: "Desk", actions: [] } });

    const exporting = exportMappingJsonFile(contents, "desk.json");
    await writeStarted;
    expect(nativeFiles.shared).toEqual([]);
    finishWrite();
    await exporting;

    expect(nativeFiles.shared).toEqual([
      { uri: "file:///cache/desk.json", contents },
    ]);
  });

  it("propagates a failed write without sharing an empty file", async () => {
    nativeFiles.writeError = new Error("Device storage is full.");

    await expect(exportMappingJsonFile("{}", "desk.json")).rejects.toThrow(
      "Device storage is full.",
    );
    expect(nativeFiles.shared).toEqual([]);
  });
});
