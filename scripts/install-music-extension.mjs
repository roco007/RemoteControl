import { createContext, installExtension } from './music-extension-support.mjs';

try {
  const args = process.argv.slice(2);
  if (args.length !== 0 && !(args.length === 2 && args[0] === '--restore' && args[1])) throw Error('Usage: node scripts/install-music-extension.mjs [--restore /absolute/owned/backup]');
  console.log(JSON.stringify(installExtension(createContext(), { restoreBackup: args[1] }), null, 2));
} catch (error) { console.error(error.message); process.exitCode = 1; }
