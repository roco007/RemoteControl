# Native speech recognition

Local Expo module `RemoteSpeechRecognizer` captures one foreground English (`en-US`) utterance. It emits bounded partial/final text and errors tagged with the caller's session ID. Interpretation, validation, and Mac commands stay in the existing JavaScript voice controller and ConnectionManager.

- Android uses `SpeechRecognizer`, preferring its on-device service when available. If the local English model is unavailable before transcription, it uses the installed platform speech service. That service may require internet and process audio remotely.
- iOS uses `SFSpeechRecognizer` and `AVAudioEngine`, requiring on-device recognition when supported and otherwise using Apple's speech service. Speech and microphone permissions are requested on the first microphone tap. Capture ends after an utterance pause or 17 seconds; the session has a 20-second deadline.
- Cancel, completion, errors, and native app backgrounding release recognition/audio resources. Generation and session checks discard callbacks from canceled permission requests and old recognizers. Audio is not saved by this module.
- Android requires `RECORD_AUDIO` and recognition-service package visibility. The config plugin supplies those declarations and the iOS usage descriptions. Both platforms use APIs already included with the OS; no speech package or model download was added.

This module requires a rebuilt native app. It is unavailable in Expo Go and the web preview. Source and plugin checks do not establish microphone behavior; verify permissions, real transcription, silence/finalization, cancellation, interruptions, backgrounding, and no-network behavior on each physical platform after an authorized native build.

API references: [Android SpeechRecognizer](https://developer.android.com/reference/android/speech/SpeechRecognizer), [Apple speech permissions](https://developer.apple.com/documentation/speech/asking-permission-to-use-speech-recognition), [Apple on-device recognition](https://developer.apple.com/documentation/speech/sfspeechrecognizer/supportsondevicerecognition), [Apple recognition requests](https://developer.apple.com/documentation/speech/sfspeechrecognizer/recognitiontask(with:resulthandler:)).
