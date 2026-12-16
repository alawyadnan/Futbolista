// Generate only under the ignored staging directory. Never edit the live rules.
import {readFileSync, writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const accounts=JSON.parse(readFileSync('.firebase/test-logins.json'));
const admin=accounts.find(a=>a.role==='admin');
assert.equal(admin.email,'admin@futbolista.example');
assert(accounts.length===3 && accounts.every(a=>/^[a-zA-Z0-9_-]+$/.test(a.uid)));
const source=readFileSync('firestore.rules','utf8');
const staging=source.replace('return request.auth != null;',
  'return request.auth != null && request.auth.uid in '+JSON.stringify(accounts.map(a=>a.uid))+';')
  .replace("request.auth.token.email == 'admin@ftbll.live'",
  "request.auth.uid == '"+admin.uid+"' && request.auth.token.email_verified == true && request.auth.token.email == '"+admin.email+"'");
assert(!staging.includes('admin@ftbll.live') && staging.includes('request.auth.uid in ') && staging.includes(admin.email));
writeFileSync('.firebase/staging.rules',staging);
writeFileSync('.firebase/firebase.staging.json',JSON.stringify({firestore:{rules:'staging.rules'}}));
