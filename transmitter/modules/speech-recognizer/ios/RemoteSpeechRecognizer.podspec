Pod::Spec.new do |s|
  s.name = 'RemoteSpeechRecognizer'
  s.version = '1.0.0'
  s.summary = 'Foreground voice command transcription for Remote Mac'
  s.description = 'Uses Speech and AVAudioEngine for one bounded voice command; no remote-control networking.'
  s.author = 'Remote Mac'
  s.homepage = 'https://github.com/remote-mac-control'
  s.license = { :type => 'MIT' }
  s.platforms = { :ios => '15.1' }
  s.source = { :git => '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'Speech', 'AVFoundation'
  s.source_files = '**/*.{h,m,mm,swift}'
  s.swift_version = '5.9'
end
