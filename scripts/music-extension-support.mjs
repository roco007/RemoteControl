import { createHash, createPublicKey, randomBytes, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { accessSync, chmodSync, constants, existsSync, linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const OWNER = 'RemoteMacControl.youtube-music';
const HOST = 'com.remotemac.youtube_music';
const PERMISSIONS = ['nativeMessaging', 'storage', 'scripting'];
const HOST_PERMISSIONS = ['https://music.youtube.com/*', 'https://www.youtube.com/*'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hash = value => createHash('sha256').update(value).digest('hex');
const json = value => JSON.stringify(value, null, 2) + '\n';
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function requireValue(ok, message) { if (!ok) throw Error(message); }
function plain(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function safeProfile(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 120 && !['.', '..', 'guest profile', 'system profile'].includes(value.toLowerCase()) && !/[\x00-\x1f\x7f/\\]/.test(value);
}
function safeAbsolute(value) { return typeof value === 'string' && isAbsolute(value) && !/[\x00-\x1f\x7f]/.test(value) && resolve(value) === value; }
function noLinks(path) {
  let current = resolve(path);
  while (true) {
    try { requireValue(!lstatSync(current).isSymbolicLink(), 'Refusing a symbolic link in an installation path.'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const parent = dirname(current); if (parent === current) break; current = parent;
  }
}
function regular(path, maximum = 16 * 1024 * 1024) {
  noLinks(path);
  const stat = lstatSync(path);
  requireValue(stat.isFile() && stat.size <= maximum && stat.nlink === 1, 'Expected a bounded regular file.');
  requireValue(typeof process.getuid !== 'function' || stat.uid === process.getuid(), 'Installation files must belong to the current user.');
  return stat;
}
function read(path, maximum) { regular(path, maximum); return readFileSync(path); }
function readJSON(path, maximum) {
  try { return JSON.parse(read(path, maximum).toString('utf8')); }
  catch { throw Error(`Could not read valid installation metadata: ${basename(path)}.`); }
}
function directory(path, mode = 0o700) {
  noLinks(path); mkdirSync(path, { recursive: true, mode });
  const stat = lstatSync(path);
  requireValue(stat.isDirectory() && (typeof process.getuid !== 'function' || stat.uid === process.getuid()), 'Installation directory must belong to the current user.');
  chmodSync(path, mode);
}
function atomicWrite(path, contents, mode, replace = false) {
  noLinks(path);
  if (existsSync(path)) { requireValue(replace, 'Refusing to overwrite an existing installation file.'); regular(path); }
  const temporary = join(dirname(path), `.${basename(path)}.${randomUUID()}.tmp`);
  try {
    writeFileSync(temporary, contents, { flag: 'wx', mode });
    if (replace) renameSync(temporary, path);
    else { linkSync(temporary, path); rmSync(temporary); }
  } finally { if (existsSync(temporary)) rmSync(temporary); }
}
function plist(path) {
  regular(path, 1024 * 1024);
  try { return JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', path], { encoding: 'utf8', maxBuffer: 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })); }
  catch { throw Error('The installed YouTube Music app metadata could not be read.'); }
}

export function createContext(options = {}) {
  const repository = realpathSync(options.repository ?? dirname(dirname(fileURLToPath(import.meta.url))));
  const home = realpathSync(options.home ?? homedir());
  const stageName = options.stageName ?? 'youtube-music-extension';
  requireValue(typeof stageName === 'string' && /^[a-z0-9][a-z0-9-]{1,79}$/.test(stageName), 'Invalid extension stage name.');
  return {
    repository, home, stageName, readPlist: options.readPlist ?? plist, now: options.now ?? Date.now,
    applicationRoots: options.applicationRoots ?? [join(home, 'Applications/Chrome Apps.localized'), join(home, 'Applications'), '/Applications/Chrome Apps.localized', '/Applications'],
  };
}
function locations(context) {
  const chrome = join(context.home, 'Library/Application Support/Google/Chrome');
  const support = join(context.home, 'Library/Application Support/RemoteMacControl');
  return {
    source: join(context.repository, 'browser-extension/youtube-music'),
    stage: join(context.repository, 'dist', context.stageName), chrome, support,
    receiver: join(context.repository, 'dist/Remote Mac Control.app/Contents/MacOS/RemoteMacReceiver'),
    manifest: join(chrome, `NativeMessagingHosts/${HOST}.json`),
    config: join(support, 'music-bridge.json'), wrapper: join(support, 'music-native-host'),
    receipt: join(support, 'music-extension-install.json'), backups: join(support, 'music-extension-backups'),
  };
}

export function extensionIdentity(manifest) {
  const allowed = ['manifest_version', 'name', 'version', 'description', 'key', 'permissions', 'host_permissions', 'background', 'action'];
  requireValue(plain(manifest) && Object.keys(manifest).every(key => allowed.includes(key)) && manifest.manifest_version === 3 &&
    equal(manifest.permissions, PERMISSIONS) && equal(manifest.host_permissions, HOST_PERMISSIONS) &&
    equal(manifest.background, { service_worker: 'background.js', type: 'module' }) &&
    manifest.action?.default_popup === 'popup.html', 'Extension permissions or entry points differ from the reviewed scope.');
  requireValue(typeof manifest.key === 'string' && /^[A-Za-z0-9+/]+={0,2}$/.test(manifest.key), 'Invalid extension public key.');
  let der;
  try {
    der = Buffer.from(manifest.key, 'base64');
    const key = createPublicKey({ key: der, format: 'der', type: 'spki' });
    requireValue(key.asymmetricKeyType === 'rsa' && key.asymmetricKeyDetails.modulusLength >= 2048 && key.export({ format: 'der', type: 'spki' }).equals(der), 'Invalid extension public key.');
  } catch { throw Error('Invalid extension public key.'); }
  return hash(der).slice(0, 32).replace(/[0-9a-f]/g, digit => String.fromCharCode(97 + parseInt(digit, 16)));
}

export function discoverMusicProfile(context) {
  return discoverAppProfile(context, 'YouTube Music', 'https://music.youtube.com');
}
function appMetadataPath(context, name) {
  return context.applicationRoots.map(root => join(root, `${name}.app/Contents/Info.plist`)).find(existsSync);
}
export function discoverYouTubeProfile(context) {
  return discoverAppProfile(context, 'YouTube', 'https://www.youtube.com');
}
function discoverAppProfile(context, name, expectedOrigin) {
  const metadataPath = appMetadataPath(context, name);
  requireValue(metadataPath, `The installed ${name} Chrome app was not found.`);
  regular(metadataPath, 1024 * 1024);
  const info = context.readPlist(metadataPath), appID = info?.CrAppModeShortcutID;
  let origin;
  try { const url = new URL(info.CrAppModeShortcutURL); if (!url.username && !url.password) origin = url.origin; } catch {}
  requireValue(info?.CrBundleIdentifier === 'com.google.Chrome' && info.CFBundleExecutable === 'app_mode_loader' &&
    typeof appID === 'string' && /^[a-p]{32}$/.test(appID) && info.CFBundleIdentifier === `com.google.Chrome.app.${appID}` &&
    origin === expectedOrigin, `The installed ${name} app identity does not match Google Chrome and ${name}.`);
  const appData = info.CrAppModeUserDataDir;
  requireValue(safeAbsolute(appData) && basename(appData) === `_crx_${appID}` && basename(dirname(appData)) === 'Web Applications', 'The installed Music profile path is invalid.');
  const userDataDirectory = dirname(dirname(dirname(appData)));
  requireValue(userDataDirectory === locations(context).chrome, 'This installer requires the standard Google Chrome user-data directory.');
  const state = readJSON(join(userDataDirectory, 'Local State'));
  const registration = state?.app_shims?.[appID];
  const installed = registration?.installed_profiles, active = registration?.last_active_profiles ?? [];
  requireValue(Array.isArray(installed) && installed.length > 0 && installed.every(safeProfile) && Array.isArray(active) && active.every(value => typeof value === 'string'), 'The Music app has no valid registered non-Guest profile.');
  const profile = active.find(value => installed.includes(value)) ?? installed[0];
  const profilePath = join(userDataDirectory, profile); noLinks(profilePath);
  requireValue(existsSync(profilePath) && lstatSync(profilePath).isDirectory(), 'The registered Music profile directory is missing.');
  return { appID, bundleURL: dirname(dirname(metadataPath)), profile, userDataDirectory, registeredProfiles: [...new Set(installed)].sort() };
}
function playbackApplications(context) {
  const music = discoverMusicProfile(context);
  const youtube = appMetadataPath(context, 'YouTube') ? discoverYouTubeProfile(context) : null;
  requireValue(!youtube || (youtube.profile === music.profile && youtube.userDataDirectory === music.userDataDirectory),
    'The installed YouTube and Music apps must use the same Chrome profile as the paired extension.');
  return { music, youtube };
}

export function validateBridgeConfig(config, expected) {
  const keys = ['version', 'extensionID', 'profile', 'userDataDirectory', 'pairingSecret', 'instanceID', 'enrollmentExpiresAt'];
  requireValue(plain(config) && keys.filter(key => key !== 'instanceID').every(key => Object.hasOwn(config, key)) && Object.keys(config).every(key => keys.includes(key)) &&
    config.version === 1 && /^[a-p]{32}$/.test(config.extensionID ?? '') && config.extensionID === expected.extensionID &&
    safeProfile(config.profile) && config.profile === expected.profile && safeAbsolute(config.userDataDirectory) && config.userDataDirectory === expected.userDataDirectory &&
    typeof config.pairingSecret === 'string' && /^[0-9a-f]{64}$/.test(config.pairingSecret) &&
    (config.instanceID == null || (typeof config.instanceID === 'string' && UUID.test(config.instanceID))) &&
    Number.isFinite(config.enrollmentExpiresAt) && config.enrollmentExpiresAt > 0 && config.enrollmentExpiresAt <= Number.MAX_SAFE_INTEGER,
    'Existing Music bridge configuration is invalid or belongs to a different extension/profile.');
  return true;
}

function runtimeFiles(source) {
  noLinks(source);
  const files = readdirSync(source).filter(name => name === 'manifest.json' || (/\.(?:m?js|html|css)$/.test(name) && !/\.(?:test|spec)\./.test(name)));
  for (const required of ['manifest.json', 'background.js', 'popup.html', 'popup.js']) requireValue(files.includes(required), `Extension runtime file is missing: ${required}.`);
  for (const file of files) regular(join(source, file), 2 * 1024 * 1024);
  return files.sort();
}
export function prepareExtension(context) {
  const paths = locations(context), manifest = readJSON(join(paths.source, 'manifest.json'));
  const extensionID = extensionIdentity(manifest), applications = playbackApplications(context);
  const selectedApplication = applications.music;
  const files = runtimeFiles(paths.source);
  noLinks(paths.stage);
  if (existsSync(paths.stage)) {
    requireValue(existsSync(join(paths.stage, 'installation-plan.json')), 'Existing output folder is not owned by this preparation script.');
    const old = readJSON(join(paths.stage, 'installation-plan.json'));
    requireValue(old.owner === OWNER && Array.isArray(old.files) && readdirSync(paths.stage).every(name => name === 'installation-plan.json' || old.files.some(file => file.name === name)), 'Existing output folder contains unowned files.');
  }
  const plan = {
    version: 1, owner: OWNER, preparedAt: context.now(), extensionID,
    extensionDirectory: paths.stage, sourceDirectory: paths.source, permissions: PERMISSIONS, hostPermissions: HOST_PERMISSIONS,
    selectedApplication, selectedYouTubeApplication: applications.youtube, nativeHostName: HOST,
    plannedWrites: { nativeHostManifest: paths.manifest, receiverConfiguration: paths.config, executableWrapper: paths.wrapper, installationReceipt: paths.receipt },
    receiverExecutable: paths.receiver,
    files: files.map(name => ({ name, source: join(paths.source, name), sha256: hash(read(join(paths.source, name))) })),
    installationPerformed: false,
    review: ['Load unpacked only in the registered shared Music/YouTube profile.', 'Native messaging connects to the local Remote Mac receiver.', 'Site access is limited to https://music.youtube.com/* and https://www.youtube.com/*.', 'Music and YouTube keep separate app-tab bindings. Packaged functions change playback and verify the requested media without activating existing windows.', 'YouTube player controls allow only next and previous video; Music keeps its existing controls.', 'Player controls require an existing loaded player and never launch or activate an app.', 'A newly launched playback window is minimized after playback is confirmed.', 'Granting additional site access is a separate explicit browser step; version 1.4 adds no permissions.'],
  };
  directory(dirname(paths.stage), 0o755);
  const temporary = join(dirname(paths.stage), `.youtube-music-extension-${randomUUID()}`);
  directory(temporary, 0o755);
  try {
    for (const file of files) writeFileSync(join(temporary, file), read(join(paths.source, file)), { flag: 'wx', mode: 0o644 });
    writeFileSync(join(temporary, 'installation-plan.json'), json(plan), { flag: 'wx', mode: 0o644 });
    if (existsSync(paths.stage)) rmSync(paths.stage, { recursive: true });
    renameSync(temporary, paths.stage);
  } finally { if (existsSync(temporary)) rmSync(temporary, { recursive: true }); }
  return plan;
}

function reviewed(context) {
  const paths = locations(context);
  const plan = readJSON(join(paths.stage, 'installation-plan.json'));
  const manifest = readJSON(join(paths.stage, 'manifest.json'));
  const extensionID = extensionIdentity(manifest), applications = playbackApplications(context), application = applications.music;
  requireValue(plan.owner === OWNER && plan.version === 1 && plan.extensionID === extensionID && plan.extensionDirectory === paths.stage &&
    plan.receiverExecutable === paths.receiver && equal(plan.selectedApplication, application) &&
    equal(plan.selectedYouTubeApplication, applications.youtube), 'Music/YouTube profile or preparation changed; run prepare and review the new plan first.');
  requireValue(Array.isArray(plan.files) && plan.files.length > 0 && equal(plan.files.map(file => file.name).sort(), runtimeFiles(paths.stage)), 'Prepared extension files differ from the reviewed plan.');
  for (const file of plan.files) requireValue(file.name === basename(file.name) && file.sha256 === hash(read(join(paths.stage, file.name))), 'Prepared extension changed; run prepare and review it again.');
  regular(paths.receiver, 200 * 1024 * 1024);
  try { accessSync(paths.receiver, constants.X_OK); } catch { throw Error('The prepared receiver binary is not executable.'); }
  return { paths, plan, expected: { extensionID, ...application } };
}
function wrapper(receiver) {
  const quoted = "'" + receiver.replaceAll("'", "'\\''") + "'";
  return `#!/bin/sh\n# ${OWNER}: native messaging only; no app launch.\nexec ${quoted} --music-native-host "$@"\n`;
}
function hostManifest(paths, expected) {
  return { name: HOST, description: 'Remote Mac YouTube Music bridge', path: paths.wrapper, type: 'stdio', allowed_origins: [`chrome-extension://${expected.extensionID}/`] };
}
function fileMap(paths) {
  return { 'music-bridge.json': paths.config, 'music-native-host': paths.wrapper, 'native-host.json': paths.manifest, 'music-extension-install.json': paths.receipt };
}
function installed(paths, expected) {
  const files = fileMap(paths), present = Object.values(files).filter(existsSync);
  if (present.length === 0) return null;
  requireValue(existsSync(paths.receipt) && present.length === 4, 'Existing installation files are not a complete owned installation.');
  const receipt = readJSON(paths.receipt, 32 * 1024);
  requireValue(receipt.owner === OWNER && receipt.version === 1 && receipt.extensionID === expected.extensionID && receipt.profile === expected.profile &&
    receipt.userDataDirectory === expected.userDataDirectory && safeAbsolute(receipt.receiverExecutable), 'Existing installation belongs to another extension/profile.');
  requireValue(hash(read(paths.wrapper)) === receipt.wrapperHash && hash(read(paths.manifest)) === receipt.manifestHash &&
    read(paths.wrapper).toString('utf8') === wrapper(receipt.receiverExecutable) && equal(readJSON(paths.manifest), hostManifest(paths, expected)), 'Owned installation files were modified; refusing overwrite or deletion.');
  const config = readJSON(paths.config, 32 * 1024); validateBridgeConfig(config, expected);
  requireValue((regular(paths.config).mode & 0o077) === 0, 'Music bridge configuration permissions must be private.');
  return { receipt, config };
}
function backup(context, paths, operation) {
  directory(paths.backups);
  const destination = join(paths.backups, `${context.now()}-${operation}-${randomUUID()}`); directory(destination);
  const hashes = {};
  for (const [name, path] of Object.entries(fileMap(paths))) {
    const contents = read(path); writeFileSync(join(destination, name), contents, { flag: 'wx', mode: 0o600 }); hashes[name] = hash(contents);
  }
  writeFileSync(join(destination, 'backup.json'), json({ owner: OWNER, version: 1, operation, createdAt: context.now(), hashes }), { flag: 'wx', mode: 0o600 });
  return destination;
}
function restoreData(paths, expected, input) {
  requireValue(typeof input === 'string' && safeAbsolute(input) && dirname(input) === paths.backups, 'Restore requires an owned backup inside the Music backup directory.');
  noLinks(input);
  const metadata = readJSON(join(input, 'backup.json'), 32 * 1024), files = fileMap(paths);
  requireValue(metadata.owner === OWNER && metadata.version === 1 && plain(metadata.hashes) && equal(Object.keys(metadata.hashes).sort(), Object.keys(files).sort()), 'Invalid owned installation backup.');
  const contents = {};
  for (const name of Object.keys(files)) {
    contents[name] = read(join(input, name));
    requireValue(hash(contents[name]) === metadata.hashes[name], 'Backup files were modified.');
  }
  const config = JSON.parse(contents['music-bridge.json']), receipt = JSON.parse(contents['music-extension-install.json']);
  validateBridgeConfig(config, expected);
  requireValue(receipt.owner === OWNER && receipt.version === 1 && receipt.extensionID === expected.extensionID && receipt.profile === expected.profile &&
    receipt.userDataDirectory === expected.userDataDirectory && receipt.receiverExecutable === paths.receiver &&
    receipt.wrapperHash === hash(contents['music-native-host']) && receipt.manifestHash === hash(contents['native-host.json']) &&
    contents['music-native-host'].toString('utf8') === wrapper(paths.receiver) && equal(JSON.parse(contents['native-host.json']), hostManifest(paths, expected)), 'Backup does not match this reviewed receiver installation.');
  return { contents, config };
}

export function installExtension(context, { restoreBackup } = {}) {
  requireValue(process.platform === 'darwin', 'Native-host installation is supported only on macOS.');
  const { paths, expected } = reviewed(context);
  noLinks(paths.support); noLinks(dirname(paths.manifest));
  const current = installed(paths, expected);
  if (restoreBackup) requireValue(!current, 'An installation already exists; restore will not overwrite it.');
  const restored = restoreBackup ? restoreData(paths, expected, resolve(restoreBackup)) : null;
  const now = context.now(); requireValue(Number.isSafeInteger(now) && now > 0, 'Invalid installation time.');
  const config = restored?.config ?? (current && (current.config.instanceID != null || current.config.enrollmentExpiresAt > now) ? current.config : {
    version: 1, extensionID: expected.extensionID, profile: expected.profile, userDataDirectory: expected.userDataDirectory,
    pairingSecret: randomBytes(32).toString('hex'), instanceID: null, enrollmentExpiresAt: now + 10 * 60 * 1000,
  });
  validateBridgeConfig(config, expected);
  const wrapperText = wrapper(paths.receiver), manifestText = json(hostManifest(paths, expected));
  const receipt = { version: 1, owner: OWNER, extensionID: expected.extensionID, profile: expected.profile,
    userDataDirectory: expected.userDataDirectory, receiverExecutable: paths.receiver,
    wrapperHash: hash(wrapperText), manifestHash: hash(manifestText) };
  const backupDirectory = current ? backup(context, paths, 'update') : null;
  directory(paths.support); directory(dirname(paths.manifest));
  // The server may pin an instance while an update runs. Preserve a valid
  // existing configuration byte-for-byte unless enrollment has expired.
  atomicWrite(paths.wrapper, restored?.contents['music-native-host'] ?? wrapperText, 0o700, Boolean(current));
  if (!current || config !== current.config) atomicWrite(paths.config, restored?.contents['music-bridge.json'] ?? json(config), 0o600, Boolean(current));
  atomicWrite(paths.manifest, restored?.contents['native-host.json'] ?? manifestText, 0o600, Boolean(current));
  atomicWrite(paths.receipt, restored?.contents['music-extension-install.json'] ?? json(receipt), 0o600, Boolean(current));
  return { extensionID: expected.extensionID, profile: expected.profile, pairing: config.instanceID == null ? 'pending' : 'paired',
    enrollmentExpiresAt: config.instanceID == null ? config.enrollmentExpiresAt : null, backupDirectory, nativeHostManifest: paths.manifest };
}

export function uninstallExtension(context) {
  requireValue(process.platform === 'darwin', 'Native-host removal is supported only on macOS.');
  const paths = locations(context);
  requireValue(existsSync(paths.receipt), 'No owned Music bridge installation was found.');
  const receipt = readJSON(paths.receipt, 32 * 1024);
  requireValue(receipt.userDataDirectory === paths.chrome, 'Installation receipt belongs to a different Chrome directory.');
  const expected = { extensionID: receipt.extensionID, profile: receipt.profile, userDataDirectory: receipt.userDataDirectory };
  const current = installed(paths, expected);
  requireValue(current, 'No owned Music bridge installation was found.');
  const backupDirectory = backup(context, paths, 'uninstall');
  // Remove registration first. Never remove Chrome preferences, extensions,
  // app bundles, the receiver socket, or any unrelated support-directory file.
  for (const path of [paths.manifest, paths.wrapper, paths.config, paths.receipt]) { regular(path); rmSync(path); }
  return { removed: true, extensionID: expected.extensionID, backupDirectory };
}
