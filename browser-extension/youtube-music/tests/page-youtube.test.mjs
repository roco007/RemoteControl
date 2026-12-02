import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readYouTubePage, navigateYouTubePage } from '../page-youtube.mjs';

const url = 'https://www.youtube.com/watch?v=TQqBjSAK52s';
function fixture() {
  const f = { now: 1000, url, readyState: 'complete', apps: 1, events: [], videoID: 'TQqBjSAK52s', playlistID: 'PL_actual',
    state: 1, position: 4, adState: -1, video: { paused: false, ended: false, readyState: 4 } };
  f.app = { isConnected: true, dispatchEvent: event => { f.events.push(event); return true; } };
  f.app.polymerController = { hostElement: f.app, hasPendingNavigation: false };
  f.player = { isConnected: true, getVideoData: () => ({ video_id: f.videoID }), getPlaylistId: () => f.playlistID,
    getPlayerState: () => f.state, getCurrentTime: () => f.position, getAdState: () => f.adState, querySelectorAll: () => [f.video] };
  const context = { Date: { now: () => f.now }, URL, URLSearchParams, Number, Object,
    CustomEvent: class { constructor(type, init) { this.type = type; Object.assign(this, init); } },
    location: { get href() { return f.url; }, get origin() { return new URL(f.url).origin; } },
    document: { get readyState() { return f.readyState; }, querySelectorAll: selector => selector === 'ytd-app' ? Array(f.apps).fill(f.app)
      : selector === '#movie_player' ? [f.player] : [], dispatchEvent: () => { throw Error('Do not dispatch on the Music document target'); } },
  };
  context.window = context; context.top = context;
  f.run = (fn, input) => vm.runInNewContext(`(${fn.toString()})(input)`, { ...context, input });
  f.request = changes => ({ expectedURL: url, expiresAt: 2000, videoID: '-u-nzTDFiSQ', ...changes });
  return f;
}
test('YouTube dispatch uses its app event target and fixed watch metadata with a bounded video endpoint', () => {
  const f = fixture(); assert.equal(f.run(navigateYouTubePage, f.request({ playlistID: 'PL_one', startTimeSeconds: 12, index: 3 })).ok, true);
  assert.equal(f.events.length, 1); const event = f.events[0];
  assert.equal(event.type, 'yt-navigate'); assert.equal(event.bubbles, true); assert.equal(event.composed, true);
  assert.deepEqual(JSON.parse(JSON.stringify(event.detail)), { endpoint: {
    commandMetadata: { webCommandMetadata: { url: '/watch?v=-u-nzTDFiSQ&list=PL_one&t=12s&index=3', webPageType: 'WEB_PAGE_TYPE_WATCH', rootVe: 3832 } },
    watchEndpoint: { videoId: '-u-nzTDFiSQ', playlistId: 'PL_one', startTimeSeconds: 12, index: 3 },
  } });
});
test('YouTube playlist-only navigation rejects before dispatch instead of resolving an empty video', () => {
  const f = fixture(); const request = f.request({ playlistID: 'PL_one' }); delete request.videoID;
  const result = f.run(navigateYouTubePage, request);
  assert.equal(result.ok, false); assert.equal(result.attempted, false); assert.equal(f.events.length, 0);
});
test('YouTube rejects malformed endpoint data, foreign origins, stale app identity and pending navigation without effects', () => {
  for (const mode of ['music', 'foreign', 'changedURL', 'loading', 'expired', 'missingApp', 'duplicateApp', 'detached', 'pending', 'host']) {
    const f = fixture();
    if (mode === 'music') f.url = url.replace('www.', 'music.'); if (mode === 'foreign') f.url = 'https://example.com/';
    if (mode === 'changedURL') f.url = 'https://www.youtube.com/'; if (mode === 'loading') f.readyState = 'loading';
    if (mode === 'expired') f.now = 2000; if (mode === 'missingApp') f.apps = 0; if (mode === 'duplicateApp') f.apps = 2;
    if (mode === 'detached') f.app.isConnected = false; if (mode === 'pending') f.app.polymerController.hasPendingNavigation = true;
    if (mode === 'host') f.app.polymerController.hostElement = {};
    assert.equal(f.run(navigateYouTubePage, f.request()).ok, false, mode); assert.equal(f.events.length, 0);
  }
  for (const change of [{ videoID: 'short' }, { playlistID: 'bad?list' }, { index: -1 }, { startTimeSeconds: Infinity },
    { index: 2147483648 }, { arbitrary: 'source' }, { expiresAt: '2000' }]) {
    const f = fixture(); assert.equal(f.run(navigateYouTubePage, f.request(change)).ok, false); assert.equal(f.events.length, 0);
  }
});
test('a YouTube event exception is uncertain and does not fall back to another navigation', () => {
  const f = fixture(); f.app.dispatchEvent = event => { f.events.push(event); throw Error('After dispatch'); };
  const result = f.run(navigateYouTubePage, f.request()); assert.equal(result.ok, false); assert.equal(result.attempted, true); assert.equal(f.events.length, 1);
});
test('YouTube reads actual player media identity and position, never a watch URL as proof', () => {
  const f = fixture(); f.url = 'https://www.youtube.com/watch?v=-u-nzTDFiSQ&list=PL_requested';
  let result = f.run(readYouTubePage, { expiresAt: 2000 });
  assert.equal(result.ok, true); assert.equal(result.videoID, 'TQqBjSAK52s'); assert.equal(result.playlistID, 'PL_actual');
  assert.equal(result.mediaPlaying, true); assert.equal(result.positionSeconds, 4);
  f.position = 5; result = f.run(readYouTubePage, { expiresAt: 2000 }); assert.equal(result.positionSeconds, 5);
  delete f.player.getPlaylistId; assert.equal(f.run(readYouTubePage, { expiresAt: 2000 }).playlistID, undefined);
  f.videoID = 'short'; assert.equal(f.run(readYouTubePage, { expiresAt: 2000 }).videoID, undefined);
  assert.equal(f.events.length, 0);
});
test('YouTube loading, paused, buffering and advertising playback cannot prove requested content is playing', () => {
  for (const mode of ['pending', 'paused', 'ended', 'buffering', 'unready', 'ad', 'adUnknown']) {
    const f = fixture();
    if (mode === 'pending') f.app.polymerController.hasPendingNavigation = true;
    if (mode === 'paused') f.video.paused = true; if (mode === 'ended') f.video.ended = true;
    if (mode === 'buffering') f.state = 3; if (mode === 'unready') f.video.readyState = 1;
    if (mode === 'ad') f.adState = 1; if (mode === 'adUnknown') delete f.player.getAdState;
    const result = f.run(readYouTubePage, { expiresAt: 2000 }); assert.equal(result.mediaPlaying, false, mode); assert.equal(f.events.length, 0);
    if (mode === 'pending') { assert.equal(result.shellReady, false); assert.equal(result.videoID, undefined); }
  }
});
