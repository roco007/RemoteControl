import type { HomeWidgets } from './settings';

export type ControllerMode = 'home' | 'mouse' | 'keyboard' | 'gestures' | 'voice' | 'sound-light' | 'nfc' | 'settings';
type HomeControl = { id: Exclude<ControllerMode, 'home' | 'settings'>; label: string; icon: string; description: string; widget?: keyof HomeWidgets };
export const homeControls: readonly HomeControl[] = [
  { id: 'mouse', label: 'Mouse', icon: '↖', description: 'Trackpad, scroll and desktop navigation.' },
  { id: 'keyboard', label: 'Keyboard', icon: '⌨', description: 'Type and run keyboard shortcuts.' },
  { id: 'gestures', label: 'Gestures', icon: '↔', description: 'Your saved motion shortcuts and action lists.' },
  { id: 'voice', label: 'Voice Control', icon: '🎙', description: 'Speak to open apps, find music and control your Mac.', widget: 'voiceControl' },
  { id: 'sound-light', label: 'Lights / Sound', icon: '☼', description: 'Mac volume, playback and display brightness.', widget: 'lightsSound' },
  { id: 'nfc', label: 'NFC', icon: '◉', description: 'Your tags and saved phone or Mac actions.', widget: 'nfc' },
];

export const availableControls = (widgets: HomeWidgets): readonly HomeControl[] => homeControls.filter(control => !control.widget || widgets[control.widget]);
export const availableMode = (mode: ControllerMode, widgets: HomeWidgets): ControllerMode => {
  const control = homeControls.find(candidate => candidate.id === mode);
  return control?.widget && !widgets[control.widget] ? 'home' : mode;
};
