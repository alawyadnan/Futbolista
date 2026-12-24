import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, deleteField, writeBatch, serverTimestamp, Timestamp } from 'firebase/firestore';

if (process.env.FUTBOLISTA_ALLOW_EMULATOR_WRITES !== '1') throw new Error('This suite writes disposable emulator data. Explicit approval and FUTBOLISTA_ALLOW_EMULATOR_WRITES=1 are required. Use npm test for no-write tests.');
if (!/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '')) throw new Error('Rules tests require the loopback emulator. Production is forbidden.');
let env;
const adminToken = {email:'admin@ftbll.live',email_verified:false};
const dbFor = (uid, verified=true) => env.authenticatedContext(uid,{email:`${uid}@example.test`,email_verified:verified}).firestore();
const adminDb = () => env.authenticatedContext('admin',adminToken).firestore();
const guestDb = () => env.unauthenticatedContext().firestore();

test('only the administrator can create, correct or delete assisted entries',async()=>{
  const data={date:'2027-01-01',playerId:'a',goals:2,assistIds:['b',null],result:'win',side:'A'};
  for(const db of [guestDb(),dbFor('member')]) await assertFails(setDoc(doc(db,'logs','new'),data));
  const ref=doc(adminDb(),'logs','goals');
  await assertSucceeds(setDoc(ref,data));
  for(const db of [guestDb(),dbFor('member')]){
    await assertFails(updateDoc(doc(db,'logs','goals'),{assistIds:['c',null]}));
    await assertFails(deleteDoc(doc(db,'logs','goals')));
  }
  await assertSucceeds(updateDoc(ref,{assistIds:[null,'c']}));
  await assertSucceeds(deleteDoc(ref));
});
const requestData = (uid,pid) => ({requestedPlayerId:pid,email:`${uid}@example.test`,status:'pending',createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
const profileData = () => ({displayName:'Player A',preferredNumber:9,updatedAt:serverTimestamp()});
const ballotData = (pid='a') => ({voterPlayerId:pid,firstPlayerId:'b',secondPlayerId:'c',thirdPlayerId:'d',submittedAt:serverTimestamp(),updatedAt:serverTimestamp()});
const sessionData = (openedAt=serverTimestamp()) => ({matchKey:'2026-09-06',date:'2026-09-06',candidatePlayerIds:['a','b','c','d'],openedAt});
// These helpers only run after the explicit opt-in above. They MUST NOT be used
// during a no-write QA run. Legacy fixtures deliberately omit firstEntryId.
async function openWithEntry(id, {db=adminDb(), session={}, entry={}, saveEntry=true}={}) {
  const firstEntryId=`first-${id}`;
  const batch=writeBatch(db);
  if (saveEntry) batch.set(doc(db,'logs',firstEntryId),{playerId:'a',date:'2026-09-06',goals:2,result:'win',side:'A',ownGoal:false,createdAt:Date.now(),...entry});
  batch.set(doc(db,'sessionVotes',id),{...sessionData(),candidatePlayerIds:['a'],firstEntryId,...session});
  return batch.commit();
}
async function seed(fn) { await env.withSecurityRulesDisabled(context=>fn(context.firestore())); }
async function seedSession(id='open', age=0) { await seed(db=>setDoc(doc(db,'sessionVotes',id),sessionData(Timestamp.fromMillis(Date.now()-age)))); }
async function seedLink(uid='alice',pid='a') { await seed(async db=>{await setDoc(doc(db,'users',uid),{playerId:pid,createdAt:Timestamp.now()}); await setDoc(doc(db,'playerClaims',pid),{uid,createdAt:Timestamp.now()}); await setDoc(doc(db,'playerProfiles',pid),profileData());}); }
async function approval(uid,pid,db=adminDb()) {
  const batch=writeBatch(db);
  batch.set(doc(db,'users',uid),{playerId:pid,createdAt:serverTimestamp()});
  batch.set(doc(db,'playerClaims',pid),{uid,createdAt:serverTimestamp()});
  batch.set(doc(db,'playerProfiles',pid),profileData());
  batch.update(doc(db,'accountRequests',uid),{status:'approved',updatedAt:serverTimestamp()});
  return batch.commit();
}
before(async()=>{env=await initializeTestEnvironment({projectId:'demo-futbolista',firestore:{rules:readFileSync(new URL('../firestore.rules',import.meta.url),'utf8')}});});
beforeEach(async()=>{await env.clearFirestore(); await seed(async db=>{for(const id of ['a','b','c','d','e']) await setDoc(doc(db,'players',id),{name:`Player ${id}`});});});
after(async()=>{await env?.cleanup();});

const deletionData = uid => ({email:`${uid}@example.test`,status:'pending',createdAt:serverTimestamp()});

test('linked verified owners can set and clear only their own bounded image photo',async()=>{
  await seedLink(); const ref=doc(dbFor('alice'),'players','a');
  for(const mime of ['png','jpeg','webp']) {
    const photo=`data:image/${mime};base64,QUJDRA==`;
    await assertSucceeds(updateDoc(ref,{photo}));
    assert.equal((await getDoc(doc(guestDb(),'players','a'))).data().photo,photo);
    assert.equal((await getDoc(ref)).data().name,'Player a');
  }
  await assertSucceeds(updateDoc(ref,{photo:deleteField()}));
  assert.equal(Object.hasOwn((await getDoc(ref)).data(),'photo'),false);
});
test('photos cannot grant guests, foreign or unverified users any football write access',async()=>{
  await seedLink(); const photo='data:image/jpeg;base64,QUJDRA==';
  for(const db of [guestDb(),dbFor('bob'),dbFor('alice',false)]) {
    await assertFails(updateDoc(doc(db,'players','a'),{photo}));
  }
  const db=dbFor('alice'),ref=doc(db,'players','a');
  await assertFails(updateDoc(doc(db,'players','b'),{photo}));
  for(const extra of [{name:'Forged'},{goals:100},{wins:100},{admin:true}]) {
    await assertFails(updateDoc(ref,{photo,...extra}));
  }
  await assertFails(setDoc(doc(db,'players','new'),{name:'New',photo}));
  await assertFails(deleteDoc(ref));
});
test('photo validation rejects SVG, URLs, malformed base64 and oversize payloads',async()=>{
  await seedLink(); const ref=doc(dbFor('alice'),'players','a');
  for(const photo of ['',null,12,'https://example.test/a.png','data:image/svg+xml;base64,QUJDRA==',
    'data:image/jpeg;base64,','data:image/jpeg;base64,QUJDRA==\"bad',
    'data:image/jpeg;base64,'+'A'.repeat(120000)]) {
    await assertFails(updateDoc(ref,{photo}));
  }
});
test('pending account deletion revokes photo editing without changing player data',async()=>{
  await seedLink(); const db=dbFor('alice');
  await setDoc(doc(db,'deletionRequests','alice'),deletionData('alice'));
  await assertFails(updateDoc(doc(db,'players','a'),{photo:'data:image/jpeg;base64,QUJDRA=='}));
  assert.deepEqual((await getDoc(doc(guestDb(),'players','a'))).data(),{name:'Player a'});
});

async function seedApprovedLink() {
  await seedLink();
  await seed(db=>setDoc(doc(db,'accountRequests','alice'),{...requestData('alice','a'),status:'approved'}));
}
function unlinkBatch(db) {
  const batch=writeBatch(db);
  batch.delete(doc(db,'users','alice')); batch.delete(doc(db,'playerClaims','a'));
  batch.delete(doc(db,'accountRequests','alice'));
  return batch;
}
test('unlink rejects non-admin callers and rejects partial removal of either uniqueness lock',async()=>{
  await seedApprovedLink();
  await assertFails(unlinkBatch(dbFor('alice')).commit());
  await assertFails(unlinkBatch(guestDb()).commit());
  for(const [collectionName,id] of [['users','alice'],['playerClaims','a'],['accountRequests','alice']]) {
    await assertFails(deleteDoc(doc(adminDb(),collectionName,id)));
  }
  assert.equal((await getDoc(doc(adminDb(),'users','alice'))).data().playerId,'a');
});
test('atomic admin unlink preserves player names, profiles, match records and closed ballots',async()=>{
  await seedApprovedLink(); await seedSession('closed',25*3600000);
  await seed(async db=>{
    await setDoc(doc(db,'logs','preserved'),{playerId:'a',date:'2026-09-06',goals:3,result:'win',side:'A'});
    await setDoc(doc(db,'sessionVotes','closed','ballots','alice'),ballotData());
  });
  const db=adminDb(),before={};
  for(const path of ['players/a','playerProfiles/a','logs/preserved','sessionVotes/closed/ballots/alice']) {
    before[path]=(await getDoc(doc(db,path))).data();
  }
  await assertSucceeds(unlinkBatch(db).commit());
  for(const path of ['users/alice','playerClaims/a','accountRequests/alice']) {
    assert.equal((await getDoc(doc(db,path))).exists(),false);
  }
  for(const [path,data] of Object.entries(before)) assert.deepEqual((await getDoc(doc(db,path))).data(),data);
  await assertFails(updateDoc(doc(dbFor('alice'),'players','a'),{photo:'data:image/jpeg;base64,QUJDRA=='}));
  await assertSucceeds(setDoc(doc(dbFor('alice'),'accountRequests','alice'),requestData('alice','a')));
});
test('full account lists remain private to the administrator',async()=>{
  await seedApprovedLink();
  for(const name of ['accountRequests','users','playerClaims']) {
    await assertSucceeds(getDocs(collection(adminDb(),name)));
    await assertFails(getDocs(collection(dbFor('alice'),name)));
    await assertFails(getDocs(collection(guestDb(),name)));
  }
});
test('authenticated unverified account may request deletion but no one may forge, overwrite or complete it',async()=>{
  const db=dbFor('alice',false),ref=doc(db,'deletionRequests','alice');
  await assertFails(setDoc(doc(guestDb(),'deletionRequests','alice'),deletionData('alice')));
  await assertFails(setDoc(doc(db,'deletionRequests','bob'),deletionData('alice')));
  await assertFails(setDoc(ref,{...deletionData('alice'),email:'other@example.test'}));
  await assertFails(setDoc(ref,{...deletionData('alice'),status:'completed'}));
  await assertFails(setDoc(ref,{...deletionData('alice'),admin:true}));
  await assertSucceeds(setDoc(ref,deletionData('alice')));
  await assertSucceeds(getDoc(ref));
  await assertSucceeds(getDocs(collection(adminDb(),'deletionRequests')));
  await assertFails(getDoc(doc(dbFor('bob'),'deletionRequests','alice')));
  await assertFails(getDocs(collection(db,'deletionRequests')));
  await assertFails(getDocs(collection(guestDb(),'deletionRequests')));
  await assertFails(setDoc(ref,deletionData('alice')));
  await assertFails(updateDoc(doc(adminDb(),'deletionRequests','alice'),{status:'completed'}));
  await assertFails(deleteDoc(ref));
  await assertFails(deleteDoc(doc(adminDb(),'deletionRequests','alice')));
});
test('pending deletion blocks new profile changes, ballots and account-link approval without modifying football data',async()=>{
  await seedLink(); await seedSession(); const db=dbFor('alice');
  await assertSucceeds(setDoc(doc(db,'deletionRequests','alice'),deletionData('alice')));
  await assertFails(updateDoc(doc(db,'playerProfiles','a'),profileData()));
  await assertFails(setDoc(doc(db,'sessionVotes','open','ballots','alice'),ballotData()));
  await setDoc(doc(dbFor('bob'),'accountRequests','bob'),requestData('bob','b'));
  await setDoc(doc(dbFor('bob'),'deletionRequests','bob'),deletionData('bob'));
  await assertFails(approval('bob','b'));
  await assertFails(setDoc(doc(dbFor('bob'),'accountRequests','bob'),requestData('bob','c')));
  assert.equal((await getDoc(doc(guestDb(),'players','a'))).data().name,'Player a');
  assert.equal((await getDoc(doc(adminDb(),'users','alice'))).data().playerId,'a');
});

test('trend moderation is public-read but strictly admin-write and presentation-only',async()=>{
  const data={playerId:'a',type:'wins',startMatchKey:'2026-08-01',hidden:true,updatedAt:serverTimestamp()};
  await assertSucceeds(setDoc(doc(adminDb(),'trendVisibility','trend'),data));
  await assertSucceeds(getDocs(collection(guestDb(),'trendVisibility')));
  await assertFails(setDoc(doc(dbFor('alice'),'trendVisibility','fake'),data));
  await assertFails(setDoc(doc(guestDb(),'trendVisibility','fake'),data));
  await assertSucceeds(updateDoc(doc(adminDb(),'trendVisibility','trend'),{hidden:false,updatedAt:serverTimestamp()}));
  assert.equal((await getDoc(doc(guestDb(),'players','a'))).data().name,'Player a');
});
test('trend rules reject invented players, arbitrary fields, types and deletion',async()=>{
  const ref=doc(adminDb(),'trendVisibility','trend');
  const data={playerId:'a',type:'wins',startMatchKey:'2026-08-01',hidden:true,updatedAt:serverTimestamp()};
  for(const change of [{playerId:'missing'},{type:'admin'},{points:100},{hidden:'yes'},{startMatchKey:''}]) await assertFails(setDoc(ref,{...data,...change}));
  await assertSucceeds(setDoc(ref,data)); await assertFails(deleteDoc(ref));
});
test('a valid atomic vote creates one private, choice-free receipt',async()=>{
  await seedSession(); await seedLink(); const db=dbFor('alice');
  const batch=writeBatch(db);
  batch.set(doc(db,'sessionVotes','open','ballots','alice'),ballotData());
  batch.set(doc(db,'sessionVotes','open','receipts','alice'),{updatedAt:serverTimestamp()});
  await assertSucceeds(batch.commit());
  assert.equal((await assertSucceeds(getDocs(collection(adminDb(),'sessionVotes','open','receipts')))).size,1);
  await assertFails(getDocs(collection(adminDb(),'sessionVotes','open','ballots')));
  await assertFails(getDocs(collection(guestDb(),'sessionVotes','open','receipts')));
  await assertFails(getDocs(collection(db,'sessionVotes','open','receipts')));
});
test('receipt alone, foreign UID, extra choices and closed-session writes are denied',async()=>{
  await seedSession(); await seedLink(); const db=dbFor('alice');
  await assertFails(setDoc(doc(db,'sessionVotes','open','receipts','alice'),{updatedAt:serverTimestamp()}));
  const batch=writeBatch(db); batch.set(doc(db,'sessionVotes','open','ballots','alice'),ballotData());
  batch.set(doc(db,'sessionVotes','open','receipts','bob'),{updatedAt:serverTimestamp()});
  await assertFails(batch.commit());
  const extra=writeBatch(db); extra.set(doc(db,'sessionVotes','open','ballots','alice'),ballotData());
  extra.set(doc(db,'sessionVotes','open','receipts','alice'),{updatedAt:serverTimestamp(),firstPlayerId:'b'});
  await assertFails(extra.commit());
  await seedSession('closed',25*3600000);
  await assertFails(setDoc(doc(db,'sessionVotes','closed','receipts','alice'),{updatedAt:serverTimestamp()}));
});
test('legacy votes without receipts remain valid and all ballot privacy rules remain enforced',async()=>{
  await seedSession(); await seedLink();
  await assertSucceeds(setDoc(doc(dbFor('alice'),'sessionVotes','open','ballots','alice'),ballotData()));
  await assertFails(getDoc(doc(adminDb(),'sessionVotes','open','ballots','alice')));
  assert.equal((await getDocs(collection(adminDb(),'sessionVotes','open','receipts'))).size,0);
});
test('updating a vote also updates its receipt without increasing the voter count',async()=>{
  await seedSession();await seedLink();const db=dbFor('alice');
  for(let attempt=0;attempt<2;attempt++){
    const old=await getDoc(doc(db,'sessionVotes','open','ballots','alice'));
    const batch=writeBatch(db);const value=ballotData();
    if(old.exists())value.submittedAt=old.data().submittedAt;
    if(attempt){value.firstPlayerId='c';value.secondPlayerId='b';}
    batch.set(doc(db,'sessionVotes','open','ballots','alice'),value);
    batch.set(doc(db,'sessionVotes','open','receipts','alice'),{updatedAt:serverTimestamp()});
    await assertSucceeds(batch.commit());
  }
  assert.equal((await getDocs(collection(adminDb(),'sessionVotes','open','receipts'))).size,1);
});

test('public football reads stay available, guests cannot write or delete',async()=>{const db=guestDb();await assertSucceeds(getDocs(collection(db,'players')));await assertSucceeds(getDocs(collection(db,'logs')));await assertFails(setDoc(doc(db,'logs','bad'),{}));await assertFails(deleteDoc(doc(db,'players','a')));});
test('normal authenticated users cannot write any football/statistics path',async()=>{const db=dbFor('alice');for(const name of ['players','logs','matches','statistics','settings'])await assertFails(setDoc(doc(db,name,'a'),{goals:100}));});
test('legacy email administrator retains football CRUD even if unverified',async()=>{const db=adminDb();await assertSucceeds(setDoc(doc(db,'logs','entry'),{goals:2}));await assertSucceeds(updateDoc(doc(db,'players','a'),{name:'Updated'}));await assertSucceeds(deleteDoc(doc(db,'logs','entry')));});
test('verified users request an existing player, not absent or another UID',async()=>{const db=dbFor('alice');await assertSucceeds(setDoc(doc(db,'accountRequests','alice'),requestData('alice','a')));await assertFails(setDoc(doc(db,'accountRequests','bob'),requestData('alice','b')));await assertFails(updateDoc(doc(db,'accountRequests','alice'),{requestedPlayerId:'missing',updatedAt:serverTimestamp()}));await assertFails(setDoc(doc(dbFor('bob',false),'accountRequests','bob'),requestData('bob','b')));});
test('normal users cannot self approve, forge email or add privileged fields',async()=>{const db=dbFor('alice');await setDoc(doc(db,'accountRequests','alice'),requestData('alice','a'));await assertFails(updateDoc(doc(db,'accountRequests','alice'),{status:'approved',updatedAt:serverTimestamp()}));await assertFails(updateDoc(doc(db,'accountRequests','alice'),{email:'admin@ftbll.live',updatedAt:serverTimestamp()}));await assertFails(updateDoc(doc(db,'accountRequests','alice'),{admin:true,updatedAt:serverTimestamp()}));});
test('private account requests/users are not public or readable by other users',async()=>{await setDoc(doc(dbFor('alice'),'accountRequests','alice'),requestData('alice','a'));await assertFails(getDoc(doc(guestDb(),'accountRequests','alice')));await assertFails(getDoc(doc(dbFor('bob'),'accountRequests','alice')));await assertFails(getDocs(collection(dbFor('alice'),'accountRequests')));await assertSucceeds(getDoc(doc(dbFor('alice'),'users','alice')));});
test('admin approval atomically links exactly one account and player',async()=>{await setDoc(doc(dbFor('alice'),'accountRequests','alice'),requestData('alice','a'));await assertSucceeds(approval('alice','a'));assert.equal((await getDoc(doc(dbFor('alice'),'users','alice'))).data().playerId,'a');await assertFails(updateDoc(doc(adminDb(),'users','alice'),{playerId:'b'}));});
test('admin cannot approve without reciprocal locks or target a different player',async()=>{await setDoc(doc(dbFor('alice'),'accountRequests','alice'),requestData('alice','a'));await assertFails(updateDoc(doc(adminDb(),'accountRequests','alice'),{status:'approved',updatedAt:serverTimestamp()}));await assertFails(approval('alice','b'));});
test('second account cannot claim a linked player; same account cannot claim two players',async()=>{await setDoc(doc(dbFor('alice'),'accountRequests','alice'),requestData('alice','a'));await approval('alice','a');await setDoc(doc(dbFor('bob'),'accountRequests','bob'),requestData('bob','a'));await assertFails(approval('bob','a'));await assertFails(updateDoc(doc(dbFor('alice'),'accountRequests','alice'),{status:'pending',requestedPlayerId:'b',updatedAt:serverTimestamp()}));});
test('rejected requests may be resubmitted but only admin may reject',async()=>{const db=dbFor('alice');await setDoc(doc(db,'accountRequests','alice'),requestData('alice','a'));await assertFails(updateDoc(doc(db,'accountRequests','alice'),{status:'rejected',updatedAt:serverTimestamp()}));await assertSucceeds(updateDoc(doc(adminDb(),'accountRequests','alice'),{status:'rejected',updatedAt:serverTimestamp()}));await assertSucceeds(updateDoc(doc(db,'accountRequests','alice'),{status:'pending',requestedPlayerId:'b',updatedAt:serverTimestamp()}));});
test('linked owner changes only safe presentation fields, not playerId/stats/another profile',async()=>{await seedLink();await seedLink('bob','b');const db=dbFor('alice');await assertSucceeds(updateDoc(doc(db,'playerProfiles','a'),{displayName:'أحمد',preferredNumber:0,updatedAt:serverTimestamp()}));await assertFails(updateDoc(doc(db,'playerProfiles','a'),{playerId:'b',updatedAt:serverTimestamp()}));await assertFails(updateDoc(doc(db,'playerProfiles','a'),{goals:99,updatedAt:serverTimestamp()}));await assertFails(updateDoc(doc(db,'users','alice'),{playerId:'b'}));await assertFails(updateDoc(doc(db,'playerProfiles','b'),{displayName:'Stolen',updatedAt:serverTimestamp()}));});
test('profile validation rejects blank, markup, long names and invalid numbers',async()=>{await seedLink();const ref=doc(dbFor('alice'),'playerProfiles','a');for(const displayName of ['', '   ', ' leading','trailing ','<script>','x'.repeat(41)])await assertFails(updateDoc(ref,{displayName,updatedAt:serverTimestamp()}));for(const preferredNumber of [-1,100,2.5,'9'])await assertFails(updateDoc(ref,{preferredNumber,updatedAt:serverTimestamp()}));await assertSucceeds(updateDoc(ref,{preferredNumber:null,updatedAt:serverTimestamp()}));});
test('direct profile writes reject Unicode controls, bidi overrides and invisible whitespace names',async()=>{
  await seedLink();
  const ref=doc(dbFor('alice'),'playerProfiles','a');
  for(const displayName of ['\u0085bad','\u202Ebad','A\u200F','\u061CBad','\u2066Bad\u2069','\u00A0','\u2002name','name\u00A0']) {
    await assert.rejects(updateDoc(ref,{displayName,updatedAt:serverTimestamp()}),{code:'permission-denied'},`Reject codepoints: ${[...displayName].map(c=>c.codePointAt(0).toString(16)).join(' ')}`);
  }
  await assertSucceeds(updateDoc(ref,{displayName:'يوسف محمد',updatedAt:serverTimestamp()}));
});
test('admin starts server-timed voting atomically with the first entry, never reopens it',async()=>{
  await assertFails(openWithEntry('unapproved',{db:dbFor('alice')}));
  await assertSucceeds(openWithEntry('automatic'));
  const ref=doc(adminDb(),'sessionVotes','automatic');
  const initial=(await getDoc(ref)).data();
  assert.ok(initial.openedAt instanceof Timestamp);
  assert.deepEqual(initial.candidatePlayerIds,['a']);
  await assertFails(updateDoc(ref,{openedAt:Timestamp.fromMillis(initial.openedAt.toMillis()+1000)}));
  await assertFails(deleteDoc(ref));
  await assertFails(openWithEntry('fake-time',{session:{openedAt:Timestamp.fromMillis(1)}}));
});
test('opening requires a new same-commit log, not a missing or previously saved entry',async()=>{
  await assertFails(openWithEntry('missing',{saveEntry:false}));
  await setDoc(doc(adminDb(),'logs','first-existing'),{playerId:'a',date:'2026-09-06'});
  await assertFails(openWithEntry('existing',{saveEntry:false}));
  await assertFails(setDoc(doc(adminDb(),'sessionVotes','legacy-create'),sessionData()));
});
test('opening candidate, match key and date must match the first log, including matchId',async()=>{
  await assertFails(openWithEntry('wrong-player',{session:{candidatePlayerIds:['b']}}));
  await assertFails(openWithEntry('wrong-date',{session:{date:'2026-09-07'}}));
  await assertFails(openWithEntry('wrong-key',{session:{matchKey:'other'}}));
  await assertSucceeds(openWithEntry('match-id',{entry:{matchId:'round/أ'},session:{matchKey:'round/أ'}}));
});
test('invalid opening candidates and client closing times are rejected',async()=>{
  for (const [id,session] of [
    ['empty',{candidatePlayerIds:[]}],['multiple',{candidatePlayerIds:['a','b']}],
    ['duplicate',{candidatePlayerIds:['a','a']}],['extra',{closesAt:serverTimestamp()}]
  ]) await assertFails(openWithEntry(id,{session}));
});
test('admin appends candidates before deadline without changing timing or deleting choices',async()=>{
  await openWithEntry('append');
  const ref=doc(adminDb(),'sessionVotes','append');
  const openedAt=(await getDoc(ref)).data().openedAt;
  await assertSucceeds(updateDoc(ref,{candidatePlayerIds:['a','b','c','d']}));
  assert.ok((await getDoc(ref)).data().openedAt.isEqual(openedAt));
  await assertFails(updateDoc(ref,{candidatePlayerIds:['b','c','d']}));
  await assertFails(updateDoc(ref,{candidatePlayerIds:['a','b','c','d','d']}));
  await assertFails(updateDoc(ref,{candidatePlayerIds:Array.from({length:101},(_,i)=>i===0?'a':`p${i}`)}));
  await assertFails(updateDoc(ref,{matchKey:'another'}));
  await assertFails(updateDoc(ref,{firstEntryId:'replacement'}));
  await assertFails(updateDoc(doc(dbFor('alice'),'sessionVotes','append'),{candidatePlayerIds:['a','b','c','d','e']}));
});
test('legacy session candidates can append while open but not at/after deadline',async()=>{
  await seedSession('legacy');
  await assertSucceeds(updateDoc(doc(adminDb(),'sessionVotes','legacy'),{candidatePlayerIds:['a','b','c','d','e']}));
  await seedSession('closed',24*60*60*1000);
  await assertFails(updateDoc(doc(adminDb(),'sessionVotes','closed'),{candidatePlayerIds:['a','b','c','d','e']}));
});
test('clock starts at first entry, but ballots wait for at least four recorded candidates',async()=>{
  await openWithEntry('building');
  await seedLink('alice','e');
  const ref=doc(adminDb(),'sessionVotes','building');
  await updateDoc(ref,{candidatePlayerIds:['a','b','c']});
  const ballot={...ballotData('e'),firstPlayerId:'a',secondPlayerId:'b',thirdPlayerId:'c'};
  const ballotRef=doc(dbFor('alice'),'sessionVotes','building','ballots','alice');
  await assertFails(setDoc(ballotRef,ballot));
  await updateDoc(ref,{candidatePlayerIds:['a','b','c','e']});
  await assertSucceeds(setDoc(ballotRef,ballot));
});
test('linked non-participants cannot create OR update a ballot, even with three valid choices',async()=>{
  await seedSession(); await seedLink('alice','e');
  const ref=doc(dbFor('alice'),'sessionVotes','open','ballots','alice');
  await assertFails(setDoc(ref,ballotData('e')));
  await seed(db=>setDoc(doc(db,'sessionVotes','open','ballots','alice'),ballotData('e')));
  await assertFails(updateDoc(ref,{firstPlayerId:'c',secondPlayerId:'b',updatedAt:serverTimestamp()}));
});
test('attendance on one date never authorizes voting for another workout',async()=>{
  await seedLink(); await seedSession('attended');
  await seed(db=>setDoc(doc(db,'sessionVotes','not-attended'),{...sessionData(),date:'2026-09-07',matchKey:'2026-09-07',candidatePlayerIds:['b','c','d','e']}));
  await assertSucceeds(setDoc(doc(dbFor('alice'),'sessionVotes','attended','ballots','alice'),ballotData()));
  await assertFails(setDoc(doc(dbFor('alice'),'sessionVotes','not-attended','ballots','alice'),ballotData()));
});
test('an absent player becomes eligible only after admin records them in that session',async()=>{
  await seedSession(); await seedLink('alice','e');
  const ref=doc(dbFor('alice'),'sessionVotes','open','ballots','alice');
  await assertFails(setDoc(ref,ballotData('e')));
  await assertSucceeds(updateDoc(doc(adminDb(),'sessionVotes','open'),{candidatePlayerIds:['a','b','c','d','e']}));
  await assertSucceeds(setDoc(ref,ballotData('e')));
});
test('guest, unapproved and unverified users cannot vote',async()=>{await seedSession();await assertFails(setDoc(doc(guestDb(),'sessionVotes','open','ballots','guest'),ballotData()));await assertFails(setDoc(doc(dbFor('alice'),'sessionVotes','open','ballots','alice'),ballotData()));await seedLink();await assertFails(setDoc(doc(dbFor('alice',false),'sessionVotes','open','ballots','alice'),ballotData()));});
test('one UID owns one ballot; voter cannot impersonate another account or player',async()=>{await seedSession();await seedLink();const db=dbFor('alice');await assertSucceeds(setDoc(doc(db,'sessionVotes','open','ballots','alice'),ballotData()));await assertFails(setDoc(doc(db,'sessionVotes','open','ballots','other-id'),ballotData()));await assertFails(updateDoc(doc(db,'sessionVotes','open','ballots','alice'),{voterPlayerId:'b',updatedAt:serverTimestamp()}));});
test('duplicate choices, self votes, absentees, arbitrary points and fields are denied',async()=>{await seedSession();await seedLink();const ref=doc(dbFor('alice'),'sessionVotes','open','ballots','alice');for(const change of [{secondPlayerId:'b'},{firstPlayerId:'a'},{firstPlayerId:'e'},{points:999},{admin:true},{firstPlayerId:99}])await assertFails(setDoc(ref,{...ballotData(),...change}));});
test('ballot can be reordered before closing while retaining original submittedAt',async()=>{await seedSession();await seedLink();const ref=doc(dbFor('alice'),'sessionVotes','open','ballots','alice');await setDoc(ref,ballotData());await assertSucceeds(updateDoc(ref,{firstPlayerId:'c',secondPlayerId:'b',updatedAt:serverTimestamp()}));await assertFails(updateDoc(ref,{submittedAt:Timestamp.fromMillis(1),updatedAt:serverTimestamp()}));await assertFails(deleteDoc(ref));});
test('votes cannot be submitted before opening or at/after 24-hour deadline',async()=>{await seedLink();await seedSession('future',-60000);await seedSession('closed',24*60*60*1000);for(const id of ['future','closed'])await assertFails(setDoc(doc(dbFor('alice'),'sessionVotes',id,'ballots','alice'),ballotData()));});
test('closed ballots immutable for owners AND admin, but public can verify final totals',async()=>{await seedLink();await seedSession('closed',25*60*60*1000);await seed(db=>setDoc(doc(db,'sessionVotes','closed','ballots','alice'),ballotData()));const ref=doc(dbFor('alice'),'sessionVotes','closed','ballots','alice');await assertFails(updateDoc(ref,{firstPlayerId:'c',secondPlayerId:'b',updatedAt:serverTimestamp()}));await assertFails(deleteDoc(doc(adminDb(),'sessionVotes','closed','ballots','alice')));await assertSucceeds(getDocs(collection(guestDb(),'sessionVotes','closed','ballots')));});
test('live ballots/totals hidden from public, other users AND admin; own ballot readable',async()=>{await seedSession();await seedLink();await setDoc(doc(dbFor('alice'),'sessionVotes','open','ballots','alice'),ballotData());await assertSucceeds(getDoc(doc(dbFor('alice'),'sessionVotes','open','ballots','alice')));for(const db of [guestDb(),dbFor('bob'),adminDb(),dbFor('alice')])await assertFails(getDocs(collection(db,'sessionVotes','open','ballots')));await assertFails(getDoc(doc(adminDb(),'sessionVotes','open','ballots','alice')));});
test('only the administrator can hide or unhide a player, and hidden must be boolean',async()=>{
  const ref=doc(adminDb(),'players','a');
  await assertSucceeds(updateDoc(ref,{hidden:true}));
  assert.equal((await getDoc(doc(guestDb(),'players','a'))).data().hidden,true);
  await assertSucceeds(updateDoc(ref,{hidden:deleteField()}));
  assert.equal(Object.hasOwn((await getDoc(ref)).data(),'hidden'),false);
  await assertFails(updateDoc(ref,{hidden:'yes'}));
  await assertFails(updateDoc(ref,{hidden:1}));
  await assertFails(setDoc(doc(adminDb(),'players','new'),{name:'New',hidden:'yes'}));
  for(const db of [guestDb(),dbFor('alice'),dbFor('bob')]) await assertFails(updateDoc(doc(db,'players','a'),{hidden:true}));
  await seedLink('alice','a');
  await assertFails(updateDoc(doc(dbFor('alice'),'players','a'),{hidden:true}));
  await assertFails(updateDoc(doc(dbFor('alice'),'players','a'),{hidden:true,photo:'data:image/jpeg;base64,QUJDRA=='}));
  await assertFails(setDoc(doc(dbFor('alice'),'players','new'),{name:'New',hidden:true}));
});
