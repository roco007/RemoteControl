interface PhoneApps {
  listInstalledApps(): Promise<{ id: string; name: string }[]>;
  openMobileApp(appId: string): Promise<void>;
}
/** Preserve old display names and URI launches while keeping phone and Mac catalogs separate. */
export async function openPhoneApplication(value: string, bridge: PhoneApps | null, openUrl: (url: string) => Promise<unknown>, platform: string): Promise<void> {
  const input = value.trim();
  if (/^remotemac:/i.test(input)) throw Error('An NFC action cannot relaunch its own Remote Mac URL. Choose the destination app.');
  if (/^[a-z][a-z0-9+.-]*:/i.test(input)) { await openUrl(input); return; }
  if (bridge) {
    if (/^[a-zA-Z][\w]*(?:\.[\w]+)+$/.test(input)) { await bridge.openMobileApp(input); return; }
    const apps = await bridge.listInstalledApps();
    const matches = apps.filter(app => app.id === input || app.name.toLocaleLowerCase() === input.toLocaleLowerCase());
    if (matches.length > 1) throw Error('Several phone apps have this name. Select the exact app from the phone app picker.');
    if (matches.length === 1) { await bridge.openMobileApp(matches[0]!.id); return; }
  }
  if (input.toLowerCase() === 'youtube') {
    try { await openUrl(platform === 'android' ? 'vnd.youtube://' : 'youtube://'); }
    catch { await openUrl('https://www.youtube.com/'); }
    return;
  }
  throw Error(bridge ? 'App not found on this phone. Select it from the phone app picker.' : 'Opening phone apps by name requires Android. Enter an application URL scheme on iOS.');
}
