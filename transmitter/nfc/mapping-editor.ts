import {
  DEFAULT_SERVER_BASE_URL,
  normalizeNfcSerial,
  parseNfcConfig,
  parseNfcConfigJson,
  type NfcActionType,
  type NfcActionTarget,
  type NfcConfig,
} from "./tag-routing";

export interface ActionDraft {
  id: string;
  actionType: NfcActionType;
  val: string;
  displayName: string;
  target: NfcActionTarget;
  serverBaseUrl: string;
  extra?: Record<string, unknown>;
}

export interface TagDraft {
  id: string;
  serial: string;
  name: string;
  actions: ActionDraft[];
  extra?: Record<string, unknown>;
}

/** Give React stable row ids while keeping fields outside the card editor intact. */
export function draftFromConfig(
  config: NfcConfig,
  nextId: () => string,
): TagDraft[] {
  return Object.entries(config).map(([serial, tag]) => {
    const { name, actions, ...extra } = tag;
    return {
      id: nextId(),
      serial,
      name,
      actions: actions.map((action) => {
        const {
          actionType,
          val,
          displayName,
          target,
          serverBaseUrl,
          ...actionExtra
        } = action;
        return {
          id: nextId(),
          actionType,
          val,
          displayName: displayName ?? "",
          target: target ?? "client",
          serverBaseUrl: serverBaseUrl ?? DEFAULT_SERVER_BASE_URL,
          ...(Object.keys(actionExtra).length ? { extra: actionExtra } : {}),
        };
      }),
      ...(Object.keys(extra).length ? { extra } : {}),
    };
  });
}

export function newTagDraft(id: string): TagDraft {
  return { id, serial: "", name: "", actions: [] };
}

export function newActionDraft(
  id: string,
  serverBaseUrl = DEFAULT_SERVER_BASE_URL,
): ActionDraft {
  return {
    id,
    actionType: "open_url",
    val: "",
    displayName: "",
    target: "client",
    serverBaseUrl,
  };
}

/** Accept a complete mapping file only when the card editor can save it. */
export function importDraftFromJson(
  input: string,
  nextId: () => string,
): TagDraft[] {
  const draft = draftFromConfig(parseNfcConfigJson(input), nextId);
  configFromDraft(draft);
  return draft;
}

/** Export the current editor contents, including edits not saved locally. */
export function exportDraftAsJson(tags: readonly TagDraft[]): string {
  return `${JSON.stringify(configFromDraft(tags), null, 2)}\n`;
}

/** IDs belong to the editor, so recreating them does not make content dirty. */
export function draftFingerprint(tags: readonly TagDraft[]): string {
  return JSON.stringify(
    tags.map((tag) => ({
      serial: tag.serial,
      name: tag.name,
      extra: tag.extra,
      actions: tag.actions.map((action) => ({
        actionType: action.actionType,
        val: action.val,
        displayName: action.displayName,
        target: action.target,
        serverBaseUrl: action.serverBaseUrl,
        extra: action.extra,
      })),
    })),
  );
}

/** Build the full serial-keyed document, then reuse its existing action checks. */
export function configFromDraft(tags: readonly TagDraft[]): NfcConfig {
  const config: NfcConfig = {};
  const normalizedSerials = new Set<string>();

  for (const tag of tags) {
    const serial = tag.serial.trim();
    const normalizedSerial = normalizeNfcSerial(serial);
    if (
      !serial ||
      !/^[0-9a-fA-F: -]+$/.test(serial) ||
      !normalizedSerial ||
      normalizedSerial.length % 2 !== 0
    ) {
      throw new Error(
        `Tag serial "${serial}" must contain whole hexadecimal bytes; colons, hyphens, and spaces are allowed.`,
      );
    }
    if (normalizedSerials.has(normalizedSerial)) {
      throw new Error(`Tag serial "${serial}" duplicates another tag.`);
    }
    normalizedSerials.add(normalizedSerial);

    config[serial] = {
      ...tag.extra,
      name: tag.name,
      actions: tag.actions.map((action) => ({
        ...action.extra,
        actionType: action.actionType,
        val: action.val,
        displayName: action.displayName,
        target: action.target,
        serverBaseUrl: action.serverBaseUrl,
      })),
    };
  }

  return parseNfcConfig(config);
}
