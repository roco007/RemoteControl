#!/usr/bin/env python3
"""Run the floating Mouse panel's pure Kotlin gesture tests without Gradle or an Android app build."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
SOURCE = HERE.parent / 'android/src/main/java/com/remotemac/widgets'


def cached_jar(group, artifact, version):
    matches = sorted((Path.home() / '.gradle/caches/modules-2/files-2.1' / group / artifact / version)
                     .glob('*/' + artifact + '-' + version + '.jar'))
    if not matches:
        raise RuntimeError('Missing cached ' + artifact + ':' + version + '; pass --kotlin-home.')
    return matches[0]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--java-home', type=Path, default=os.environ.get('JAVA_HOME'))
    parser.add_argument('--kotlin-home', type=Path)
    parser.add_argument('--android-jar', type=Path, help='Optionally typecheck the View against an existing Android API jar.')
    args = parser.parse_args()
    java = args.java_home / 'bin/java' if args.java_home else Path(shutil.which('java') or 'java')
    if args.kotlin_home:
        jars = list((args.kotlin_home / 'lib').glob('*.jar'))
        stdlib = args.kotlin_home / 'lib/kotlin-stdlib.jar'
    else:
        jars = [cached_jar('org.jetbrains.kotlin', name, '2.2.10') for name in
                ['kotlin-compiler-embeddable', 'kotlin-stdlib', 'kotlin-script-runtime', 'kotlin-reflect', 'kotlin-daemon-embeddable']]
        jars += [cached_jar('org.jetbrains.kotlinx', 'kotlinx-coroutines-core-jvm', '1.8.0'),
                 cached_jar('org.jetbrains', 'annotations', '13.0')]
        stdlib = cached_jar('org.jetbrains.kotlin', 'kotlin-stdlib', '2.2.10')
    with tempfile.TemporaryDirectory(prefix='remotemac-floating-mouse-') as output:
        classpath = os.pathsep.join(map(str, [stdlib] + ([args.android_jar] if args.android_jar else [])))
        compiler = [java, '-cp', os.pathsep.join(map(str, jars)), 'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler',
                    '-no-stdlib', '-no-reflect', '-classpath', classpath, '-d', output,
                    SOURCE / 'FloatingMouseGesture.kt', HERE / 'FloatingMouseGestureTest.kt',
                    SOURCE / 'FloatingMouseSession.kt', HERE / 'FloatingMouseSessionTest.kt']
        if args.android_jar:
            compiler.append(SOURCE / 'FloatingMouseView.kt')
        subprocess.run(list(map(str, compiler)), check=True)
        subprocess.run([str(java), '-cp', os.pathsep.join([output, str(stdlib)]),
                        'com.remotemac.widgets.FloatingMouseGestureTestKt'], check=True)
        subprocess.run([str(java), '-cp', os.pathsep.join([output, str(stdlib)]),
                        'com.remotemac.widgets.FloatingMouseSessionTestKt'], check=True)
    print('Pure host checks passed. Android window input and device transport remain untested.')


if __name__ == '__main__':
    main()
