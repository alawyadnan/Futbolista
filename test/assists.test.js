import test from 'node:test';
import assert from 'node:assert/strict';
import { periodModel, calculateMonthScores, buildDataModel, assistSlots, validateGoalAdditionSave } from '../data-engine.js';

const players = ['a','b','c'].map(id => ({id}));
const row = (id, props={}) => ({id,playerId:id,date:'2027-01-01',result:'win',side:'A',goals:0,...props});
const scorer = row('a',{goals:3,assistIds:['b',null,'b']});
const opponent = row('c',{side:'B',result:'loss'});
const build = (...logs) => buildDataModel(players,logs);
test('new seasons cannot disqualify a historical monthly winner',()=>{
  const old = row('a',{date:'2026-12-01',goals:2});
  const future = Array.from({length:10},(_,i)=>row('b',{date:'2027-02-'+String(10+i)}));
  assert.deepEqual(calculateMonthScores(build(old,...future),'2026-12'),calculateMonthScores(build(old),'2026-12'));
  assert.equal(calculateMonthScores(build(old,...future,row('a',{date:'2027-02-10'})),'2027-02').some(p=>p.playerId==='a'),false);
});
test('slots allow repeat providers but never multiply a replayed aggregate',()=>{
  const m=build(scorer,scorer,row('b',{goals:1}),row('a',{goals:1,createdAt:2,assistIds:['b']}));
  assert.equal(m.stats.b.assists,2);
  assert.equal(m.stats.b.contributions,3);
  assert.equal(m.stats.b.cpm,3);
  assert.equal(m.stats.a.goals,3);
});
test('invalid providers, own goals, missing appearances and out-of-range slots earn nothing',()=>{
  const logs=[row('b'),opponent];
  const parts=build(...logs,scorer).participations;
  for(const bad of [['a'],['c'],['unknown'],[null,null,null,'b']]){
    const log={...scorer,assistIds:bad};
    assert.throws(()=>assistSlots(parts,log,true),/invalidAssist/);
    assert.equal(build(...logs,log).participations.some(p=>p.assists),false);
  }
  assert.equal(build(...logs,{...scorer,ownGoal:true}).stats.b.assists,0);
  assert.equal(build(scorer,row('b',{matchId:'other'})).stats.b.assists,0);
});
test('edits, deletes and untracked history recalculate without guessed assists',()=>{
  for(const [logs,n] of [[[scorer],2],[[{...scorer,goals:1}],1],[[],0],[[row('a',{goals:3})],0]]){
    assert.equal(build(row('b'),...logs).stats.b.assists,n);
  }
});
test('switching side credits the actual teammate once per addition, never another appearance',()=>{
  const extra={...scorer,id:'x',goalAddition:{side:'B'},assistIds:['c','b',null]};
  const m=build(scorer,row('b'),opponent,extra,extra);
  assert.deepEqual([m.stats.a.matches,m.stats.a.goals,m.stats.b.assists,m.stats.c.assists],[1,6,2,1]);
  assert.equal(build(row('b'),opponent,extra).stats.c.assists,0);
  assert.throws(()=>validateGoalAdditionSave(scorer,extra,{...extra,assistIds:[]}),/Conflict/);
});
test('periods retain complete games, exclude other years and preserve the source',()=>{
  const logs=[scorer,row('b'),row('b',{date:'2026-12-31',goals:4}),row('b',{date:'2027-02-01',goals:2})];
  const m=build(...logs);
  for(const [period,expected] of [['2027-01',2],['2027',4],['2026',4],['',8]]){
    assert.equal(periodModel(m,logs,period).stats.b.contributions,expected);
  }
  assert.equal(m.totalMatches,3);
  assert.throws(()=>periodModel(m,logs,'2027-13'));
});
test('monthly assist credit starts in January 2027 and uses month-local attendance',()=>{
  for(const year of ['2026','2027']){
    const date=year+'-01-01';
    const points=ids=>calculateMonthScores(build({...scorer,date,assistIds:ids},row('b',{date})),date.slice(0,7)).find(r=>r.playerId==='b').rawScore;
    assert.equal(Math.round((points(['b','b'])-points([]))*10),year==='2027'?2:0);
  }
});
