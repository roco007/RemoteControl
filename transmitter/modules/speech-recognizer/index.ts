import { requireOptionalNativeModule } from 'expo-modules-core';
import type { SpeechBridge } from '../../voice/SpeechRecognizer';

/** Captures one foreground utterance. Command interpretation and delivery stay in JS. */
export const speechRecognizerBridge = requireOptionalNativeModule<SpeechBridge>('RemoteSpeechRecognizer');
