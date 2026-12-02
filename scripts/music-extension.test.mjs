import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createContext, discoverMusicProfile, extensionIdentity, installExtension, prepareExtension, uninstallExtension, validateBridgeConfig } from './music-extension-support.mjs';

const repository = dirname(dirname(fileURLToPath(import.meta.url)));
const sourceManifest = JSON.parse(readFileSync(join(repository, 'browser-extension/youtube-music/manifest.json'), 'utf8'));
const appID = 'abcdefghijklmnopabcdefghijklmnop';
const instanceID = '12345678-1234-4234-9234-123456789abc';
const writeJSON = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
const readJSON = path => JSON.parse(readFileSync(path, 'utf8'));
const mode = path => lstatSync(path).mode & 0o777;

function fixture(t) {
  const temporary = realpathSync(mkdtempSync(join(tmpdir(), 'music extension ')));
  t.after(() => rmSync(temporary, { recursive: true, force: true }));
  const home = join(temporary, 'home'), root = join(temporary, "checkout ' with spaces");
  const chrome = join(home, 'Library/Application Support/Google/Chrome');
  const appRoot = join(home, 'Applications');
  const app = join(appRoot, 'YouTube Music.app');
  const source = join(root, 'browser-extension/youtube-music');
  const receiver = join(root, 'dist/Remote Mac Control.app/Contents/MacOS/RemoteMacReceiver');
  for (const path of [source, join(chrome, 'Default'), join(chrome, 'Profile 1'), join(app, 'Contents'), dirname(receiver)]) mkdirSync(path, { recursive: true });
  const metadata = {
    CrBundleIdentifier: 'com.google.Chrome', CFBundleExecutable: 'app_mode_loader',
    CrAppModeShortcutID: appID, CFBundleIdentifier: `com.google.Chrome.app.${appID}`,
    CrAppModeShortcutURL: 'https://music.youtube.com/',
    CrAppModeUserDataDir: join(chrome, '-/Web Applications', `_crx_${appID}`),
  };
  const registration = { app_shims: { [appID]: { installed_profiles: ['Default', 'Profile 1'], last_active_profiles: ['Profile 1'] } } };
  writeJSON(join(app, 'Contents/Info.plist'), metadata);
  writeJSON(join(chrome, 'Local State'), registration);
  writeJSON(join(source, 'manifest.json'), sourceManifest);
  for (const file of ['background.js', 'controller.mjs', 'native-bridge.mjs', 'page-playback.mjs', 'page-controls.mjs', 'page-youtube.mjs', 'page-youtube-controls.mjs', 'popup.js', 'popup.html', 'popup.css']) writeFileSync(join(source, file), `fixture ${file}\n`);
  writeFileSync(join(source, 'bridge.test.mjs'), 'must not ship');
  writeFileSync(receiver, `#!${process.execPath}\nrequire('node:fs').writeFileSync(process.env.FIXTURE_ARGV,JSON.stringify(process.argv.slice(2)));\n`, { mode: 0o755 });
  let now = 1_800_000_000_000;
  const context = createContext({ repository: root, home, applicationRoots: [appRoot], readPlist: readJSON, now: () => now });
  const config = join(home, 'Library/Application Support/RemoteMacControl/music-bridge.json');
  const wrapper = join(dirname(config), 'music-native-host');
  const manifest = join(chrome, 'NativeMessagingHosts/com.remotemac.youtube_music.json');
  return { temporary, home, root, chrome, app, source, receiver, metadata, registration, context, config, wrapper, manifest,
    advance: ms => { now += ms; },
    saveRegistration: () => writeJSON(join(chrome, 'Local State'), registration),
    saveMetadata: () => writeJSON(join(app, 'Contents/Info.plist'), metadata),
  };
}

function tree(path) {
  return readdirSync(path, { withFileTypes: true }).flatMap(entry => {
    const child = join(path, entry.name);
    return entry.isDirectory() ? tree(child) : [[child, readFileSync(child).toString('base64')]];
  });
}

function addYouTube(f, profile = 'Profile 1') {
  const youtubeID = 'ponmlkjihgfedcbaponmlkjihgfedcba';
  const app = join(f.home, 'Applications/YouTube.app');
  const metadata = { ...f.metadata, CrAppModeShortcutID: youtubeID,
    CFBundleIdentifier: `com.google.Chrome.app.${youtubeID}`, CrAppModeShortcutURL: 'https://www.youtube.com/?feature=ytca',
    CrAppModeUserDataDir: join(f.chrome, '-/Web Applications', `_crx_${youtubeID}`) };
  mkdirSync(join(app, 'Contents'), { recursive: true });
  writeJSON(join(app, 'Contents/Info.plist'), metadata);
  f.registration.app_shims[youtubeID] = { installed_profiles: ['Default', 'Profile 1'], last_active_profiles: [profile] };
  f.saveRegistration();
  return { app, metadata, youtubeID, save: () => writeJSON(join(app, 'Contents/Info.plist'), metadata) };
}

test('manifest limits playback to exact Music and YouTube hosts and keeps a stable identity', () => {
  assert.equal(sourceManifest.manifest_version, 3);
  assert.deepEqual(sourceManifest.permissions, ['nativeMessaging', 'storage', 'scripting']);
  assert.deepEqual(sourceManifest.host_permissions, ['https://music.youtube.com/*', 'https://www.youtube.com/*']);
  assert.deepEqual(sourceManifest.background, { service_worker: 'background.js', type: 'module' });
  assert.match(extensionIdentity(sourceManifest), /^[a-p]{32}$/);
  assert.equal(extensionIdentity(sourceManifest), extensionIdentity({ ...sourceManifest }));
  assert.throws(() => extensionIdentity({ ...sourceManifest, permissions: ['nativeMessaging', 'storage', 'tabs'] }));
  assert.throws(() => extensionIdentity({ ...sourceManifest, key: 'not a public key' }));
  assert.throws(() => extensionIdentity({ ...sourceManifest, host_permissions: ['https://*.youtube.com/*'] }));
  assert.throws(() => extensionIdentity({ ...sourceManifest, host_permissions: ['<all_urls>'] }));
});

test('review includes the installed YouTube app and preserves the existing Music profile', t => {
  const f = fixture(t), youtube = addYouTube(f), before = tree(f.home);
  const plan = prepareExtension(f.context);
  assert.deepEqual(tree(f.home), before);
  assert.equal(plan.selectedApplication.appID, appID);
  assert.ok(plan.selectedYouTubeApplication);
  assert.equal(plan.selectedYouTubeApplication.appID, youtube.youtubeID);
  assert.equal(plan.selectedYouTubeApplication.profile, plan.selectedApplication.profile);
  assert.deepEqual(plan.hostPermissions, ['https://music.youtube.com/*', 'https://www.youtube.com/*']);
});

test('review rejects a YouTube app in another Chrome profile without changing installation', t => {
  const f = fixture(t); addYouTube(f, 'Default'); const before = tree(f.home);
  assert.throws(() => prepareExtension(f.context), /same.*profile|different.*profile/i);
  assert.deepEqual(tree(f.home), before);
});

test('review rejects a forged YouTube app origin', t => {
  const f = fixture(t), youtube = addYouTube(f);
  youtube.metadata.CrAppModeShortcutURL = 'https://www.youtube.com.evil.test/'; youtube.save();
  assert.throws(() => prepareExtension(f.context), /identity|YouTube/i);
});

test('installation rechecks the reviewed YouTube profile before any home writes', t => {
  const f = fixture(t), youtube = addYouTube(f); prepareExtension(f.context);
  f.registration.app_shims[youtube.youtubeID].last_active_profiles = ['Default']; f.saveRegistration();
  const before = tree(f.home);
  assert.throws(() => installExtension(f.context), /profile|review/i);
  assert.deepEqual(tree(f.home), before);
});

test('candidate staging leaves the currently loaded extension directory unchanged', t => {
  const f = fixture(t); const live = prepareExtension(f.context); const before = tree(live.extensionDirectory);
  const context = createContext({ ...f.context, stageName: 'youtube-video-extension-review' });
  const candidate = prepareExtension(context);
  assert.equal(candidate.extensionDirectory, join(f.root, 'dist/youtube-video-extension-review'));
  assert.deepEqual(tree(live.extensionDirectory), before);
  assert.throws(() => createContext({ ...f.context, stageName: '../escape' }), /stage/i);
});

test('discovery uses installed Music metadata and its last-active registered profile', t => {
  const f = fixture(t); const found = discoverMusicProfile(f.context);
  assert.equal(found.profile, 'Profile 1'); assert.equal(found.userDataDirectory, f.chrome); assert.equal(found.appID, appID);
  f.registration.app_shims[appID].last_active_profiles = ['not-installed']; f.saveRegistration();
  assert.equal(discoverMusicProfile(f.context).profile, 'Default');
});

for (const profile of ['Guest Profile', 'System Profile', '../Default', 'bad/profile', '']) {
  test(`discovery rejects unsafe profile ${JSON.stringify(profile)}`, t => {
    const f = fixture(t); f.registration.app_shims[appID] = { installed_profiles: [profile], last_active_profiles: [profile] }; f.saveRegistration();
    assert.throws(() => discoverMusicProfile(f.context), /profile/i);
  });
}

test('discovery rejects mismatched application identity and non-Music origins', t => {
  const f = fixture(t); f.metadata.CFBundleIdentifier = 'com.google.Chrome.app.wrong'; f.saveMetadata();
  assert.throws(() => discoverMusicProfile(f.context));
  f.metadata.CFBundleIdentifier = `com.google.Chrome.app.${appID}`; f.metadata.CrAppModeShortcutURL = 'https://example.com/'; f.saveMetadata();
  assert.throws(() => discoverMusicProfile(f.context));
});

test('prepare stages reviewable files and plan without any home/profile writes', t => {
  const f = fixture(t), before = tree(f.home);
  const plan = prepareExtension(f.context);
  assert.deepEqual(tree(f.home), before);
  assert.equal(plan.extensionID, extensionIdentity(sourceManifest)); assert.equal(plan.selectedApplication.profile, 'Profile 1');
  assert.deepEqual(plan.permissions, ['nativeMessaging', 'storage', 'scripting']);
  assert.ok(existsSync(join(plan.extensionDirectory, 'background.js')));
  assert.ok(existsSync(join(plan.extensionDirectory, 'controller.mjs')) && existsSync(join(plan.extensionDirectory, 'native-bridge.mjs')));
  assert.ok(existsSync(join(plan.extensionDirectory, 'page-playback.mjs')));
  assert.ok(existsSync(join(plan.extensionDirectory, 'page-controls.mjs')));
  assert.ok(existsSync(join(plan.extensionDirectory, 'page-youtube.mjs')));
  assert.ok(!existsSync(join(plan.extensionDirectory, 'bridge.test.mjs')));
  assert.ok(!existsSync(f.config) && !existsSync(f.manifest));
  assert.equal(readJSON(join(plan.extensionDirectory, 'installation-plan.json')).extensionID, plan.extensionID);
  assert.equal(JSON.stringify(plan).includes('pairingSecret'), false);
});

test('prepare rejects symlinked runtime input and foreign output folders', t => {
  const f = fixture(t); rmSync(join(f.source, 'popup.js')); symlinkSync(f.receiver, join(f.source, 'popup.js'));
  assert.throws(() => prepareExtension(f.context), /symbolic|symlink/i);
  rmSync(join(f.source, 'popup.js')); writeFileSync(join(f.source, 'popup.js'), 'fixture');
  const output = join(f.root, 'dist/youtube-music-extension'); mkdirSync(output); writeFileSync(join(output, 'unrelated'), 'keep');
  assert.throws(() => prepareExtension(f.context), /owned|existing/i);
  assert.equal(readFileSync(join(output, 'unrelated'), 'utf8'), 'keep');
});

test('install creates private config and an exact-origin native host with safely quoted executable arguments', t => {
  const f = fixture(t); prepareExtension(f.context); const result = installExtension(f.context);
  const config = readJSON(f.config), host = readJSON(f.manifest);
  assert.equal(config.version, 1); assert.equal(config.profile, 'Profile 1'); assert.equal(config.userDataDirectory, f.chrome);
  assert.match(config.pairingSecret, /^[0-9a-f]{64}$/); assert.equal(config.instanceID, null);
  assert.equal(config.enrollmentExpiresAt, 1_800_000_600_000);
  assert.equal(mode(f.config), 0o600); assert.equal(mode(dirname(f.config)), 0o700); assert.equal(mode(f.wrapper), 0o700);
  assert.equal(host.path, f.wrapper); assert.equal(host.type, 'stdio'); assert.equal(host.name, 'com.remotemac.youtube_music');
  assert.deepEqual(host.allowed_origins, [`chrome-extension://${config.extensionID}/`]);
  assert.equal(JSON.stringify(result).includes(config.pairingSecret), false);
  const log = join(f.temporary, 'argv.json');
  const child = spawnSync(f.wrapper, [`chrome-extension://${config.extensionID}/`], { env: { ...process.env, FIXTURE_ARGV: log }, encoding: 'utf8' });
  assert.equal(child.status, 0, child.stderr);
  assert.deepEqual(readJSON(log), ['--music-native-host', `chrome-extension://${config.extensionID}/`]);
});

test('install refuses missing receiver or changed reviewed profile before external writes', t => {
  const f = fixture(t); prepareExtension(f.context); chmodSync(f.receiver, 0o600);
  assert.throws(() => installExtension(f.context), /executable|receiver/i);
  assert.ok(!existsSync(f.config) && !existsSync(f.manifest)); chmodSync(f.receiver, 0o755);
  f.registration.app_shims[appID].last_active_profiles = ['Default']; f.saveRegistration();
  assert.throws(() => installExtension(f.context), /prepare|review|profile/i);
  assert.ok(!existsSync(f.config) && !existsSync(f.manifest));
});

test('paired same-profile update preserves credentials/instance and makes a private backup', t => {
  const f = fixture(t); prepareExtension(f.context); installExtension(f.context);
  const paired = { ...readJSON(f.config), instanceID }; writeJSON(f.config, paired); f.advance(24 * 60 * 60 * 1000);
  const update = installExtension(f.context);
  assert.deepEqual(readJSON(f.config), paired); assert.equal(update.pairing, 'paired');
  assert.ok(update.backupDirectory); assert.equal(mode(update.backupDirectory), 0o700);
  assert.deepEqual(readJSON(join(update.backupDirectory, 'music-bridge.json')), paired);
  assert.equal(mode(join(update.backupDirectory, 'music-bridge.json')), 0o600);
});

test('expired unpaired enrollment renews only during explicit install and rotates its secret', t => {
  const f = fixture(t); prepareExtension(f.context); installExtension(f.context); const old = readJSON(f.config);
  f.advance(601_000); prepareExtension(f.context); assert.deepEqual(readJSON(f.config), old);
  installExtension(f.context); const renewed = readJSON(f.config);
  assert.notEqual(renewed.pairingSecret, old.pairingSecret); assert.ok(renewed.enrollmentExpiresAt > old.enrollmentExpiresAt);
});

test('unowned or modified installation files are never overwritten or deleted', t => {
  const f = fixture(t); prepareExtension(f.context); mkdirSync(dirname(f.manifest), { recursive: true }); writeFileSync(f.manifest, 'someone else');
  assert.throws(() => installExtension(f.context), /owned|existing/i); assert.equal(readFileSync(f.manifest, 'utf8'), 'someone else');
  assert.ok(!existsSync(f.config)); rmSync(f.manifest); installExtension(f.context);
  writeFileSync(f.wrapper, '#!/bin/sh\necho modified\n');
  assert.throws(() => uninstallExtension(f.context), /modified|owned/i); assert.ok(existsSync(f.config) && existsSync(f.manifest));
});

test('uninstall backs up only owned files and explicit restore preserves paired configuration', t => {
  const f = fixture(t); prepareExtension(f.context); installExtension(f.context);
  const paired = { ...readJSON(f.config), instanceID }; writeJSON(f.config, paired);
  const unrelated = join(dirname(f.config), 'unrelated.json'); writeFileSync(unrelated, 'keep');
  const removed = uninstallExtension(f.context);
  assert.ok(!existsSync(f.config) && !existsSync(f.wrapper) && !existsSync(f.manifest));
  assert.equal(readFileSync(unrelated, 'utf8'), 'keep'); assert.ok(removed.backupDirectory);
  installExtension(f.context, { restoreBackup: removed.backupDirectory });
  assert.deepEqual(readJSON(f.config), paired); assert.ok(existsSync(f.wrapper) && existsSync(f.manifest));
  assert.throws(() => installExtension(f.context, { restoreBackup: removed.backupDirectory }), /exists|existing|installed/i);
});

test('owned uninstall still works after the app, build and prepared package are removed', t => {
  const f = fixture(t); prepareExtension(f.context); installExtension(f.context);
  rmSync(f.app, { recursive: true }); rmSync(join(f.root, 'dist'), { recursive: true });
  const result = uninstallExtension(f.context);
  assert.equal(result.removed, true); assert.ok(!existsSync(f.config) && !existsSync(f.manifest));
  assert.ok(existsSync(join(result.backupDirectory, 'music-bridge.json')));
});

test('changed staged files and symlinked config fail before unrelated data is touched', t => {
  const f = fixture(t); const plan = prepareExtension(f.context);
  writeFileSync(join(plan.extensionDirectory, 'controller.mjs'), 'changed after review');
  assert.throws(() => installExtension(f.context), /changed|prepare/i);
  assert.ok(!existsSync(f.config)); prepareExtension(f.context); installExtension(f.context);
  const unrelated = join(f.temporary, 'unrelated-secret'); writeFileSync(unrelated, 'keep private');
  rmSync(f.config); symlinkSync(unrelated, f.config);
  assert.throws(() => uninstallExtension(f.context)); assert.equal(readFileSync(unrelated, 'utf8'), 'keep private');
  assert.ok(existsSync(f.manifest));
});

test('config rejects invalid secrets, instance IDs, binding and extra fields', t => {
  const f = fixture(t), expected = { extensionID: extensionIdentity(sourceManifest), ...discoverMusicProfile(f.context) };
  const valid = { version: 1, extensionID: expected.extensionID, profile: expected.profile, userDataDirectory: expected.userDataDirectory, pairingSecret: 'ab'.repeat(32), instanceID: null, enrollmentExpiresAt: 1_800_000_600_000 };
  assert.equal(validateBridgeConfig(valid, expected), true);
  for (const delta of [{ version: 2 }, { extensionID: 'a'.repeat(31) }, { pairingSecret: 'not secret' }, { instanceID: 'bad' }, { profile: 'Default' }, { userDataDirectory: '/different' }, { enrollmentExpiresAt: -1 }, { extra: true }]) {
    assert.throws(() => validateBridgeConfig({ ...valid, ...delta }, expected));
  }
  assert.equal(validateBridgeConfig({ ...valid, instanceID }, expected), true);
});

test('optional unpaired instance and finite fractional epoch milliseconds remain pending', t => {
  const f = fixture(t); prepareExtension(f.context); installExtension(f.context);
  const pending = readJSON(f.config); delete pending.instanceID; pending.enrollmentExpiresAt += 0.25;
  writeJSON(f.config, pending);
  const updated = installExtension(f.context);
  assert.equal(updated.pairing, 'pending'); assert.deepEqual(readJSON(f.config), pending);
});
