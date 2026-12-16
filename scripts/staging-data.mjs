import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {initializeApp} from 'firebase/app';
import {initializeAuth,signInWithEmailAndPassword} from 'firebase/auth';
import {getFirestore,doc,getDocFromServer,runTransaction,serverTimestamp,terminate} from 'firebase/firestore';
import {buildDataModel} from '../data-engine.js';
const config=JSON.parse(readFileSync('.firebase/staging.json'));
assert.equal(config.projectId,'futbolista-staging-pwc93');
assert.equal(config.authDomain,config.projectId+'.firebaseapp.com');
const accounts=JSON.parse(readFileSync('.firebase/test-logins.json'));
const app=initializeApp(config,'staging');
const auth=initializeAuth(app);
const db=getFirestore(app);
const login=async role=>{
 const a=accounts.find(row=>row.role===role);
 const {user}=await signInWithEmailAndPassword(auth,a.email,a.password);
 assert.equal(user.uid,a.uid);
 assert(user.emailVerified);
 return a;
};
const players=['ناصر الحربي','سلمان العلي','حسين يوسف','سامي مراد','مازن حسن','طارق عمر','عادل فهد','زياد هاشم','ياسر خالد','رشيد عباس','Ali Noor','Omar Zaki'].map((name,i)=>({id:'p'+i,name,createdAt:1735689600000+i}));
const logs=[];
for(const [game,date] of ['2025-11-07','2025-12-12','2026-01-09','2026-06-19','2026-10-02','2026-11-13','2026-12-04','2026-12-11','2027-01-01','2027-01-08','2027-01-15','2027-01-22'].entries()){
 const roster=players.map((_,i)=>players[(i+game*5)%12].id);
 const scores=[[4,3],[2,2],[3,5],[6,4]][game%4];
 for(let team=0;team<2;team++){
  const squad=roster.slice(team*6,team*6+6), goals=squad.map(()=>[]);
  for(let g=0;g<scores[team];g++){
   const i=(g*g+game+team)%6;
   goals[i].push(g%3===2?null:squad[(i+1+g%4)%6]);
  }
  squad.forEach((playerId,i)=>logs.push({id:date+'-'+playerId,playerId,date,side:team?'B':'A',
   goals:goals[i].length,ownGoal:false,createdAt:Date.parse(date+'T18:00:00Z')+i,
   result:scores[team]===scores[1-team]?'draw':scores[team]>scores[1-team]?'win':'loss',
   ...(game>=4 && goals[i].length?{assistIds:goals[i]}:{})}));
 }
}
const model=buildDataModel(players,logs);
assert.equal(model.totalMatches,12);
const ref=(collection,id)=>doc(db,collection,id);
try {
 await login('admin');
 if(process.argv.includes('--seed')){
  await runTransaction(db,async tx=>{
   assert(!(await tx.get(ref('players','p0'))).exists(),'Fixtures already exist');
   for(const [collection,rows] of [['players',players],['logs',logs]])for(const {id,...data} of rows)tx.set(ref(collection,id),data);
  });
  console.log('seeded',players.length,logs.length,model.totalMatches);
 } else if(process.argv.includes('--link')){
  for(const [role,requestedPlayerId] of [['member','p0'],['request','p1']]){
   const {uid,email}=await login(role);
   await runTransaction(db,async tx=>{
    const target=ref('accountRequests',uid);
    if(!(await tx.get(target)).exists())tx.set(target,{email,requestedPlayerId,status:'pending',createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
   });
  }
  await login('admin');
  const {uid}=accounts.find(a=>a.role==='member');
  await runTransaction(db,async tx=>{
   const request=ref('accountRequests',uid);
   assert.equal((await tx.get(request)).data().status,'pending');
   tx.set(ref('users',uid),{playerId:'p0',createdAt:serverTimestamp()});
   tx.set(ref('playerClaims','p0'),{uid,createdAt:serverTimestamp()});
   tx.set(ref('playerProfiles','p0'),{displayName:players[0].name,preferredNumber:null,updatedAt:serverTimestamp()});
   tx.update(request,{status:'approved',updatedAt:serverTimestamp()});
  });
  console.log('linked and pending');
 } else {
  await getDocFromServer(ref('accountRequests',accounts.find(a=>a.role==='request').uid));
  const member=await login('member');
  assert.equal((await getDocFromServer(ref('users',member.uid))).data().playerId,'p0');
  await assert.rejects(getDocFromServer(ref('accountRequests',accounts.find(a=>a.role==='request').uid)),e=>e.code==='permission-denied');
  await login('request');
  assert((await getDocFromServer(ref('logs',logs[0].id))).exists());
  console.log('3 logins, linked member, private admin controls verified');
 }
}finally{await terminate(db)}
