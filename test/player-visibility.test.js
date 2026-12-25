import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildPlayerDirectory} from '../ux-utils.js';
import {buildDataModel,assistProviders,prepareGoalAddition,periodModel,calculateMonthScores} from '../data-engine.js';
import {runInNewContext} from 'node:vm';
import {resolvePublicPlayers} from '../community-engine.js';
import {translate} from '../i18n.js';

const players=[
  {id:'a',name:'Ahmed'},
  {id:'b',name:'Bader',hidden:true},
  {id:'c',name:'Cameron'},
  {id:'d',name:'Dormant',hidden:false},
];
const log=(id,playerId,date,matchId,goals=0)=>({id,playerId,date,matchId,goals,side:'A',result:'win'});
const logs=[log('1','a','2026-09-01','m1',2),log('2','b','2026-09-01','m1',3),log('3','b','2026-09-02','m2',1),log('4','c','2026-09-02','m2',1)];
const model=buildDataModel(players,logs);

test('new additions and assist choices omit hidden players but keep their recorded slots',()=>{
  const js=readFileSync(new URL('../app.js',import.meta.url),'utf8');
  const slots=runInNewContext(js.slice(js.indexOf('function slotMarkup('),js.indexOf('function readSlots('))+'\nslotMarkup',
    {model,assistProviders,t:k=>k,esc:String,playerName:id=>id});
  assert.throws(()=>prepareGoalAddition(model,logs,{playerId:'b',matchKey:'m1',goals:1,side:'A'}),/additionalNeedsAppearance/);
  const parts=model.byMatch.get('m1');
  assert.doesNotMatch(slots(parts,logs[0],['b']),/value="b"/);
  const historical=slots(parts,logs[0],['b',null],['b',null]);
  assert.equal(historical.match(/value="b"/g)?.length,1);
  assert.match(historical,/value="b" selected/);
});

test('season statistics, eligibility and award scores survive hiding a provider',()=>{
  const rows=logs.map(r=>r.id==='1'?{...r,assistIds:['b',null]}:r);
  const scopes=[players,players.map(p=>({...p,hidden:false}))].map(list=>periodModel(buildDataModel(list,rows),rows,'2026'));
  assert.equal(scopes[0].stats.b.assists,1);
  assert.deepEqual(scopes[0].stats,scopes[1].stats);
  assert.deepEqual(scopes[0].eligibleIds,scopes[1].eligibleIds);
  assert.deepEqual(...scopes.map(s=>calculateMonthScores(s,'2026-09')));
});

test('hidden players are excluded from the default and latest-session directory',()=>{
  assert.deepEqual(buildPlayerDirectory(players,model).rows.map(p=>p.id).sort(),['a','c','d']);
  assert.equal(buildPlayerDirectory(players,model).total,3);
  assert.deepEqual(buildPlayerDirectory(players,model,'','name','latest').rows.map(p=>p.id),['c']);
  assert.equal(buildPlayerDirectory(players,model,'','name','latest').total,1);
});

test('hiding a player preserves every match, goal and statistic in the canonical model',()=>{
  const before=buildDataModel(players.map(({hidden,...p})=>p),logs);
  assert.equal(model.stats.b.matches,2);
  assert.equal(model.stats.b.goals,4);
  assert.deepEqual(model.stats.b,before.stats.b);
  const first=[...model.matchSummaries.values()].find(match=>match.date==='2026-09-01');
  assert.equal(first.parts.some(p=>p.playerId==='b'),true);
  assert.equal(model.stats.a.goals,before.stats.a.goals);
});

test('public profile resolution keeps the admin visibility flag for every client',()=>{
  const resolved=resolvePublicPlayers(players,new Map());
  assert.equal(resolved.find(p=>p.id==='b').hidden,true);
  assert.equal(resolved.find(p=>p.id==='a').hidden,undefined);
});

test('hide/unhide copy exists in both languages and uses admin-only controls',()=>{
  for(const language of ['en','ar']) for(const key of ['hidePlayer','unhidePlayer','showHiddenPlayers','hideHiddenPlayers','hiddenPlayers','hiddenPlayersLead','noHiddenPlayers','playerHidden','playerUnhidden','hidePlayerFailed']) {
    assert.notEqual(translate(language,key),key,`${language}:${key}`);
  }
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  assert.match(html,/id="btnHiddenPlayers"/);
  assert.match(html,/id="hiddenPlayersPanel"/);
  assert.match(html,/id="hiddenPlayersList"/);
  const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
  assert.match(app,/data-player-hide=/);
  assert.match(app,/data-player-unhide=/);
  assert.match(app,/async function hidePlayerFlow/);
  assert.match(app,/async function unhidePlayerFlow/);
  const rules=readFileSync(new URL('../firestore.rules',import.meta.url),'utf8');
  assert.match(rules,/hidden'\]\) \|\| request\.resource\.data\.hidden is bool/);
});

test('new match and squad entry lists never offer hidden players',()=>{
  const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
  const select=source.slice(source.indexOf('function renderLogPlayerOptions()'),source.indexOf('/* =========================================================\n   COMPARE OPTIONS'));
  assert.match(select,/\.filter\(\s*p => p\.hidden !== true\s*\)/);
  const roster=source.slice(source.indexOf('function renderTeamRoster()'),source.indexOf('function teamEntries()'));
  assert.match(roster,/p\.hidden !== true/);
  const editor=source.slice(source.indexOf('function openEntryEditor('),source.indexOf('async function saveEntryEdit('));
  assert.match(editor,/player\.hidden !== true \|\| String\(player\.id\) === String\(entry\.playerId\)/);
});
