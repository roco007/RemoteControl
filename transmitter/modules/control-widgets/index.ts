import { requireOptionalNativeModule } from 'expo-modules-core';
export type ControlWidgetKind = 'voice' | 'soundLight' | 'mouse';
export type ControlWidgetRemovalKind = ControlWidgetKind | 'gestures' | 'all';
export interface ControlWidgetRemovalResult { requested: number; removed: number; remaining: number }
export type ControlWidgetAction = 'volume_up' | 'volume_down' | 'mute' | 'play_pause' | 'refresh' | 'brightness_up' | 'brightness_down';
export interface ControlWidgetOutcome { ok: boolean; message: string; volume?: number; muted?: boolean }
export interface LockScreenNfcActionRow { id: string; name: string; target: 'client' | 'server'; runnable: boolean; unavailableReason?: string }
export interface LockScreenNfcRow { id: string; name: string; runnable: boolean; unavailableReason?: string; actions: LockScreenNfcActionRow[] }
export interface DialAdjustmentEvent { operationId: string; sequence: number; createdAt: number; control: 'volume' | 'brightness'; steps: number }
export type MouseInputEvent = { operationId: string; sequence: number; createdAt: number } & (
  | { kind: 'move' | 'scroll'; dx: number; dy: number }
  | { kind: 'click'; button: 'left' | 'right'; count: 1 | 2 }
  | { kind: 'down' | 'up'; button: 'left' | 'right'; pressId: number }
  | { kind: 'navigate' | 'arrow'; direction: 'left' | 'right' | 'up' | 'down' }
  | { kind: 'cancel' }
);
export interface ControlWidgetsStatus {
  supported: boolean; pinningSupported: boolean; voicePermission: boolean;
  floatingDiscVisible?: boolean;
  floatingMouseVisible?: boolean;
  overlayPermission?: boolean;
  notificationPermission?: boolean;
  lockScreenControlsEnabled?: boolean;
  /** Posting is permitted; the phone still controls actual lock-screen visibility. */
  lockScreenNotificationReady?: boolean;
  lockScreenVoiceSupported?: boolean;
  lockScreenReorderingSupported?: boolean;
  /** Legacy preference retained for older native modules. */
  dialMode?: 'auto' | 'tap';
  widgetCounts?: { voice: number; soundLight: number; gestures: number; mouse?: number };
}
export interface ControlWidgetsBridge {
  getStatus(): Promise<ControlWidgetsStatus>;
  requestVoicePermission(): Promise<boolean>;
  /** True means Android settings opened or permission was already granted; refresh getStatus. */
  requestOverlayPermission?(): Promise<boolean>;
  /** Resolves true only when the requested window state has been reached. */
  showFloatingDisc?(): Promise<boolean>;
  hideFloatingDisc?(): Promise<boolean>;
  toggleFloatingDisc?(): Promise<boolean>;
  showFloatingMouse?(): Promise<boolean>;
  hideFloatingMouse?(): Promise<boolean>;
  requestWidgetNotificationPermission?(): Promise<boolean>;
  setLockScreenControlsEnabled?(enabled: boolean): Promise<boolean>;
  openLockScreenNotificationSettings?(): Promise<boolean>;
  setDialMode?(mode: 'auto' | 'tap'): Promise<boolean>;
  requestPin(kind: ControlWidgetKind): Promise<boolean>;
  removeWidgets?(kind: ControlWidgetRemovalKind): Promise<ControlWidgetRemovalResult>;
  openHomeScreen?(): Promise<boolean>;
  isActionActive(operationId: string): Promise<boolean>;
  isLockScreenVoiceActionActive?(operationId: string, hostId: string): Promise<boolean>;
  completeAction(operationId: string, outcome: ControlWidgetOutcome): Promise<boolean>;
  setDialReady(operationId: string, ready: boolean, message: string): Promise<boolean>;
  setMouseReady?(operationId: string, ready: boolean, message: string): Promise<boolean>;
  publishLockScreenNfcCatalog?(operationId: string, catalogId: string, rows: LockScreenNfcRow[]): Promise<boolean>;
  setLockScreenNfcProgress?(operationId: string, message: string): Promise<boolean>;
  addListener(name: 'onWidgetTaskEnded', listener: (event: { operationId: string }) => void): { remove(): void };
  addListener(name: 'onDialAdjustment', listener: (event: DialAdjustmentEvent) => void): { remove(): void };
  addListener(name: 'onMouseInput', listener: (event: MouseInputEvent) => void): { remove(): void };
}
export const controlWidgetsBridge = requireOptionalNativeModule<ControlWidgetsBridge>('RemoteControlWidgets');
