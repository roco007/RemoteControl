#!/usr/bin/env python3
"""Run native lock-screen host admission tests without an Android application build."""
import argparse
import importlib.util
import os
from pathlib import Path
import subprocess
import sys
import tempfile

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
SOURCE = HERE.parent / 'android/src/main/java/com/remotemac/widgets'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--java-home', type=Path, required=True)
    args = parser.parse_args()
    spec = importlib.util.spec_from_file_location('mouse_runner', HERE / 'run-floating-mouse-tests.py')
    runner = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(runner)
    jars = [runner.cached_jar('org.jetbrains.kotlin', name, '2.2.10') for name in
            ['kotlin-compiler-embeddable', 'kotlin-stdlib', 'kotlin-script-runtime', 'kotlin-reflect', 'kotlin-daemon-embeddable']]
    jars += [runner.cached_jar('org.jetbrains.kotlinx', 'kotlinx-coroutines-core-jvm', '1.8.0'),
             runner.cached_jar('org.jetbrains', 'annotations', '13.0')]
    stdlib = runner.cached_jar('org.jetbrains.kotlin', 'kotlin-stdlib', '2.2.10')
    java = args.java_home / 'bin/java'
    names = ['ControlPanelHostPolicy', 'LockScreenControlsPolicy', 'LockScreenNfcSession',
             'LockScreenSectionsPolicy', 'VoiceWidgetSession', 'LockScreenVoiceSession']
    sources = [SOURCE / (name + '.kt') for name in names] + [HERE / (name + 'Test.kt') for name in names]
    with tempfile.TemporaryDirectory(prefix='remotemac-control-panel-') as output:
        subprocess.run(list(map(str, [java, '-cp', os.pathsep.join(map(str, jars)),
            'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler', '-no-stdlib', '-no-reflect', '-classpath', stdlib,
            '-d', output, *sources])), check=True)
        for name in names:
            subprocess.run([str(java), '-cp', os.pathsep.join([output, str(stdlib)]),
                'com.remotemac.widgets.' + name + 'TestKt'], check=True)
    print('Pure host policy passed. Keyguard/notification behavior requires device acceptance.')


if __name__ == '__main__':
    main()
