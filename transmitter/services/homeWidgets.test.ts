import { describe, expect, it } from 'vitest';
import { availableControls, availableMode } from './homeWidgets';

describe('Home widget navigation', () => {
  it('keeps primary controls and hides only the optional widgets disabled in settings', () => {
    expect(availableControls({ voiceControl: false, lightsSound: false, nfc: true }).map(control => control.id))
      .toEqual(['mouse', 'keyboard', 'gestures', 'nfc']);
  });
  it('returns to Home if the selected optional widget is disabled', () => {
    const widgets = { voiceControl: false, lightsSound: false, nfc: false };
    expect(availableMode('voice', widgets)).toBe('home');
    expect(availableMode('sound-light', widgets)).toBe('home');
    expect(availableMode('nfc', widgets)).toBe('home');
    expect(availableMode('keyboard', widgets)).toBe('keyboard');
    expect(availableMode('settings', widgets)).toBe('settings');
  });
});
