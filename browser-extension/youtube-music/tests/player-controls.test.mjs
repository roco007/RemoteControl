import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import * as page from '../page-controls.mjs';
import { createController } from '../controller.mjs';
const url='https://music.youtube.com/watch?v=TQqBjSAK52s', videoID='TQqBjSAK52s';
const doc='A1100000000040008000000000000900';
const id=n=>`20000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
function pageFixture() {
  const f={now:1000,url,videoID,state:1,volume:50,muted:false,effects:[],apps:1,bars:1,ready:'complete'};
  const api={getVideoData:()=>({video_id:f.videoID}),getPlayerState:()=>f.state,getVolume:()=>f.volume,isMuted:()=>f.muted};
  for (const name of ['playVideo','pauseVideo','nextVideo','previousVideo','setVolume','mute','unMute']) api[name]=(...args)=>f.effects.push([name,...args]);
  f.player=api;
  f.buttons={};
  for(const direction of ['next','previous'])f.buttons[direction]=[{disabled:false,isConnected:true,getAttribute:()=>null,
    hasAttribute:()=>false,click:()=>f.effects.push([direction==='next'?'queueNext':'queuePrevious'])}];
  f.bar={querySelectorAll:selector=>selector==='.next-button.ytmusic-player-bar'?f.buttons.next:
    selector==='.previous-button.ytmusic-player-bar'?f.buttons.previous:[]};
  f.barController=f.bar.polymerController={hostElement:f.bar,get volume(){return f.uiVolume??f.volume;},get isMuted(){return f.uiMuted??f.muted;},
    updateVolume:value=>f.effects.push(['updateVolume',value]),onVolumeClick:()=>f.effects.push(['toggleMute'])};
  f.item=(video,index,selected=false,type='MUSIC_VIDEO_TYPE_ATV')=>({playlistPanelVideoRenderer:{videoId:video,selected,
    navigationEndpoint:{watchEndpoint:{videoId:video,index,watchEndpointMusicSupportedConfigs:{watchEndpointMusicConfig:{musicVideoType:type}}}}}});
  f.items=[f.item('-u-nzTDFiSQ',0),f.item(videoID,1,true)];f.queueIndex=1;f.queueMode='ATV_PREFERRED';f.cast='DISCONNECTED';
  f.queue=f.barController.queue={getItems:()=>f.items,getCurrentItemIndex:()=>f.queueIndex,
    store:{getState:()=>({queue:{playbackContentMode:f.queueMode},castStatus:{castConnectionData:{castConnectionState:f.cast}}})},
    selectQueueItem:item=>f.effects.push(['selectQueueItem',item])};
  const context={Date:{now:()=>f.now},Number,Object,Math,location:{get href(){return f.url;},get origin(){return new URL(f.url).origin;}},
    document:{get readyState(){return f.ready;},querySelectorAll:s=>s==='ytmusic-app'?Array(f.apps).fill({}):s==='ytmusic-player-bar'?Array(f.bars).fill(f.bar):s==='#movie_player'?[f.player]:[]}};
  context.window=context;context.top=context;
  f.run=(control, changes={})=>{
    assert.equal(typeof page.controlMusicPage,'function','packaged player control is exported');
    return vm.runInNewContext(`(${page.controlMusicPage.toString()})(input)`,{...context,input:{control,expectedURL:url,expectedVideoID:videoID,expiresAt:2000,
      ...(control==='previous'&&changes.inspect!==true?{expectedTargetVideoID:'-u-nzTDFiSQ'}:{}),...changes}});
  };return f;
}
test('packaged play and pause are idempotent explicit player actions',()=>{
  for(const [control,state,method] of [['play',2,'playVideo'],['pause',1,'pauseVideo']]){
    const f=pageFixture();f.state=state;assert.equal(f.run(control).ok,true);assert.deepEqual(f.effects,[[method]]);
    f.effects=[];f.state=control==='play'?1:2;assert.equal(f.run(control).ok,true);assert.deepEqual(f.effects,[]);
  }
});
test('next clicks the actual Music queue control exactly once',()=>{
  const f=pageFixture();assert.equal(f.run('next').ok,true);assert.deepEqual(f.effects,[['queueNext']]);
});
test('previous selects the exact original Music queue item once without rewind or generic player fallback',()=>{
  const f=pageFixture();f.player.getCurrentTime=()=>34;
  const proof=f.run('previous',{inspect:true});assert.equal(proof.ok,true);assert.equal(proof.targetVideoID,'-u-nzTDFiSQ');assert.equal(f.effects.length,0);
  assert.equal(f.run('previous').ok,true);assert.equal(f.effects.length,1);assert.equal(f.effects[0][0],'selectQueueItem');assert.equal(f.effects[0][1],f.items[0]);
  f.effects=[];delete f.queue.selectQueueItem;
  const result=f.run('previous');assert.equal(result.ok,false);assert.equal(result.attempted,false);assert.equal(f.effects.length,0);
});
test('the actual player remains controllable when the player bar has no wrapper API',()=>{
  for(const [control,args,method] of [['pause',{},'pauseVideo'],['play',{},'playVideo'],['set_volume',{value:37},'updateVolume'],['mute',{},'toggleMute'],['unmute',{},'toggleMute']]){
    const f=pageFixture();assert.equal(f.bar.playerApi,undefined);if(control==='play')f.state=2;if(control==='unmute')f.muted=true;
    assert.equal(f.run(control,args).ok,true,control);assert.equal(f.effects.length,1);assert.equal(f.effects[0][0],method);
  }
});
test('previous rejects ambiguous queue identity, unsupported mode, Cast, boundary and stale exact target',()=>{
  for(const mode of ['cast','mode','index','selected','current','endpoint','duplicate','boundary','target']){
    const f=pageFixture();let changes={};
    if(mode==='cast')f.cast='CONNECTED';if(mode==='mode')f.queueMode='unknown';if(mode==='index')f.queueIndex=5;
    if(mode==='selected')f.items[0].playlistPanelVideoRenderer.selected=true;
    if(mode==='current')f.items[1]=f.item('JJ0lwY_QWQw',1,true);
    if(mode==='endpoint')f.items[0].playlistPanelVideoRenderer.navigationEndpoint.watchEndpoint.videoId='JJ0lwY_QWQw';
    if(mode==='duplicate')f.items[0].playlistPanelVideoRenderer.navigationEndpoint.watchEndpoint.index=1;
    if(mode==='boundary'){f.items=[f.item(videoID,0,true)];f.queueIndex=0;}
    if(mode==='target')changes.expectedTargetVideoID='JJ0lwY_QWQw';
    const result=f.run('previous',changes);assert.equal(result.ok,false,mode);assert.equal(result.attempted,false,mode);assert.equal(f.effects.length,0,mode);
  }
});
test('previous queue proof selects the correct audio or video counterpart before dispatch',()=>{
  for(const mode of ['ATV_PREFERRED','OMV_PREFERRED']){
    const f=pageFixture(),primary=f.item('-u-nzTDFiSQ',0).playlistPanelVideoRenderer,counterpart=f.item('JJ0lwY_QWQw',0,false,'MUSIC_VIDEO_TYPE_OMV').playlistPanelVideoRenderer;
    f.items[0]={playlistPanelVideoWrapperRenderer:{primaryRenderer:{playlistPanelVideoRenderer:primary},counterpart:[{counterpartRenderer:{playlistPanelVideoRenderer:counterpart}}]}};
    f.queueMode=mode;const target=mode==='ATV_PREFERRED'?'-u-nzTDFiSQ':'JJ0lwY_QWQw';
    assert.equal(f.run('previous',{inspect:true}).targetVideoID,target);
    assert.equal(f.run('previous',{expectedTargetVideoID:target}).ok,true);assert.equal(f.effects[0][1],f.items[0]);
  }
});
test('next rejects absent duplicate disabled or detached targets without a generic playlist fallback',()=>{
  for(const direction of ['next'])for(const mode of ['absent','duplicate','disabled','aria','attribute','detached','method']){
    const f=pageFixture(),button=f.buttons[direction][0];
    if(mode==='absent')f.buttons[direction]=[];if(mode==='duplicate')f.buttons[direction].push(button);
    if(mode==='disabled')button.disabled=true;if(mode==='aria')button.getAttribute=()=>'true';
    if(mode==='attribute')button.hasAttribute=()=>true;if(mode==='detached')button.isConnected=false;if(mode==='method')delete button.click;
    const result=f.run(direction);assert.equal(result.ok,false,`${direction}:${mode}`);assert.equal(result.attempted,false);assert.equal(f.effects.length,0);
  }
});
test('volume updates Music state once even when the player already reports the requested value',()=>{
  const f=pageFixture();assert.equal(f.run('volume_up',{value:60,initialVolume:50}).ok,true);assert.deepEqual(f.effects,[['updateVolume',60]]);
  f.effects=[];assert.equal(f.run('set_volume',{value:50}).ok,true);assert.deepEqual(f.effects,[['updateVolume',50]]);
  f.effects=[];delete f.barController.updateVolume;
  const result=f.run('set_volume',{value:30});assert.equal(result.ok,false);assert.equal(result.attempted,false);assert.equal(f.effects.length,0);
});
test('mute changes Music state once and skips only a coherent already satisfied state',()=>{
  const f=pageFixture();
  assert.equal(f.run('mute').ok,true);assert.deepEqual(f.effects,[['toggleMute']]);f.effects=[];f.muted=true;
  assert.equal(f.run('mute').ok,true);assert.equal(f.effects.length,0);assert.equal(f.run('unmute').ok,true);assert.deepEqual(f.effects,[['toggleMute']]);
  f.effects=[];f.uiMuted=false;assert.equal(f.run('mute').ok,false);assert.equal(f.effects.length,0);
});
test('volume uses Music displayed percent when the raw player scale is nonlinear or muted',()=>{
  const f=pageFixture();f.volume=37.25;f.uiVolume=65;
  assert.equal(f.run('volume_up',{value:75,initialVolume:65}).ok,true);assert.deepEqual(f.effects,[['updateVolume',75]]);
  f.effects=[];f.muted=true;
  assert.equal(f.run('volume_up',{value:10,initialVolume:0}).ok,true);assert.deepEqual(f.effects,[['updateVolume',10]]);
});
test('page actions reject stale media, URL, deadline, duplicate players and malformed values before effects',()=>{
  for(const mode of ['video','url','expiry','bars','loading','api','volumeRace','fraction','extra']){
    const f=pageFixture();let changes={};let control='pause';
    if(mode==='video')f.videoID='-u-nzTDFiSQ';if(mode==='url')f.url='https://music.youtube.com/';if(mode==='expiry')f.now=2000;
    if(mode==='bars')f.bars=2;if(mode==='loading')f.ready='loading';if(mode==='api')delete f.player.pauseVideo;
    if(mode==='volumeRace'){control='volume_up';changes={value:60,initialVolume:40};}
    if(mode==='fraction'){control='set_volume';changes={value:42.5};}if(mode==='extra')changes.arbitrary='source';
    const result=f.run(control,changes);assert.equal(result.ok,false,mode);assert.equal(result.attempted,false,mode);assert.equal(f.effects.length,0,mode);
  }
});
test('a player API exception after invocation is reported as uncertain and never retried',()=>{
  const f=pageFixture();f.player.pauseVideo=()=>{f.effects.push(['pauseVideo']);throw Error('after effect');};
  const result=f.run('pause');assert.equal(result.ok,false);assert.equal(result.attempted,true);assert.equal(f.effects.length,1);
});
test('packaged control failures identify a finite guard phase without exposing page data',()=>{
  const cases=[
    ['control_context',f=>{f.ready='loading';}],['control_bar',f=>{f.bars=0;}],
    ['control_movie_video_data',f=>{delete f.player.getVideoData;}],
    ['control_identity',f=>{f.videoID='-u-nzTDFiSQ';}],['control_state_api',f=>{delete f.player.getPlayerState;}],
    ['control_state',f=>{f.state=77;}],['control_method',f=>{delete f.player.pauseVideo;}],
    ['control_exception',f=>{f.player.getVideoData=()=>{throw Error('private page content');};}],
  ];
  for(const [phase,change] of cases){const f=pageFixture();change(f);const result=f.run('pause');
    assert.equal(result.ok,false,phase);assert.equal(result.attempted,false,phase);assert.equal(result.phase,phase);
    assert.deepEqual(Object.keys(result).sort(),['attempted','ok','phase']);assert.equal(f.effects.length,0);}
  for(const [phase,control,change,args] of [
    ['control_volume_api','set_volume',f=>{delete f.player.getVolume;},{value:20}],
    ['control_volume','set_volume',f=>{f.volume=999;},{value:20}],
    ['control_muted_api','mute',f=>{delete f.player.isMuted;},{}],
    ['control_muted','mute',f=>{f.muted='private page content';},{}],
    ['control_value','set_volume',()=>{},{value:20.5}],
  ]){const f=pageFixture();change(f);assert.equal(f.run(control,args).phase,phase);assert.equal(f.effects.length,0);}
});
function fixture(saved={}){
  const f={now:1000,active:true,saved,effects:[],scripts:[],tab:{id:17,windowId:8,url,status:'complete',incognito:false},window:{id:8,type:'app',incognito:false,state:'minimized'},doc,
    page:{ok:true,url,videoID,playerState:1,mediaPlaying:true,mediaPaused:false,positionSeconds:5,volume:50,muted:false,volumeCoherent:true},beforeScript:null,beforeGet:null,beforeStore:null,actionResult:{ok:true,attempted:true},previousProof:{ok:true,attempted:false,targetVideoID:'-u-nzTDFiSQ'}};
  const clone=x=>structuredClone(x);
  f.chrome={tabs:{query:async()=>[clone(f.tab)],get:async()=>{await f.beforeGet?.();return clone(f.tab);},update:async()=>{throw Error('Forbidden tab effect');}},
    windows:{get:async()=>clone(f.window),update:async()=>{throw Error('Forbidden focus/window effect');}},
    storage:{session:{get:async key=>({[key]:clone(saved[key])}),set:async data=>{await f.beforeStore?.();Object.assign(saved,clone(data));}}},
    scripting:{executeScript:async options=>{f.scripts.push(options);await f.beforeScript?.(options);if(options.target.documentIds&&!options.target.documentIds.includes(f.doc))throw Error('Document replaced');
      const previousRead=options.func.name==='controlMusicPage'&&options.args[0].inspect===true;
      const effect=!previousRead&&(options.func.name==='controlMusicPage'||options.func.name==='navigateMusicPage');if(effect)f.effects.push(options);
      return [{frameId:0,documentId:f.doc,result:clone(previousRead?f.previousProof:effect?f.actionResult:f.page)}];}}};
  f.controller=createController(f.chrome,{now:()=>f.now,timeoutMs:50});
  f.request=(n=1,control='pause',changes={})=>({kind:'request',id:id(n),operation:'playerControl',expiresAt:f.now+3000,expectedTabID:17,expectedWindowID:8,expectedURL:url,control,...changes});
  f.status=(n=2,controlID=id(1))=>({kind:'request',id:id(n),operation:'controlStatus',expiresAt:f.now+3000,controlID});
  f.run=request=>f.controller.handle(request??f.request(),()=>f.active);return f;
}
test('control binds the exact document and original player without foreground effects',async()=>{
  const f=fixture(),result=await f.run();assert.equal(result.ok,true);assert.equal(result.initialVideoID,videoID);assert.equal(result.control,'pause');
  assert.equal(result.documentID,doc);assert.equal(f.effects.length,1);assert.deepEqual(f.effects[0].target,{tabId:17,documentIds:[doc]});
  assert.equal(f.effects[0].args[0].expectedVideoID,videoID);assert.equal(f.window.state,'minimized');
});
test('explicit Music controls echo their service while preserving exact playback verification',async()=>{
  const f=fixture(),request=f.request(1,'pause',{service:'music'}),accepted=await f.run(request);
  assert.equal(accepted.ok,true);assert.equal(accepted.service,'music');
  f.page.playerState=2;f.page.mediaPlaying=false;f.page.mediaPaused=true;
  const status=await f.run({...f.status(),service:'music'});
  assert.equal(status.ready,true);assert.equal(status.service,'music');assert.equal('diagnostic' in status,false);assert.equal(f.effects.length,1);
  const bad=await f.run(f.request(3,'pause',{service:'music',expectedURL:'https://www.youtube.com/'}));
  assert.equal(bad.ok,false);assert.equal(bad.service,'music');assert.equal(f.effects.length,1);
});
test('control failure replies forward only fixed diagnostic phases and preserve effect uncertainty',async()=>{
  for(const attempted of [false,true]){
    const f=fixture();f.actionResult={ok:false,attempted,phase:'control_api_video_data',private:'page content'};
    const result=await f.run();assert.equal(result.code,attempted?'unknown':'unavailable');
    assert.equal(result.phase,'control_api_video_data');assert.deepEqual(Object.keys(result).sort(),['code','id','kind','ok','phase']);
    assert.deepEqual(await f.run(),result);assert.equal(f.effects.length,1);
  }
  const f=fixture();f.actionResult={ok:false,attempted:false,phase:'private page content'};
  const result=await f.run();assert.equal(result.code,'unavailable');assert.equal(result.phase,undefined);
});
test('volume changes are clamped once from the exact preflight player value',async()=>{
  for(const [control,level,expected] of [['volume_up',95,100],['volume_down',5,0],['set_volume',50,37]]){
    const f=fixture();f.page.volume=level;const result=await f.run(f.request(1,control,control==='set_volume'?{value:37}:{}));
    assert.equal(result.ok,true);assert.equal(result.expectedVolume,expected);assert.equal(f.effects[0].args[0].value,expected);
  }
});
test('control request validation rejects unknown controls, wrong identity and extra/malformed fields',async()=>{
  for(const change of [{control:'stop'},{expectedTabID:99},{expectedWindowID:99},{expectedURL:'https://example.com/'},{value:10},{control:'set_volume'},
    {control:'set_volume',value:100.5},{control:'set_volume',value:101},{control:'set_volume',value:'50'},{extra:true}]){
    const f=fixture();assert.equal((await f.run(f.request(1,'pause',change))).ok,false);assert.equal(f.effects.length,0);
  }
});
test('control duplicate across worker restart never repeats a nonidempotent next effect',async()=>{
  const f=fixture(),request=f.request(1,'next'),first=await f.run(request);assert.equal(first.ok,true);
  const restarted=createController(f.chrome,{now:()=>f.now});assert.deepEqual(await restarted.handle(request),first);assert.equal(f.effects.length,1);
});
test('control status is read-only and verifies each exact requested outcome',async()=>{
  for(const control of ['play','pause','next','previous','set_volume','mute','unmute']){
    const f=fixture();await f.run(f.request(1,control,control==='set_volume'?{value:37}:{}));
    if(control==='pause'){f.page.playerState=2;f.page.mediaPlaying=false;f.page.mediaPaused=true;}
    if(control==='next'||control==='previous')f.page.videoID='-u-nzTDFiSQ';
    if(control==='set_volume')f.page.volume=37;if(control==='mute')f.page.muted=true;
    const result=await f.run(f.status());assert.equal(result.ok,true,control);assert.equal(result.ready,true,control);assert.equal(f.effects.length,1);
  }
});
test('previous persists its exact target before one effect and rejects a different advancing song as proof',async()=>{
  const f=fixture();await f.run(f.request(1,'previous'));
  assert.equal(f.saved.remoteMacMusicSessionV1.control.expectedVideoID,'-u-nzTDFiSQ');
  assert.equal(f.effects.length,1);assert.equal(f.effects[0].args[0].expectedTargetVideoID,'-u-nzTDFiSQ');
  f.page.videoID='JJ0lwY_QWQw';assert.equal((await f.run(f.status())).ready,false);
  f.page.videoID='-u-nzTDFiSQ';assert.equal((await f.run(f.status(3))).ready,true);
});
test('previous with unknown target or interrupted read-only proof cannot dispatch',async()=>{
  for(const mode of ['missing','same','cancel']){
    const f=fixture();if(mode==='missing')delete f.previousProof.targetVideoID;if(mode==='same')f.previousProof.targetVideoID=videoID;
    if(mode==='cancel')f.beforeScript=async options=>{if(options.args[0].inspect===true)f.active=false;};
    assert.equal((await f.run(f.request(1,'previous'))).ok,false,mode);assert.equal(f.effects.length,0);
  }
});
test('a displayed volume match cannot confirm when the actual player volume is inconsistent',async()=>{
  const f=fixture();f.page.volumeCoherent=false;
  assert.equal((await f.run(f.request(1,'set_volume',{value:30}))).ok,true);
  f.page.volume=30;assert.equal((await f.run(f.status())).ready,false);
  f.page.volumeCoherent=true;assert.equal((await f.run(f.status(3))).ready,true);assert.equal(f.effects.length,1);
});
test('queue boundary, wrong pause state and wrong volume are never success',async()=>{
  for(const control of ['next','previous','pause','set_volume']){
    const f=fixture();await f.run(f.request(1,control,control==='set_volume'?{value:37}:{}));const result=await f.run(f.status());
    assert.equal(result.ok,true);assert.equal(result.ready,false,control);assert.equal(f.effects.length,1);
  }
});
test('changed tab/document/session between preflight and dispatch prevents player mutation',async()=>{
  for(const mode of ['tab','document','cancel','expiry']){
    const f=fixture();f.beforeScript=async()=>{if(mode==='tab')f.tab.id=99;if(mode==='cancel')f.active=false;if(mode==='expiry')f.now=5000;if(mode==='document'&&f.scripts.length===2)f.doc='B1100000000040008000000000000900';};
    assert.equal((await f.run()).ok,false);assert.equal(f.effects.length,0,mode);
  }
});
test('a stale document or media change cannot confirm pause/volume/mute',async()=>{
  for(const mode of ['document','video','url','loading']){
    const f=fixture();await f.run();if(mode==='document')f.doc='B1100000000040008000000000000900';if(mode==='video')f.page.videoID='-u-nzTDFiSQ';
    if(mode==='url')f.tab.url='https://music.youtube.com/';if(mode==='loading')f.tab.status='loading';
    const result=await f.run(f.status());assert.ok(result.ok===false||result.ready===false);assert.equal(f.effects.length,1);
  }
});
test('uncertain control remains blocked without replay until its target is observed',async()=>{
  const f=fixture();f.actionResult={ok:false,attempted:true};const request=f.request();assert.equal((await f.run(request)).code,'unknown');
  f.actionResult={ok:true,attempted:true};assert.equal((await f.run(f.request(2))).code,'pending_navigation');assert.equal(f.effects.length,1);
  f.page.playerState=2;f.page.mediaPaused=true;f.page.mediaPlaying=false;assert.equal((await f.run(f.status(3))).ready,true);
  assert.equal((await f.run(f.request(4,'play'))).ok,true);assert.equal(f.effects.length,2);
});

test('a loaded track can be controlled from Music Home or search without watch URL navigation',async()=>{
  for(const current of ['https://music.youtube.com/','https://music.youtube.com/search?q=old']){
    const f=fixture();f.tab.url=current;f.page.url=current;
    const result=await f.run(f.request(1,'pause',{expectedURL:current}));
    assert.equal(result.ok,true);assert.equal(result.url,current);assert.equal(result.initialVideoID,videoID);assert.equal(f.effects.length,1);
  }
});
test('next can confirm a new Music URL in the same document after its one queue effect',async()=>{
  const f=fixture();const accepted=await f.run(f.request(1,'next'));
  assert.equal(accepted.url,url);f.page.videoID='-u-nzTDFiSQ';f.tab.url=f.page.url='https://music.youtube.com/watch?v=-u-nzTDFiSQ';
  const result=await f.run(f.status());assert.equal(result.ready,true);assert.equal(result.documentID,doc);assert.equal(f.effects.length,1);
});
test('control status rejects a tab change after reading the player',async()=>{
  const f=fixture();await f.run();f.page.playerState=2;f.page.mediaPlaying=false;f.page.mediaPaused=true;
  f.beforeGet=async()=>{if(f.scripts.length===3)f.tab.status='loading';};
  const result=await f.run(f.status());assert.equal(result.ok,false);assert.equal(result.code,'pending_navigation');
  assert.equal(f.saved.remoteMacMusicSessionV1.control.confirmed,false);assert.equal(f.effects.length,1);
});
test('the same control ID cannot be reused for another action or value',async()=>{
  const f=fixture();await f.run(f.request(1,'set_volume',{value:30}));
  assert.equal((await f.run(f.request(1,'set_volume',{value:40}))).code,'invalid_request');assert.equal(f.effects.length,1);
});
test('an absent player or unavailable requested property fails before control dispatch',async()=>{
  for(const mode of ['video','volume','muted']){
    const f=fixture();let control='pause';if(mode==='video')delete f.page.videoID;
    if(mode==='volume'){control='volume_up';delete f.page.volume;}if(mode==='muted'){control='mute';delete f.page.muted;}
    assert.equal((await f.run(f.request(1,control))).code,'not_ready');assert.equal(f.effects.length,0);
  }
});
test('an uncertain control cannot be overwritten by legacy or background song navigation',async()=>{
  for(const operation of ['navigate','navigateBackground']){
    const f=fixture();f.actionResult={ok:false,attempted:true};await f.run();
    const request={kind:'request',id:id(2),operation,expiresAt:4000,expectedURL:url,url:'https://music.youtube.com/watch?v=-u-nzTDFiSQ',
      ...(operation==='navigateBackground'?{expectedTabID:17,expectedWindowID:8}:{})};
    assert.equal((await f.run(request)).code,'pending_navigation');assert.equal(f.effects.length,1);
  }
});


test('a known accepted queue boundary permits a fresh explicit pause or song request without repeating next',async()=>{
  for(const later of ['pause','navigateBackground']){
    const f=fixture();await f.run(f.request(1,'next'));
    assert.equal((await f.run(f.status())).ready,false);
    const request=later==='pause'?f.request(3,'pause'):{kind:'request',id:id(3),operation:later,expiresAt:4000,
      expectedTabID:17,expectedWindowID:8,expectedURL:url,url:'https://music.youtube.com/watch?v=-u-nzTDFiSQ'};
    assert.equal((await f.run(request)).ok,true,later);assert.equal(f.effects.length,2);
    assert.equal(f.effects.filter(effect=>effect.args[0].control==='next').length,1);
  }
});

test('closing an uncertain control tab allows an explicitly requested song in the new sole Music tab',async()=>{
  for(const operation of ['navigateBackground','navigate']){
    const f=fixture();f.actionResult={ok:false,attempted:true};assert.equal((await f.run()).code,'unknown');
    f.actionResult={ok:true,attempted:true};f.tab={...f.tab,id:18,windowId:9};f.window={...f.window,id:9};
    f.chrome.tabs.get=async tabID=>{if(tabID!==18)throw Error(`No tab with id: ${tabID}.`);return structuredClone(f.tab);};
    f.chrome.tabs.update=async(tabID,changes)=>{assert.equal(tabID,18);f.effects.push({legacy:changes});f.tab.url=changes.url;return structuredClone(f.tab);};
    f.chrome.windows.update=async(windowID,changes)=>{assert.equal(windowID,9);assert.deepEqual(changes,{focused:true});return structuredClone(f.window);};
    const inspection=await f.run({kind:'request',id:id(2),operation:'inspect',expiresAt:4000});assert.equal(inspection.tabID,18);
    const request={kind:'request',id:id(3),operation,expiresAt:4000,expectedURL:url,url:'https://music.youtube.com/watch?v=-u-nzTDFiSQ',
      ...(operation==='navigateBackground'?{expectedTabID:18,expectedWindowID:9}:{})};
    const result=await f.run(request);assert.equal(result.ok,true,operation);assert.equal(f.effects.length,2);
    assert.equal(f.saved.remoteMacMusicSessionV1.control,null);
    assert.deepEqual(await f.run(request),result);assert.equal(f.effects.length,2);
  }
});
