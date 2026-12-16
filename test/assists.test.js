import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDataModel, assistSlots, validateGoalAdditionSave } from '../data-engine.js';

const players = ['a','b','c'].map(id => ({id}));
const row = (id, props={}) => ({id,playerId:id,date:'2027-01-01',result:'win',side:'A',goals:0,...props});
const scorer = row('a',{goals:3,assistIds:['b',null,'b']});
const opponent = row('c',{side:'B',result:'loss'});
const build = (...logs) => buildDataModel(players,logs);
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
