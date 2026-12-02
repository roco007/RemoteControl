import { createContext, prepareExtension } from './music-extension-support.mjs';

try {
  const args = process.argv.slice(2);
  if (args.length !== 0 && !(args.length === 2 && args[0] === '--stage-name' && args[1])) {
    throw Error('Usage: node scripts/prepare-music-extension.mjs [--stage-name youtube-video-extension-review]');
  }
  const plan = prepareExtension(createContext({ stageName: args[1] }));
  console.log(JSON.stringify({ prepared: plan.extensionDirectory, extensionID: plan.extensionID,
    profile: plan.selectedApplication.profile, installationPerformed: false,
    review: `${plan.extensionDirectory}/installation-plan.json` }, null, 2));
} catch (error) { console.error(error.message); process.exitCode = 1; }
