import type { MusicPlayerControl, VoiceCommandRequest } from '../../shared/protocol';

export interface CommandChoice { label: string; command: VoiceCommandRequest }
export type Interpretation =
  | ({ kind: 'command' } & CommandChoice)
  | { kind: 'clarification'; message: string; choices: CommandChoice[] }
  | { kind: 'response'; message: string };
export type CommandRule = (text: string, installedApps: readonly string[]) => Interpretation | undefined;

const unknown = (): Interpretation => ({ kind: 'response', message: "I didn't understand that command. Try an app, song, video, direction, next song, next video, play, pause, volume, or lock." });
const recognized = (command: VoiceCommandRequest, label: string): Interpretation => ({ kind: 'command', command, label });
const musicControl = (control: Exclude<MusicPlayerControl, 'set_volume'>, label: string) => recognized({ intent: 'MUSIC_PLAYER_CONTROL', control }, label);
const normalizedName = (name: string) => name.normalize('NFKC').toLocaleLowerCase().replace(/\.app$/, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
function knownApplication(name: string, apps: readonly string[]) {
  const requested = normalizedName(name);
  if (!requested) return false;
  const exact = apps.filter(app => normalizedName(app) === requested);
  if (exact.length) return exact.length === 1;
  return apps.filter(app => ` ${normalizedName(app)} `.includes(` ${requested} `)).length === 1;
}
const cleanTarget = (text: string) => text.trim().replace(/^["“](.+)["”]$/, '$1').trim();
const ordinalWords = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth',
  'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth', 'twentieth'];
const ordinalToken = `(?:[0-9]+(?:st|nd|rd|th)?|${ordinalWords.join('|')})`;
const visibleSuffix = '(?: (?:currently )?(?:present |visible |shown )?on (?:the )?screen)?';
const ordinalBeforeItem = new RegExp(`^(?:play|open) (?:the )?(${ordinalToken}) (?:video|song|track|result)${visibleSuffix}$`, 'i');
const ordinalAfterItem = new RegExp(`^(?:play|open) (?:the )?(?:video|song|track|result) (?:number )?(${ordinalToken})${visibleSuffix}$`, 'i');
const ordinalRequestPrefix = new RegExp(`^(?:play|open) (?:the )?(?:${ordinalToken} (?:video|song|track|result)|(?:video|song|track|result) (?:number )?${ordinalToken})(?: |$)`, 'i');

/** Ordered local rules. New rules must still produce the shared protocol's allowlisted command. */
export const voiceCommandRegistry: readonly CommandRule[] = [
  text => /^unlock(?: (?:my |the )?mac)?$/i.test(text)
    ? recognized({ intent: 'UNLOCK' }, 'Unlock Mac') : undefined,
  text => /^lock(?: (?:my |the )?mac)?$/i.test(text) ? recognized({ intent: 'LOCK' }, 'Lock Mac') : undefined,
  text => {
    const match = /^scroll (up|down)(?: (?:the )?(?:page|results|screen))?$/i.exec(text);
    return match ? recognized({ intent: 'MEDIA_SCROLL', direction: match[1]!.toLowerCase() as 'up' | 'down' }, `Scroll media ${match[1]!.toLowerCase()}`) : undefined;
  },
  text => {
    if (/\bsearch\b/i.test(text)) return;
    const match = ordinalBeforeItem.exec(text) ?? ordinalAfterItem.exec(text);
    // Do not turn a partially understood visible-result request into a fresh search.
    if (!match) return ordinalRequestPrefix.test(text) ? unknown() : undefined;
    const token = match[1]!.toLowerCase();
    const ordinal = /^[0-9]/.test(token) ? Number(token.replace(/(?:st|nd|rd|th)$/, '')) : ordinalWords.indexOf(token) + 1;
    return Number.isInteger(ordinal) && ordinal >= 1 && ordinal <= 20
      ? recognized({ intent: 'PLAY_VISIBLE_MEDIA_RESULT', ordinal }, `Play visible result ${ordinal}`) : unknown();
  },
  text => {
    const match = /^(?:slide|move|go) (left|right|up|down)$/i.exec(text);
    return match ? recognized({ intent: 'KEYBOARD_SHORTCUT', direction: match[1]!.toLowerCase() as 'left' | 'right' | 'up' | 'down' }, `Control + ${match[1]!.toLowerCase()}`) : undefined;
  },
  text => {
    const transport = /^(play|resume|pause)(?: (?:the )?(?:music|song|track|youtube music))?$/i.exec(text);
    if (transport) return transport[1]!.toLowerCase() === 'pause'
      ? musicControl('pause', 'Pause YouTube Music') : musicControl('play', 'Resume YouTube Music');
    const skip = /^(?:play )?(?:the )?(next|previous) (?:song|track)(?: on youtube music)?$/i.exec(text);
    if (skip) return skip[1]!.toLowerCase() === 'next'
      ? musicControl('next', 'Next song in YouTube Music') : musicControl('previous', 'Previous song in YouTube Music');
    const mute = /^(mute|unmute)(?: (?:the )?(?:music|song|youtube music))?$/i.exec(text);
    if (mute) return mute[1]!.toLowerCase() === 'mute'
      ? musicControl('mute', 'Mute YouTube Music') : musicControl('unmute', 'Unmute YouTube Music');
    const volume = /^(?:set )?(?:the )?(?:(?:youtube )?music )?volume(?: to)? ([0-9]+)(?: ?(?:percent|%))?$/i.exec(text);
    if (volume) {
      const value = Number(volume[1]);
      return Number.isInteger(value) && value >= 0 && value <= 100
        ? recognized({ intent: 'MUSIC_PLAYER_CONTROL', control: 'set_volume', value }, `Set YouTube Music volume to ${value}%`) : unknown();
    }
    const relative = /^(?:(?:turn )?(?:the )?(?:(?:youtube )?music )?volume (up|down)|(increase|decrease) (?:the )?(?:(?:youtube )?music )?volume)$/i.exec(text);
    if (relative) return ['up', 'increase'].includes((relative[1] ?? relative[2])!.toLowerCase())
      ? musicControl('volume_up', 'Increase YouTube Music volume') : musicControl('volume_down', 'Decrease YouTube Music volume');
    return undefined;
  },
  text => /^(?:play|pause) (?:the )?video$/i.test(text)
    ? recognized({ intent: 'MEDIA_PLAY_PAUSE' }, 'Play / pause (Space)') : undefined,
  text => {
    if (/\bsearch\b/i.test(text)) return;
    const match = /^(?:play )?(?:the )?(next|previous) video(?: on youtube)?$/i.exec(text);
    if (match) return match[1]!.toLowerCase() === 'next'
      ? recognized({ intent: 'YOUTUBE_PLAYER_CONTROL', control: 'next' }, 'Next video on YouTube')
      : recognized({ intent: 'YOUTUBE_PLAYER_CONTROL', control: 'previous' }, 'Previous video on YouTube');
    // An incomplete player command must not become a new media search.
    return /^(?:play )?(?:the )?(?:next|previous) video\b/i.test(text) ? unknown() : undefined;
  },
  (text, apps) => {
    const match = /^(open|launch|start|play|search) (.+)$/i.exec(text);
    if (!match) return;
    const verb = match[1]!.toLowerCase();
    let target = cleanTarget(match[2]!);
    const explicitApp = /^(?:the )?(?:app|application)\s+/i.test(target);
    if (explicitApp && verb !== 'search') {
      target = target.replace(/^(?:the )?(?:app|application)\s+/i, '').trim();
      return target && target.length <= 160 ? recognized({ intent: 'OPEN_APP', appName: target }, `Open app: ${target}`) : unknown();
    }
    const searchOnly = /\bsearch\b/i.test(text);
    const trailingSearchDirective = /\s+search(?: only)?$/i.test(target) && !/\b(?:the|a|an) search$/i.test(target);
    const searchDirective = verb === 'search' || /^search\s+(?:for\b|(?:the )?(?:song|music|video|youtube)\b)/i.test(target) || trailingSearchDirective;
    if (searchOnly) {
      target = target.replace(/^search\s+for\s+/i, '').replace(/^search\s+(?=(?:the )?(?:song|music|video|youtube)\b)/i, '').replace(/^for\s+/i, '').trim();
      // A trailing directive can be removed; an article followed by "search"
      // is a noun phrase and remains part of the title being searched.
      if (trailingSearchDirective) target = target.replace(/\s+search(?: only)?$/i, '').trim();
    }
    const musicPrefix = /^youtube music\s+(?:for\s+)?/i.test(target);
    const videoPrefix = !/^youtube music(?:\s|$)/i.test(target) && /^youtube\s+(?:for\s+)?/i.test(target);
    if (musicPrefix) target = target.replace(/^youtube music\s+(?:for\s+)?/i, '');
    else if (videoPrefix) target = target.replace(/^youtube\s+(?:for\s+)?/i, '');
    const music = musicPrefix || /\s+on youtube music$/i.test(target) || /^(?:the )?(?:song|music)\s+/i.test(target);
    const video = videoPrefix || /\s+on youtube$/i.test(target) || /^(?:the )?(?:youtube )?video\s+/i.test(target) || /\s+video$/i.test(target) || /\btrailer$/i.test(target);
    if (music && video) return unknown();
    if (music || video || verb === 'play' || searchDirective) {
      const useMusic = music || (!video && verb === 'play');
      const intent = searchOnly ? useMusic ? 'OPEN_YOUTUBE_MUSIC' : 'OPEN_YOUTUBE_VIDEO' : useMusic ? 'PLAY_YOUTUBE_MUSIC' : 'PLAY_YOUTUBE_VIDEO';
      const mediaPrefix = /^(?:the )?(?:(?:youtube )?video|song|music)\s+/i.test(target);
      target = target.replace(/\s+on youtube(?: music)?$/i, '').replace(/^(?:the )?(?:(?:youtube )?video|song|music)\s+/i, '').replace(/\s+video$/i, '').trim();
      if (verb === 'open' && video && !mediaPrefix && !searchOnly) target = target.replace(/^the\s+/i, '');
      if (!target || target.length > 240) return unknown();
      return recognized({ intent, query: target }, `${searchOnly ? 'Search' : 'Play first result on'} ${useMusic ? 'YouTube Music' : 'YouTube'}: ${target}`);
    }
    target = target.replace(/^(?:the )?(?:app|application)\s+/i, '').trim();
    if (!target || target.length > 160) return unknown();
    const app: CommandChoice = { command: { intent: 'OPEN_APP', appName: target }, label: `Open app: ${target}` };
    if (verb === 'launch' || verb === 'start' || knownApplication(target, apps)) return { kind: 'command', ...app };
    return { kind: 'clarification', message: `Open “${target}” as an app, video, or song?`, choices: [app,
      { command: { intent: 'PLAY_YOUTUBE_VIDEO', query: target }, label: 'Play first YouTube video' },
      { command: { intent: 'PLAY_YOUTUBE_MUSIC', query: target }, label: 'Play first YouTube Music result' },
    ] };
  },
];

export function interpretCommand(transcript: string, installedApps: readonly string[] = []): Interpretation {
  if (typeof transcript !== 'string' || transcript.length > 320 || /[\x00-\x1f;`$\\/<>|{}]/.test(transcript)) return unknown();
  // Conservative guard before stripping polite prefixes; negations must never become commands.
  if (/\b(?:don['’]?t|do not|never|not|cancel|then|also)\b|\band\s+(?:open|launch|start|play|pause|resume|next|previous|mute|unmute|increase|decrease|set|search|scroll|lock|unlock|run|delete)\b/i.test(transcript)) return unknown();
  let text = transcript.trim().replace(/[?.!]+$/, '').trim();
  for (let i = 0; i < 3; i++) text = text.replace(/^(?:please\s+|(?:can|could|would|will) you\s+)/i, '').trim();
  text = text.replace(/\s+please$/i, '').trim();
  if (!text) return unknown();
  for (const rule of voiceCommandRegistry) { const result = rule(text, installedApps); if (result) return result; }
  return unknown();
}
