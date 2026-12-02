import { createContext, uninstallExtension } from './music-extension-support.mjs';

try {
  if (process.argv.length !== 2) throw Error('Usage: node scripts/uninstall-music-extension.mjs');
  console.log(JSON.stringify(uninstallExtension(createContext()), null, 2));
} catch (error) { console.error(error.message); process.exitCode = 1; }
