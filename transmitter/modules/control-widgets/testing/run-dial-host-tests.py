#!/usr/bin/env python3
"""Run pure widget policies and real V6 document engines. Never invokes Gradle, adb, or an app build.

Requires JDK17+ and Kotlin (either --kotlin-home or Kotlin2.2.10 in the Gradle cache).
Downloads pinned official artifacts to --cache, and compiles only into a temporary directory.
"""
import argparse
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
import zipfile

sys.dont_write_bytecode = True
from aosp16_host import generate

HERE = Path(__file__).resolve().parent
SOURCE = HERE.parent / 'android/src/main/java/com/remotemac/widgets'
GOOGLE = 'https://dl.google.com/dl/android/maven2/'
VERSION = '1.0.0-alpha22'
AOSP_COMMIT = '99b01a65cc4c104933788b3143285ab6bae65827'
AOSP_TREE_HASH = '50559945bd7fff81f51c09580824610b5a75e4bbcd5e9992430fc16ac1766c06'


def run(command):
    subprocess.run([str(value) for value in command], check=True)


def fetch(cache, name, url, digest=None):
    target = cache / name
    if not target.exists():
        print('Downloading', name, flush=True)
        with urllib.request.urlopen(url, timeout=60) as response:
            data = response.read()
        if digest and hashlib.sha256(data).hexdigest() != digest:
            raise RuntimeError('Unexpected artifact digest: ' + name)
        target.write_bytes(data)
    if digest and hashlib.sha256(target.read_bytes()).hexdigest() != digest:
        raise RuntimeError('Cached artifact digest mismatch: ' + str(target))
    return target


def cached_jar(group, artifact, version):
    matches = sorted((Path.home() / '.gradle/caches/modules-2/files-2.1' / group / artifact / version).glob('*/' + artifact + '-' + version + '.jar'))
    if not matches:
        raise RuntimeError('Missing cached ' + artifact + ':' + version + '; pass --kotlin-home for an installed Kotlin compiler.')
    return matches[0]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--java-home', type=Path, default=os.environ.get('JAVA_HOME'))
    parser.add_argument('--kotlin-home', type=Path)
    parser.add_argument('--cache', type=Path, default=Path.home() / '.cache/remotemac-widget-host-tests')
    args = parser.parse_args()
    java = args.java_home / 'bin/java' if args.java_home else Path(shutil.which('java') or 'java')
    javac = args.java_home / 'bin/javac' if args.java_home else Path(shutil.which('javac') or 'javac')
    args.cache.mkdir(parents=True, exist_ok=True)
    if args.kotlin_home:
        compiler_jars = list((args.kotlin_home / 'lib').glob('*.jar'))
        stdlib = args.kotlin_home / 'lib/kotlin-stdlib.jar'
    else:
        compiler_jars = [cached_jar('org.jetbrains.kotlin', artifact, '2.2.10') for artifact in
                         ['kotlin-compiler-embeddable', 'kotlin-stdlib', 'kotlin-script-runtime', 'kotlin-reflect', 'kotlin-daemon-embeddable']]
        compiler_jars += [cached_jar('org.jetbrains.kotlinx', 'kotlinx-coroutines-core-jvm', '1.8.0'),
                          cached_jar('org.jetbrains', 'annotations', '13.0')]
        stdlib = cached_jar('org.jetbrains.kotlin', 'kotlin-stdlib', '2.2.10')
    if not compiler_jars or not stdlib.exists():
        raise RuntimeError('Kotlin compiler/stdlib not found.')
    compiler = [java, '-cp', os.pathsep.join(map(str, compiler_jars)), 'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler', '-no-stdlib', '-no-reflect']
    artifacts = []
    for name, digest in [('remote-core', '7b42c9ecdb43e858ab864de55d73a86df8c55eced477d6d9aeea71d052f7d65b'),
                         ('remote-creation-core', '36fc2ad9782a46042301f4e15ebc371e333e3538137879da10e5aaad0b3ef3e4')]:
        artifacts.append(fetch(args.cache, name + '.jar', GOOGLE + 'androidx/compose/remote/' + name + '/' + VERSION + '/' + name + '-' + VERSION + '.jar', digest))
    archive = fetch(args.cache, 'remote-creation-android.aar', GOOGLE + 'androidx/compose/remote/remote-creation-android/' + VERSION + '/remote-creation-android-' + VERSION + '.aar', 'e57d4fd54ab96b544874de54bc899c79ff1871583fbe6dfad8cb42f794d9ff4e')
    android_writer = args.cache / 'remote-creation-android.jar'
    with zipfile.ZipFile(archive) as source:
        android_writer.write_bytes(source.read('classes.jar'))
    artifacts.append(android_writer)
    artifacts.append(fetch(args.cache, 'annotation-jvm.jar', GOOGLE + 'androidx/annotation/annotation-jvm/1.9.1/annotation-jvm-1.9.1.jar', '1e343917ebf27ba96fe4dc52b1cad7fd32b738fbc6355bb6cd5b3b305d7212d0'))
    artifacts.append(fetch(args.cache, 'jspecify.jar', 'https://repo.maven.apache.org/maven2/org/jspecify/jspecify/1.0.0/jspecify-1.0.0.jar', '1fad6e6be7557781e4d33729d49ae1cdc8fdda6fe477bb0cc68ce351eafdfbab'))
    aosp_archive = fetch(args.cache, 'aosp16-core.tar.gz', 'https://android.googlesource.com/platform/frameworks/base/+archive/' + AOSP_COMMIT + '/core/java/com/android/internal/widget/remotecompose/core.tar.gz')
    with tempfile.TemporaryDirectory(prefix='remote-mac-dial-host-') as work:
        work = Path(work)
        classes = work / 'classes'
        classes.mkdir()
        runtime = os.pathsep.join(map(str, [stdlib, classes] + artifacts))
        run([javac, '-cp', runtime, '-d', classes, HERE / 'RemoteComposeHostContext.java'])
        names = ['WidgetPolicy', 'VoiceWidgetSession', 'WidgetDialSession', 'WidgetRemovalPolicy',
                 'FloatingDialGesture', 'FloatingDialSession', 'FloatingMouseGesture', 'FloatingMouseSession',
                 'ControlPanelHostPolicy', 'LockScreenControlsPolicy', 'LockScreenNfcSession',
                 'LockScreenSectionsPolicy', 'LockScreenVoiceSession']
        kotlin_sources = [SOURCE / (name + '.kt') for name in names] + [HERE / (name + 'Test.kt') for name in names]
        kotlin_sources += [SOURCE / 'RemoteComposeDialDocument.kt', HERE / 'RemoteComposeDialDocumentTest.kt']
        run(compiler + ['-classpath', runtime, '-d', classes] + kotlin_sources)
        for name in names + ['RemoteComposeDialDocument']:
            run([java, '-Dremotemac.documentOutput=' + str(work), '-cp', runtime, 'com.remotemac.widgets.' + name + 'TestKt'])
        aosp = work / 'aosp'
        aosp.mkdir()
        with tarfile.open(aosp_archive) as archive:
            digest = hashlib.sha256()
            for entry in sorted((item for item in archive.getmembers() if item.isfile()), key=lambda item: item.name):
                data = archive.extractfile(entry).read()
                digest.update(entry.name.encode() + b'\0' + hashlib.sha256(data).digest())
                target = aosp / entry.name
                if not target.resolve().is_relative_to(aosp.resolve()):
                    raise RuntimeError('Unsafe source archive path')
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(data)
            if digest.hexdigest() != AOSP_TREE_HASH:
                raise RuntimeError('Unexpected AOSP16 source tree digest')
        host = work / 'aosp-host'
        generate(HERE / 'RemoteComposeHostContext.java', host)
        old_classes = work / 'aosp-classes'
        old_classes.mkdir()
        sources = list(aosp.rglob('*.java')) + list(host.rglob('*.java')) + [HERE / 'ExactDialTest.java']
        # Argfile keeps a reproducible invocation below OS command-length limits; quote paths.
        arguments = work / 'aosp-sources.txt'
        arguments.write_text('\n'.join('"' + str(path).replace('\\', '\\\\').replace('"', '\\"') + '"' for path in sources))
        run([javac, '-cp', runtime, '-d', old_classes, '@' + str(arguments)])
        run([java, '-cp', os.pathsep.join(map(str, [old_classes, classes, stdlib])),
             'com.remotemac.widgets.ExactDialTest', work / 'dial-ready-v6.bin', work / 'dial-idle-v6.bin'])
        print('Host checks passed. Android launcher rendering, PendingIntent delivery, and device transport remain untested.')


if __name__ == '__main__':
    main()
