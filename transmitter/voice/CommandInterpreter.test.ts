import { describe, expect, it } from 'vitest';
import { interpretCommand } from './CommandInterpreter';

const apps = ['Google Chrome', 'Spotify', 'Visual Studio Code', 'Discord', 'Obsidian'];
const command = (text: string) => {
  const result = interpretCommand(text, apps);
  expect(result.kind).toBe('command');
  return result.kind === 'command' ? result.command : undefined;
};
describe('voice interpretation', () => {
  it.each(['Open Chrome', 'Launch Chrome', 'Start Chrome', 'Please open Chrome', 'Can you open Chrome?'])('recognizes app variation %s', text => {
    expect(command(text)).toEqual({ intent: 'OPEN_APP', appName: 'Chrome' });
  });
  it('uses installed names, without an example-app allowlist', () => {
    expect(command('Open Obsidian')).toEqual({ intent: 'OPEN_APP', appName: 'Obsidian' });
    expect(command('Launch My Newly Installed App')).toEqual({ intent: 'OPEN_APP', appName: 'My Newly Installed App' });
  });
  it.each(['Open Interstellar trailer', 'Open the Interstellar trailer video', 'Play Interstellar trailer on YouTube', 'Open video Interstellar trailer', 'Open the YouTube video Interstellar trailer'])('recognizes video %s', text => {
    expect(command(text)).toEqual({ intent: 'PLAY_YOUTUBE_VIDEO', query: 'Interstellar trailer' });
  });
  it.each([
    ['Play bb ki vines latest video', 'bb ki vines latest'],
    ['PLAY BB KI VINES LATEST VIDEO', 'BB KI VINES LATEST'],
    ['Play bb ki vines playlist on YouTube', 'bb ki vines playlist'],
    ['Play YouTube bb ki vines playlists', 'bb ki vines playlists'],
    ['Play bb ki vines play list on YouTube', 'bb ki vines play list'],
  ])('preserves the latest or playlist query for YouTube playback: %s', (text, query) => {
    expect(command(text)).toEqual({ intent: 'PLAY_YOUTUBE_VIDEO', query });
  });
  it('keeps an unqualified playlist request on the default Music service', () => {
    expect(command('Play bb ki vines playlist')).toEqual({ intent: 'PLAY_YOUTUBE_MUSIC', query: 'bb ki vines playlist' });
  });
  it.each(['Play Blinding Lights', 'Play Blinding Lights on YouTube Music', 'Open the song Blinding Lights', 'Play the song Blinding Lights'])('recognizes music %s', text => {
    expect(command(text)).toEqual({ intent: 'PLAY_YOUTUBE_MUSIC', query: 'Blinding Lights' });
  });
  it.each([
    ['Play arijit singh playlist', 'arijit singh playlist'],
    ['Play Arijit Singh playlists', 'Arijit Singh playlists'],
    ['PLAY ARIJIT SINGH PLAYLIST', 'ARIJIT SINGH PLAYLIST'],
    ['Play Arijit Singh play list', 'Arijit Singh play list'],
    ['Play Arijit Singh playlist on YouTube Music', 'Arijit Singh playlist'],
  ])('preserves the playlist query for the Music resolver: %s', (text, query) => {
    expect(command(text)).toEqual({ intent: 'PLAY_YOUTUBE_MUSIC', query });
  });
  it.each(['Search for Interstellar trailer', 'Search YouTube for Interstellar trailer', 'Please search video Interstellar trailer', 'Open Interstellar trailer search'])('keeps explicit search video-only: %s', text => {
    expect(command(text)).toEqual({ intent: 'OPEN_YOUTUBE_VIDEO', query: 'Interstellar trailer' });
  });
  it.each([
    ['Search bb ki vines latest video', 'bb ki vines latest'],
    ['Play bb ki vines latest video search only', 'bb ki vines latest'],
    ['Search bb ki vines playlist on YouTube', 'bb ki vines playlist'],
    ['Search YouTube for bb ki vines playlists', 'bb ki vines playlists'],
    ['Play bb ki vines play list on YouTube search only', 'bb ki vines play list'],
  ])('keeps explicit YouTube latest or playlist searches separate from playback: %s', (text, query) => {
    expect(command(text)).toEqual({ intent: 'OPEN_YOUTUBE_VIDEO', query });
  });
  it.each(['Search for Blinding Lights on YouTube Music', 'Search YouTube Music for Blinding Lights', 'Play the song Blinding Lights search', 'Open search song Blinding Lights'])('keeps explicit music search separate from playback: %s', text => {
    expect(command(text)).toEqual({ intent: 'OPEN_YOUTUBE_MUSIC', query: 'Blinding Lights' });
  });
  it.each([
    ['Search for Arijit Singh playlist on YouTube Music', 'Arijit Singh playlist'],
    ['SEARCH ARIJIT SINGH PLAYLISTS ON YOUTUBE MUSIC', 'ARIJIT SINGH PLAYLISTS'],
    ['Search YouTube Music for Arijit Singh play list', 'Arijit Singh play list'],
    ['Play Arijit Singh playlist search only', 'Arijit Singh playlist'],
  ])('keeps an explicit Music playlist search from becoming playback: %s', (text, query) => {
    expect(command(text)).toEqual({ intent: 'OPEN_YOUTUBE_MUSIC', query });
  });
  it('honors search appearing inside a media request without deleting it from the title', () => {
    expect(command('Play the song The Search')).toEqual({ intent: 'OPEN_YOUTUBE_MUSIC', query: 'The Search' });
    expect(command('Play Search Party')).toEqual({ intent: 'OPEN_YOUTUBE_MUSIC', query: 'Search Party' });
    expect(command('Open app Search')).toEqual({ intent: 'OPEN_APP', appName: 'Search' });
  });
  it('keeps an installed YouTube Music app name distinct from a media query', () => {
    expect(interpretCommand('Open YouTube Music').kind).toBe('clarification');
    expect(interpretCommand('Open YouTube Music', ['YouTube Music'])).toMatchObject({ kind: 'command', command: { intent: 'OPEN_APP', appName: 'YouTube Music' } });
  });
  it('preserves bare app ambiguity when an app name contains the word search', () => {
    expect(interpretCommand('Open Search Party').kind).toBe('clarification');
    expect(interpretCommand('Open Search Party', ['Search Party'])).toMatchObject({ kind: 'command', command: { intent: 'OPEN_APP', appName: 'Search Party' } });
  });
  it.each(['Play second video', 'Play the 2nd video present on screen', 'Play 2nd video on the screen', 'Play second video currently present on screen', 'Open result number 2', 'Play the second song'])('selects a visible result instead of searching for the ordinal: %s', text => {
    expect(command(text)).toEqual({ intent: 'PLAY_VISIBLE_MEDIA_RESULT', ordinal: 2 });
  });
  it.each([['first', 1], ['third', 3], ['tenth', 10], ['twentieth', 20], ['20th', 20]])('supports bounded ordinal %s', (ordinal, index) => {
    expect(command(`Play ${ordinal} video`)).toEqual({ intent: 'PLAY_VISIBLE_MEDIA_RESULT', ordinal: index });
  });
  it.each(['up', 'down'])('scrolls media %s without changing keyboard shortcut semantics', direction => {
    expect(command(`Scroll ${direction}`)).toEqual({ intent: 'MEDIA_SCROLL', direction });
    expect(command(`Move ${direction}`)).toEqual({ intent: 'KEYBOARD_SHORTCUT', direction });
  });
  it.each(['Slide left', 'Move left', 'Go left'])('recognizes direction %s', text => {
    expect(command(text)).toEqual({ intent: 'KEYBOARD_SHORTCUT', direction: 'left' });
  });
  it.each(['right', 'up', 'down'])('supports %s', direction => {
    expect(command(`Slide ${direction}`)).toEqual({ intent: 'KEYBOARD_SHORTCUT', direction });
  });
  it.each(['Play video', 'Pause video', 'Play the video', 'Pause the video'])('keeps explicit video shortcut %s separate from Music', text => {
    expect(command(text)).toEqual({ intent: 'MEDIA_PLAY_PAUSE' });
  });
  it.each([
    ['Next video', 'next'], ['Previous video', 'previous'], ['NEXT VIDEO', 'next'],
    ['Play the next video', 'next'], ['Play the previous video', 'previous'],
    ['Next video on YouTube', 'next'], ['Previous video on YouTube', 'previous'],
    ['Play the next video on YouTube', 'next'], ['Play the previous video on YouTube', 'previous'],
    ['Please play the next video on YouTube.', 'next'],
  ])('maps %s only to the YouTube player', (text, control) => {
    expect(command(text)).toEqual({ intent: 'YOUTUBE_PLAYER_CONTROL', control });
  });
  it.each([
    ['Search next video', 'next'], ['Search previous video on YouTube', 'previous'],
    ['Play the next video search only', 'the next'], ['Play previous video on YouTube search only', 'previous'],
  ])('preserves explicit search instead of executing a video control: %s', (text, query) => {
    expect(command(text)).toEqual({ intent: 'OPEN_YOUTUBE_VIDEO', query });
  });
  it.each(['Do not play the next video', "Don't play previous video", 'Never next video',
    'Play next video tomorrow', 'Play previous video on another screen', 'Play next video on YouTube Music',
    'Play next video and dance', 'Next video and previous video', 'Play previous video then next song'])('rejects incomplete or compound video controls without starting a search: %s', text => {
    expect(interpretCommand(text, apps).kind).toBe('response');
  });
  it.each([
    ['Play', 'play'], ['Pause', 'pause'], ['Play music', 'play'], ['Pause the music', 'pause'],
    ['Resume', 'play'], ['Resume the song', 'play'], ['Pause YouTube Music', 'pause'],
    ['next song', 'next'], ['previous song', 'previous'], ['Next track', 'next'], ['Previous track', 'previous'],
    ['Play the next song', 'next'], ['Play the previous track', 'previous'],
    ['Volume up', 'volume_up'], ['Volume down', 'volume_down'], ['Increase music volume', 'volume_up'],
    ['Decrease the volume', 'volume_down'], ['Turn music volume up', 'volume_up'],
    ['Mute music', 'mute'], ['Unmute YouTube Music', 'unmute'],
  ])('maps %s to a direct Music player command', (text, control) => {
    expect(command(text!)).toEqual({ intent: 'MUSIC_PLAYER_CONTROL', control });
  });
  it.each([
    ['Set music volume to 30 percent', 30], ['Set volume to 0%', 0],
    ['Music volume 100 percent', 100], ['Volume 50', 50],
  ])('sets bounded Music player volume: %s', (text, value) => {
    expect(command(text as string)).toEqual({ intent: 'MUSIC_PLAYER_CONTROL', control: 'set_volume', value });
  });
  it.each(['Set volume to -1', 'Set volume to 101 percent', 'Set volume to 5.5', 'Set volume to 50 then next song',
    'Next song and previous song', 'Pause and resume', 'Do not play', 'Never next song', 'Volume up and mute music'])('rejects partial or compound Music controls: %s', text => {
    expect(interpretCommand(text, apps).kind).toBe('response');
  });
  it('does not treat song names as player controls', () => {
    expect(command('Play Next To Me')).toEqual({ intent: 'PLAY_YOUTUBE_MUSIC', query: 'Next To Me' });
    expect(command('Play The Volume')).toEqual({ intent: 'PLAY_YOUTUBE_MUSIC', query: 'The Volume' });
  });
  it.each(['Lock', 'Lock Mac', 'Lock my Mac'])('has a distinct safe lock intent for %s', text => {
    expect(command(text)).toEqual({ intent: 'LOCK' });
  });
  it.each(['Unlock', 'Unlock Mac', 'Unlock my Mac', 'Please unlock my Mac'])('recognizes unlock-only command: %s', text => {
    expect(command(text)).toEqual({ intent: 'UNLOCK' });
  });
  it('requires clarification when open could mean an app, song, or video', () => {
    const result = interpretCommand('Open Blinding Lights', apps);
    expect(result.kind).toBe('clarification');
    if (result.kind === 'clarification') expect(result.choices.map(choice => choice.command.intent)).toEqual(['OPEN_APP', 'PLAY_YOUTUBE_VIDEO', 'PLAY_YOUTUBE_MUSIC']);
  });
  it.each(["Don't open Chrome", 'Do not lock Mac', 'Never pause', 'Open Chrome then lock Mac', 'Open Chrome and run rm -rf /', 'Run rm -rf /', 'Open $(touch /tmp/test)', 'Launch /bin/sh', 'Open chrome; rm -rf /', 'Lock Mac please and unlock', 'Scroll down then play second video', 'Play song X and search Y', 'Play second video and scroll down', 'Search song X and play Y', 'Play 0th video', 'Play 21st video', 'Play second video on another screen', 'Scroll left', 'Do not play second video', '', 'Play ' + 'a'.repeat(500)])('does not execute unsafe or unsupported wording: %s', text => {
    expect(interpretCommand(text, apps).kind).toBe('response');
  });
});
