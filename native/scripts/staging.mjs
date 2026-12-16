// Run from repository root with a new build number. Only a disposable
// checkout of the committed source is transformed. No live build fallback.
import {readFileSync as read,writeFileSync as write,mkdirSync,symlinkSync,readdirSync,unlinkSync} from 'node:fs';
import {execFileSync as run} from 'node:child_process';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';

const number=process.argv[2];
assert(/^[1-9]\d*$/.test(number));
const config=JSON.parse(read('.firebase/staging.json'));
const id='futbolista-staging-pwc93';
assert.equal(config.projectId,id);
assert.equal(config.authDomain,id+'.firebaseapp.com');
assert(config.apiKey && config.appId);
const stage=resolve('.firebase/staging-'+number);
mkdirSync(stage);
run('tar',['-x','-C',stage],{input:run('git',['archive','HEAD'],{maxBuffer:100*1024*1024})});
symlinkSync(resolve('native/node_modules'),stage+'/native/node_modules','dir');
process.chdir(stage);
const change=(path,pattern,replacement)=>{
  const original=read(path,'utf8'),result=original.replace(pattern,replacement);
  assert.notEqual(original,result,'Missing staging patch: '+path);
  write(path,result);
};
const prodKey=read('app.js','utf8').match(/apiKey: "([^"]+)"/)[1];
assert.notEqual(config.apiKey,prodKey);
change('app.js',/const firebaseConfig = \{[\s\S]*?const ADMIN_EMAIL = "[^"]+";/,
  'const firebaseConfig = '+JSON.stringify(config)+';\nconst ADMIN_EMAIL = "admin@futbolista.example";');
change('app.js',/ftbll\.live/g,'STAGING');
change('platform-utils.js',/ftbll\.live/g,'staging.invalid');
change('native/scripts/build.mjs',/el-futbolistas\.firebaseapp\.com/g,config.authDomain);
change('index.html','<span class="title">Futbolista</span>','<span class="title">STAGING</span>');
change('index.html','<body>','<body><div class="stage-mark">تجريبي · STAGING</div>');
write('styles.css',read('styles.css','utf8')+
 '\n.stage-mark{position:fixed;z-index:10000;pointer-events:none;top:env(safe-area-inset-top,0px);inset-inline:0;margin:auto;width:max-content;font:700 10px/14px system-ui;padding:0 10px;border-radius:0 0 8px 8px;color:#1a1200;background:#ffcb43}\n');
const app='native/ios/App/App/';
const project='native/ios/App/App.xcodeproj/project.pbxproj';
change(project,/^.*GoogleService-Info\.plist.*\n/gm,'');
unlinkSync(app+'GoogleService-Info.plist');
change(app+'Info.plist','<string>Futbolista</string>','<string>Futbolista QA</string>');
change(app+'AppDelegate.swift',/^\s*FutbolistaPush\.shared\..*$/gm,'');
change(app+'SceneDelegate.swift','FutbolistaPush.shared.refresh()','');
write(app+'FutbolistaPush.swift','import Capacitor\nclass FutbolistaViewController: CAPBridgeViewController {}\n');
change('native/bridge.js',/^.*(?:registerPlugin|installPushControls).*$/gm,'');
const cap=JSON.parse(read('native/capacitor.config.json'));
assert.equal(cap.appId,'live.ftbll.futbolista');
cap.server={hostname:'staging.localhost'};
write('native/capacitor.config.json',JSON.stringify(cap));
run(process.execPath,['scripts/build.mjs'],{cwd:'native',stdio:'inherit'});
run('node_modules/.bin/cap',['copy','ios'],{cwd:'native',stdio:'inherit'});
const contents=readdirSync(app+'public',{recursive:true}).filter(p=>p.endsWith('.js')||p==='index.html')
 .map(p=>read(app+'public/'+p,'utf8')).join('\n');
assert(contents.includes(id) && contents.includes('admin@futbolista.example') && contents.includes('stage-mark'));
for(const text of ['el-futbolistas',prodKey,'admin@ftbll.live','https://ftbll.live','FutbolistaPush'])assert(!contents.includes(text),'Live reference in test bundle');
assert.equal(JSON.parse(read(app+'capacitor.config.json')).server.hostname,'staging.localhost');
console.log('Verified staging-only assets:',stage);
