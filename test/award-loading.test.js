import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as engine from '../community-engine.js';
import * as awards from '../highlights-engine.js';
import * as account from '../account-ux.js';
import { translate } from '../i18n.js';
import { emptyModel, periodModel } from '../data-engine.js';

function harness(fail = new Set(), { stalled = new Set(), firstRenderThrows = false } = {}) {
  const snapshots=new Map(),listeners={},nodes=new Map(),reads=[];
  let latest, active=0, maxActive=0, timerId=0;
  const timers = new Map(), renderErrors = [];
  let now = Date.now();
  const Clock = class extends Date { static now() { return now; } };
  let ballots = [{id:'voter',data:()=>({voterPlayerId:'d',firstPlayerId:'a',secondPlayerId:'b',thirdPlayerId:'c'})}];
  const node=id=>{if(!nodes.has(id))nodes.set(id,{innerHTML:'',dataset:{},classList:{toggle(){},contains(){return false;}},querySelector(){return {insertAdjacentHTML(){}};},querySelectorAll:()=>[],replaceChildren(){},setAttribute(){}});return nodes.get(id);};
  const getDocs=async path=>{
    reads.push(path);active++;maxActive=Math.max(maxActive,active);
    if (stalled.has(path)) return new Promise(()=>{});
    await new Promise(resolve=>setTimeout(resolve,2));active--;
    if(fail.has(path))throw Error('offline');
    return {docs:ballots};
  };
  const create=runInNewContext(readFileSync(new URL('../community.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'').replace('export function createCommunity','function createCommunity')+'\ncreateCommunity;',{
    ...engine,...awards,...account,Date:Clock,
    document:{documentElement:{lang:'en'},getElementById:node,querySelectorAll:()=>[],addEventListener:(type,fn)=>{(listeners[type] ||= []).push(fn);}},
    renderWithFormDraft:(_root,fn)=>fn(),
    collection:(_db,...parts)=>parts.join('/'),doc:(_db,...parts)=>parts.join('/'),query:ref=>ref,where(){},orderBy(){},limit(){},
    onSnapshot:(path,options,next)=>{snapshots.set(path,typeof options === 'function' ? options : next);return ()=>snapshots.delete(path);},getDocsFromServer:getDocs,
    console:{error: (...args) => renderErrors.push(args)},
    setInterval:()=>1,clearInterval(){},setTimeout:(fn,delay)=>{timers.set(++timerId,{fn,delay});return timerId;},clearTimeout:id=>timers.delete(id)
  });
  const app=create({db:{},auth:{},getModel:()=>({}),getPlayers:()=>[],isDataReady:()=>true,t:(key,vars)=>translate('en',key,vars),esc:String,notify(){},openProfile(){},onProfilesChanged(){},showAccount(){},onResultsChanged:state=>{latest=state;if(firstRenderThrows){firstRenderThrows=false;throw Error('render failed');}}});
  return {app,reads,maxActive:()=>maxActive,state:()=>latest,
    advance(ms){now += ms;}, clearBallots(){ballots=[];},
    renderErrors,
    expireReads(){for (const [id, timer] of timers) if (timer.delay === 12_000) {timers.delete(id);timer.fn();}},
    sessions(rows,fromCache=false){snapshots.get('sessionVotes')({metadata:{fromCache},docs:rows.map(row=>({id:row.id,data:()=>row}))});},
    retry(){for(const fn of listeners.click)fn({target:{closest:selector=>selector==='[data-community-action]'?{dataset:{communityAction:'retry-results'}}:null}});}};
}
const session=(id,open=false)=>({id,matchKey:id,date:'2026-08-01',candidatePlayerIds:['a','b','c','d'],openedAt:Date.now()-(open?1:26)*3600000});
async function until(predicate) {for(let i=0;i<100;i++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,2));}assert.fail('Expected async state was not reached');}

test('actual archive loader reads all closed sessions, no open ballots, with at most four concurrent reads',async()=>{
  const h=harness();const rows=Array.from({length:13},(_,i)=>session(`closed-${i}`));rows.unshift(session('open',true));
  h.sessions(rows);await until(()=>h.state()?.results.size===13);
  assert.equal(h.reads.length,13);assert.ok(h.maxActive()<=4);assert.ok(h.reads.every(path=>!path.includes('/open/')));
  h.sessions(rows);await until(()=>h.state()?.ready);assert.equal(h.reads.length,13);
  h.app.dispose();
});

test('foreground refresh invalidates old awards, notices removed ballots and avoids repeated reads',async()=>{
  const h=harness();h.sessions([session('a')]);
  await until(()=>h.state()?.results.size===1);
  h.app.resume();assert.equal(h.reads.length,1);
  h.clearBallots();h.advance(5*60*1000+1);h.app.resume();
  assert.equal(h.state().results.size,0,'Do not present stale totals as complete');
  h.app.resume();
  await until(()=>h.state()?.results.get('a')?.totalBallots===0);
  assert.equal(h.reads.length,2);
  h.app.resume();assert.equal(h.reads.length,2);h.app.dispose();
});
test('failed archive reads stay unknown and manual retry recovers without rereading successes',async()=>{
  const fail=new Set(['sessionVotes/b/ballots']);const h=harness(fail);
  h.sessions([session('a'),session('b')]);await until(()=>h.state()?.error);
  assert.equal(h.state().results.size,1);fail.clear();h.retry();
  await until(()=>h.state()?.results.size===2);assert.equal(h.reads.filter(path=>path.includes('/a/')).length,1);
  assert.equal(h.state().error,false);h.app.dispose();
});

test('the app bootstrap model supports scoped awards before football data arrives',()=>{
  const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
  assert.match(source,/import \{[^}]*\bemptyModel\b[^}]*\} from "\.\/data-engine\.js/);
  assert.doesNotMatch(source,/function emptyModel\(/);
  assert.equal(periodModel(emptyModel(),[],'2027').totalMatches,0);
});

test('a failing renderer cannot prevent the subscription from starting closed-ballot reads',async()=>{
  const h=harness(new Set(),{firstRenderThrows:true});
  h.sessions([session('a')]);
  await until(()=>h.state()?.results.get('a')?.totalBallots===1);
  assert.equal(h.renderErrors.length,1);
  h.app.dispose();
});

test('a cached empty subscription turns into a recoverable error until the server confirms it',()=>{
  const h=harness();
  h.sessions([],true);
  assert.equal(h.state(),undefined);
  h.expireReads();
  assert.equal(h.state().sessionsError,true);
  h.retry();
  h.sessions([]);
  assert.equal(h.state().ready,true);
  assert.equal(h.state().sessionsError,false);
  h.app.dispose();
});

test('a stuck ballot read times out as unknown and a retried server read recovers',async()=>{
  const stalled=new Set(['sessionVotes/a/ballots']);
  const h=harness(new Set(),{stalled});
  h.sessions([session('a')]);
  h.expireReads();
  await until(()=>h.state()?.resultErrors.has('a'));
  assert.equal(h.state().results.has('a'),false);
  stalled.clear();h.retry();
  await until(()=>h.state()?.results.get('a')?.totalBallots===1);
  assert.equal(h.state().error,false);
  h.app.dispose();
});
