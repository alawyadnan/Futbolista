import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as engine from '../community-engine.js';
import * as accountUx from '../account-ux.js';
import { translate } from '../i18n.js';

// Execute the actual renderer with inert DOM/Firebase adapters. No network,
// accounts, emails, Firestore writes or emulator fixtures are needed.
function harness(language = 'ar') {
  const listeners = {}, snapshots = new Map(), nodes = new Map();
  let writes = 0;
  const node = id => {
    if (nodes.has(id)) return nodes.get(id);
    const element = {
      innerHTML:'',textContent:'',type:'password',dataset:{},hidden:false,
      classList:{toggle(){},contains(){return false;}},
      querySelector(){return {insertAdjacentHTML(_position,html){element.innerHTML += html;}};},
      querySelectorAll(){return [];},replaceChildren(){this.innerHTML='';},
      setAttribute(key,value){this[key]=value;},focus(){}
    };
    nodes.set(id,element); return element;
  };
  const document = {
    documentElement:{lang:language},hidden:false,getElementById:node,
    querySelectorAll:()=>[],addEventListener:(type,fn)=>{(listeners[type] ||= []).push(fn);}
  };
  const write = async () => { writes++; throw new Error('Unexpected write in renderer'); };
  const source = readFileSync(new URL('../community.js',import.meta.url),'utf8')
    .replace(/^import .*;\n/gm,'').replace('export function createCommunity','function createCommunity');
  const create = runInNewContext(source+'\ncreateCommunity;',{
    ...engine,...accountUx,document,
    renderWithFormDraft:(_root,render)=>render(),
    collection:(_db,...parts)=>parts.join('/'),doc:(_db,...parts)=>parts.join('/'),
    query:(ref)=>ref,where(){},orderBy(){},limit(){},
    onSnapshot:(path,options,next)=>{snapshots.set(path,typeof options === 'function' ? options : next);return ()=>snapshots.delete(path);},
    getDoc:write,getDocsFromServer:write,setDoc:write,updateDoc:write,runTransaction:write,
    createUserWithEmailAndPassword:write,signInWithEmailAndPassword:write,
    signOut:write,sendPasswordResetEmail:write,sendEmailVerification:write,
    reload:write,serverTimestamp:write,
    setInterval:()=>1,clearInterval(){},setTimeout:()=>1,clearTimeout(){}
  });
  const app = create({
    db:{},auth:{},getPlayers:()=>[{id:'p',name:'Ali'}],getModel:()=>({}),isDataReady:()=>true,
    t:(key,vars)=>translate(language,key,vars),esc:value=>String(value).replace(/[&<>"']/g,character=>`&#${character.charCodeAt(0)};`),
    notify(){},openProfile(){},onProfilesChanged(){},showAccount(){}
  });
  function login({verified=true,status='',linked=false,admin=false,deletionReady=true}={}) {
    app.onAuth({uid:'local-render-test',email:'render@example.test',emailVerified:verified},admin);
    snapshots.get('users/local-render-test')?.({exists:()=>linked,data:()=>({playerId:'p'})});
    snapshots.get('accountRequests/local-render-test')?.({exists:()=>!!status,data:()=>({status,requestedPlayerId:'p'})});
    if (deletionReady) snapshots.get('deletionRequests/local-render-test')?.({exists:()=>false});
  }
  function click(action) {
    const trigger = {dataset:{communityAction:action},setAttribute(key,value){this[key]=value;}};
    for (const fn of listeners.click || []) fn({target:{closest:selector=>selector==='[data-community-action]' ? trigger : null}});
    return trigger;
  }
  return {app,login,click,node,snapshots,html:()=>node('accountContent').innerHTML,writes:()=>writes};
}

test('actual verification screen includes spam advice and three accessible steps', () => {
  const h = harness(); h.login({verified:false});
  assert.match(h.html(),/Spam/);
  assert.equal((h.html().match(/aria-current="step"/g)||[]).length,1);
  assert.match(h.html(),/data-community-action="refresh-account"/);
  assert.doesNotMatch(h.html(),/id="linkPlayerForm"|id="profileEditForm"/);
  assert.equal(h.writes(),0);
});
test('pending request hides editing until requested and can be cancelled without a write', () => {
  const h = harness(); h.login({status:'pending'});
  assert.match(h.html(),/account-requested/);
  assert.doesNotMatch(h.html(),/id="linkPlayerForm"/);
  h.click('edit-request'); assert.match(h.html(),/id="linkPlayerForm"/);
  h.click('cancel-request-edit'); assert.doesNotMatch(h.html(),/id="linkPlayerForm"/);
  assert.equal(h.writes(),0);
});
test('rejected request offers correction and does not present account deletion', () => {
  const h = harness('en'); h.login({status:'rejected'});
  assert.match(h.html(),/Your account is still active/);
  assert.match(h.html(),/id="linkPlayerForm"/);
  assert.equal(h.writes(),0);
});
test('linked profile and admin account preserve their separate screens', () => {
  const h = harness(); h.login({linked:true});
  assert.match(h.html(),/id="profileEditForm"/);
  assert.doesNotMatch(h.html(),/account-journey/);
  h.login({admin:true});
  assert.doesNotMatch(h.html(),/id="profileEditForm"|id="linkPlayerForm"/);
  assert.equal(h.writes(),0);
});

test('actual account renderer retains the compact icon when login and player-link state change', () => {
  const h = harness();
  const button = h.node('btnAccount'), label = { textContent: '' };
  button.textContent = 'SVG sentinel'; button.querySelector = () => label;
  h.app.onAuth(null, false);
  assert.equal(label.textContent, translate('ar', 'account'));
  h.login({ linked: true });
  assert.equal(label.textContent, translate('ar', 'myProfile'));
  assert.equal(button['aria-label'], translate('ar', 'myProfile'));
  assert.equal(button.textContent, 'SVG sentinel');
  assert.equal(h.writes(), 0);
});
test('password visibility is accessible and resets when changing authentication mode', () => {
  const h = harness('en'); h.app.onAuth(null,false);
  const trigger = h.click('toggle-password');
  assert.equal(h.node('accountPassword').type,'text');
  assert.equal(trigger['aria-pressed'],'true');
  h.click('signup-mode');
  assert.match(h.html(),/id="accountPassword"[^>]+type="password"/);
  assert.match(h.html(),/autocomplete="new-password"/);
  assert.equal(h.writes(),0);
});
test('deletion request is available to unverified accounts only after status loads', () => {
  const h = harness('en'); h.login({verified:false,deletionReady:false});
  assert.doesNotMatch(h.node('accountDeletion').innerHTML,/id="accountDeletionForm"/);
  h.snapshots.get('deletionRequests/local-render-test')({exists:()=>false});
  const html = h.node('accountDeletion').innerHTML;
  assert.match(html,/id="accountDeletionForm"/);
  assert.match(html,/type="checkbox"[^>]+required/);
  assert.match(html,/7 days/);
  assert.match(html,/may change past voting points/);
  assert.equal(h.writes(),0);
});
test('pending deletion shows truthful status and cannot be resubmitted from the UI', () => {
  const h = harness('ar'); h.login({linked:true});
  h.snapshots.get('deletionRequests/local-render-test')({exists:()=>true,data:()=>({status:'pending'})});
  assert.match(h.node('accountDeletion').innerHTML,/وصل طلب الحذف/);
  assert.match(h.html(),/تعديل الحساب متوقف/);
  assert.doesNotMatch(h.html(),/id="profileEditForm"|id="linkPlayerForm"/);
  assert.doesNotMatch(h.node('accountDeletion').innerHTML,/id="accountDeletionForm"/);
  const stale = h.snapshots.get('deletionRequests/local-render-test');
  h.app.onAuth(null,false); stale({exists:()=>true,data:()=>({status:'pending'})});
  assert.equal(h.node('accountDeletion').innerHTML,'');
  assert.equal(h.writes(),0);
});

test('profile changes stay unavailable until deletion status is known', () => {
  const h = harness('en'); h.login({linked:true,deletionReady:false});
  assert.doesNotMatch(h.html(),/id="profileEditForm"/);
  h.snapshots.get('deletionRequests/local-render-test')({exists:()=>false});
  assert.match(h.html(),/id="profileEditForm"/);
  assert.equal(h.writes(),0);
});

test('a pending deletion removes an eligible participant’s ballot form without changing Firestore', () => {
  const h = harness('en'); h.login({linked:true});
  const session = {date:'2026-09-22',openedAt:Date.now()-1000,candidatePlayerIds:['p','a','b','c']};
  h.snapshots.get('sessionVotes')({docs:[{id:'local-session',data:()=>session}]});
  assert.match(h.node('dashboardVoting').innerHTML,/id="ballotForm"/);
  h.snapshots.get('deletionRequests/local-render-test')({exists:()=>true,data:()=>({status:'pending'})});
  assert.doesNotMatch(h.node('dashboardVoting').innerHTML,/id="ballotForm"/);
  assert.equal(h.writes(),0);h.app.dispose();
});
