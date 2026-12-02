import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readMusicPage, navigateMusicPage } from '../page-playback.mjs';
const url = 'https://music.youtube.com/watch?v=TQqBjSAK52s';
function fixture() {
  const f = { now: 1000, events: [], url, top: true, readyState: 'complete', apps: 1,
    video: { paused: false, ended: false, readyState: 4 }, videoID: 'TQqBjSAK52s', state: 1, position: 8 };
  const player = { getVideoData: () => ({ video_id: f.videoID }), getPlayerState: () => f.state,
    getCurrentTime: () => f.position, getPlaylistId: () => 'PL_one', querySelectorAll: () => [f.video] };
  f.player = player;
  f.bar = {}; f.bar.polymerController = { hostElement: f.bar, get volume() { return f.uiVolume; }, get isMuted() { return f.uiMuted; } };
  const context = { Date: { now: () => f.now }, URL, Number, Set, Object,
    ytcfg: { data_: { EXPERIMENT_FLAGS: { get music_web_enable_exponential_volume_control() { return f.exponential; } } } },
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init.detail; } },
    location: { get href() { return f.url; }, get origin() { return new URL(f.url).origin; } },
    document: { get readyState() { return f.readyState; }, querySelectorAll: selector => selector === 'ytmusic-app' ? Array(f.apps).fill({}) : selector === '#movie_player' ? [player] : selector === 'ytmusic-player-bar' ? [f.bar] : [],
      dispatchEvent: event => { f.events.push(event); return true; } },
  };
  context.window = context; context.top = context;
  f.run = (fn, args) => vm.runInNewContext(`(${fn.toString()})(input)`, { ...context, input: args });
  f.request = () => ({ expectedURL: url, expiresAt: 2000, videoID: '-u-nzTDFiSQ' });
  return f;
}
test('page event uses one exact watchEndpoint and has no document-navigation fallback', () => {
  const f = fixture(); assert.equal(f.run(navigateMusicPage, f.request()).ok, true);
  assert.equal(f.events.length, 1); assert.equal(f.events[0].type, 'yt-navigate');
  assert.deepEqual(JSON.parse(JSON.stringify(f.events[0].detail)), { endpoint: { watchEndpoint: { videoId: '-u-nzTDFiSQ' } } });
});
test('playlist-only playback uses one explicit watchPlaylistEndpoint while a video keeps watchEndpoint', () => {
  for (const videoID of [undefined, '-u-nzTDFiSQ']) {
    const f = fixture();
    const request = { expectedURL: url, expiresAt: 2000, playlistID: 'RDCLAK5uy_playlist', index: 3, startTimeSeconds: 12 };
    if (videoID !== undefined) request.videoID = videoID;
    assert.equal(f.run(navigateMusicPage, request).ok, true);
    assert.equal(f.events.length, 1); assert.equal(f.events[0].type, 'yt-navigate');
    const data = { playlistId: request.playlistID, startTimeSeconds: 12, index: 3 };
    if (videoID !== undefined) data.videoId = videoID;
    assert.deepEqual(JSON.parse(JSON.stringify(f.events[0].detail)), {
      endpoint: { [videoID === undefined ? 'watchPlaylistEndpoint' : 'watchEndpoint']: data },
    });
  }
});
test('page dispatch rejects changed URL, expired command, foreign page and unready app', () => {
  for (const mode of ['url', 'time', 'origin', 'app', 'loading']) {
    const f = fixture(); if (mode === 'url') f.url = 'https://music.youtube.com/';
    if (mode === 'time') f.now = 2000; if (mode === 'origin') f.url = 'https://example.com/';
    if (mode === 'app') f.apps = 0; if (mode === 'loading') f.readyState = 'loading';
    assert.equal(f.run(navigateMusicPage, f.request()).ok, false); assert.equal(f.events.length, 0);
  }
});
test('page rejects malformed endpoint identifiers, numbers, and extra fields', () => {
  for (const change of [{ videoID: 'short' }, { arbitrary: 'code' }, { index: -1 }, { startTimeSeconds: Infinity }, { playlistID: 'bad?list' }]) {
    const f = fixture(); assert.equal(f.run(navigateMusicPage, { ...f.request(), ...change }).ok, false); assert.equal(f.events.length, 0);
  }
});
test('read-only page proof returns only bounded media data and advancing position', () => {
  const f = fixture(); let result = f.run(readMusicPage, { expiresAt: 2000 });
  assert.equal(result.ok, true); assert.equal(result.videoID, f.videoID); assert.equal(result.playerState, 1);
  assert.equal(result.positionSeconds, 8); assert.equal(result.mediaPlaying, true);
  f.position = 9; result = f.run(readMusicPage, { expiresAt: 2000 }); assert.equal(result.positionSeconds, 9);
  assert.equal(f.events.length, 0);
});
test('playlist identity is read from the actual player and is never inferred from the page URL', () => {
  const f = fixture(); f.url = 'https://music.youtube.com/watch?list=PL_requested';
  f.player.getPlaylistId = () => 'PL_actual';
  assert.equal(f.run(readMusicPage, { expiresAt: 2000 }).playlistID, 'PL_actual');
  for (const value of [null, '', 'bad?list', 'a'.repeat(257), 42]) {
    f.player.getPlaylistId = () => value;
    assert.equal(f.run(readMusicPage, { expiresAt: 2000 }).playlistID, undefined);
  }
  delete f.player.getPlaylistId;
  assert.equal(f.run(readMusicPage, { expiresAt: 2000 }).playlistID, undefined);
  assert.equal(f.events.length, 0);
});
test('paused, ended, buffering, or nonready media is never playing proof', () => {
  for (const mode of ['paused', 'ended', 'buffering', 'unready']) {
    const f = fixture(); if (mode === 'paused') f.video.paused = true; if (mode === 'ended') f.video.ended = true;
    if (mode === 'buffering') f.state = 3; if (mode === 'unready') f.video.readyState = 1;
    assert.equal(f.run(readMusicPage, { expiresAt: 2000 }).mediaPlaying, false); assert.equal(f.events.length, 0);
  }
});
test('read-only state confirms the Music UI scale against bounded raw volume and coherent mute state', () => {
  const f = fixture(); f.state = 2; f.video.paused = true;
  f.player.getVolume = () => 37.25; f.player.isMuted = () => false; f.uiVolume = 65; f.uiMuted = false;
  let result = f.run(readMusicPage, { expiresAt: 2000 });
  assert.equal(result.mediaPaused, true); assert.equal(result.mediaPlaying, false);
  assert.equal(result.volume, 65); assert.equal(result.muted, false);
  f.player.isMuted = () => true; f.uiMuted = true;
  result = f.run(readMusicPage, { expiresAt: 2000 });assert.equal(result.volume, 0);assert.equal(result.muted, true);
  f.uiMuted = false;result = f.run(readMusicPage, { expiresAt: 2000 });
  assert.equal(result.volume, 65);assert.equal(result.muted, undefined);
  f.player.getVolume = () => 200; f.player.isMuted = () => 'true'; f.state = 3;
  result = f.run(readMusicPage, { expiresAt: 2000 });
  assert.equal(result.mediaPaused, false); assert.equal(result.volume, undefined); assert.equal(result.muted, undefined);
  assert.equal(f.events.length, 0);
});
test('a throwing event dispatch reports attempted rather than known-not-sent', () => {
  const f = fixture();
  const source = navigateMusicPage.toString();
  const context = { input: f.request(), Date: { now: () => 1000 }, URL, Number, Object,
    location: { origin: 'https://music.youtube.com', href: url },
    document: { readyState: 'complete', querySelectorAll: () => [{}], dispatchEvent: () => { throw Error('After dispatch'); } },
    CustomEvent: class {},
  };
  context.window = context; context.top = context;
  const result = vm.runInNewContext(`(${source})(input)`, context);
  assert.equal(result.ok, false); assert.equal(result.attempted, true);
});
test('volume proof rejects stale raw volume while retaining displayed percent for an absolute repair',()=>{
  const f=fixture();f.uiVolume=30;f.uiMuted=false;f.player.isMuted=()=>false;f.player.getVolume=()=>100;
  let result=f.run(readMusicPage,{expiresAt:2000});assert.equal(result.volume,30);assert.equal(result.volumeCoherent,false);
  f.player.getVolume=()=>30;result=f.run(readMusicPage,{expiresAt:2000});assert.equal(result.volumeCoherent,true);
  f.exponential=true;result=f.run(readMusicPage,{expiresAt:2000});assert.equal(result.volumeCoherent,false);
  f.player.getVolume=()=>Math.min(100,Math.max(0,2**(0.03917*30+2.82823)-7.13431));
  result=f.run(readMusicPage,{expiresAt:2000});assert.equal(result.volumeCoherent,true);
  f.player.getVolume=()=>8;result=f.run(readMusicPage,{expiresAt:2000});assert.equal(result.volumeCoherent,true);
  f.player.getVolume=()=>9;result=f.run(readMusicPage,{expiresAt:2000});assert.equal(result.volumeCoherent,false);
  f.player.getVolume=()=>100;result=f.run(readMusicPage,{expiresAt:2000});assert.equal(result.volumeCoherent,false);
  f.exponential='false';result=f.run(readMusicPage,{expiresAt:2000});assert.equal(result.volumeCoherent,false);
  f.uiMuted=true;f.player.isMuted=()=>true;result=f.run(readMusicPage,{expiresAt:2000});assert.equal(result.volume,0);assert.equal(result.volumeCoherent,true);
});
