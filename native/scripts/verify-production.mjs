// Offline preflight. Run after production cap copy, before archiving.
import {readFileSync as read} from 'node:fs';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('..',import.meta.url)));
const base='ios/App/App/', id='live.ftbll.futbolista', project='el-futbolistas';
const get=file=>read(file,'utf8');
const plist=key=>execFileSync('plutil',['-extract',key,'raw','-o','-',base+'GoogleService-Info.plist'],{encoding:'utf8'}).trim();
assert.equal(plist('BUNDLE_ID'),id);
assert.equal(plist('PROJECT_ID'),project);
for(const path of ['capacitor.config.json',base+'capacitor.config.json']){
  const cap=JSON.parse(get(path));
  assert.equal(cap.appId,id);
  assert(!cap.server);
}
const pbx=get('ios/App/App.xcodeproj/project.pbxproj');
assert(pbx.includes('PRODUCT_BUNDLE_IDENTIFIER = '+id+';'));
assert(pbx.includes('DEVELOPMENT_TEAM = PWC93S9KK8;'));
const source=get('../app.js');
const version=get('../index.html').match(/app\.js\?v=(\d+)/)[1];
assert.equal(JSON.parse(get('build-report.json')).release,version);
assert.equal(get('../styles.css'),get('www/styles.css'));
const bundle=get('www/app.bundle.js');
for(const token of [project,project+'.firebaseapp.com','admin@ftbll.live',source.match(/apiKey: "([^"]+)"/)[1]]){
  assert(source.includes(token) && bundle.includes(token),'Wrong Firebase environment');
}
for(const file of ['app.bundle.js','index.html','styles.css']){
  const content=get('www/'+file);
  assert.equal(content===get(base+'public/'+file),true,'Stale iOS copy: '+file);
  assert(!/futbolista-staging-pwc93|admin@futbolista\.example|stage-mark|staging\.localhost/.test(content));
}
console.log('Production preflight passed',version,id,project);
