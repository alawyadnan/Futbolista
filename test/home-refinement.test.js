import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {renderTopContributors} from '../detail-ui.js';
import {translate} from '../i18n.js';

const rows=[
  {p:{id:'a',name:'Ali'},s:{goals:3,assists:4}},
  {p:{id:'b',name:'Bader'},s:{goals:5,assists:1}},
  {p:{id:'c',name:'Cameron'},s:{goals:5,assists:1}},
  {p:{id:'d',name:'Dormant'},s:{goals:0,assists:0}},
];

test('Top Contributors renders a podium with goals, assists and the G+A total',()=>{
  const html=renderTopContributors(rows.slice(0,3),'en');
  assert.match(html,/contrib-podium cols-3/);
  assert.equal((html.match(/class="contrib-card/g)||[]).length,3);
  assert.match(html,/Ali/);
  assert.match(html,/3 Goals/);
  assert.match(html,/4 Assists/);
  assert.match(html,/contribution-total"><strong>7<\/strong>/);
  assert.match(html,/5 Goals/);
  assert.match(html,/1 Assists/);
  assert.ok(html.includes(translate('en','contributionTotal')));
  assert.match(html,/contribution-avatar/);
  assert.match(html,/data-open-player="a"/);
  const ranks=[...html.matchAll(/contrib-rank" aria-hidden="true">(\d+)</g)].map(m=>m[1]);
  assert.deepEqual(ranks,['2','1','2']);
  const zero=renderTopContributors([{p:{id:'z',name:'Zero'},s:{goals:0,assists:0}}],'ar');
  assert.match(zero,/contrib-rank" aria-hidden="true">—/);
  assert.match(zero,/0 الأهداف/);
});
test('Home replaces Top Scorers with Top Contributors sorted by goals + assists, top three',()=>{
  const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
  assert.doesNotMatch(app,/renderScoringLeaders\(/);
  const block=app.slice(app.indexOf('TOP CONTRIBUTORS'),app.indexOf('CURRENT STREAK'));
  assert.match(block,/\(\(b\.s\.goals \|\| 0\) \+ \(b\.s\.assists \|\| 0\)\) - \(\(a\.s\.goals \|\| 0\) \+ \(a\.s\.assists \|\| 0\)\)/);
  assert.match(block,/\.slice\(0, 3\)/);
  assert.match(block,/renderTopContributors\(topContributors, language\)/);
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  assert.match(html,/data-i18n="topContributors">Top Contributors/);
  assert.match(html,/data-ranking-open="contributions"/);
  assert.match(app,/\["goals",\s*"contributions",\s*"curStreak",\s*"winPct"\]|'goals','contributions','curStreak','winPct'/);
});

test('Home removes quick-action tiles and the bottom dock ends with My Profile, not More',()=>{
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  assert.doesNotMatch(html,/homeQuickActions|class="home-action"/);
  const dock=html.slice(html.indexOf('<nav class="bottomnav"'),html.indexOf('</nav>',html.indexOf('<nav class="bottomnav"')));
  assert.equal((dock.match(/class="navbtn/g)||[]).length,5);
  for(const nav of ['dashboard','leaderboard','playerstats','history','profile']) assert.ok(dock.includes(`data-nav="${nav}"`));
  assert.ok(!dock.includes('data-nav="more"'));
  assert.match(html,/data-i18n="navMyProfile">My Profile/);
  assert.equal(translate('ar','navMyProfile'),'حسابي');
  const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
  assert.match(app,/function openMyProfile\(\)/);
  assert.match(app,/if \(target === 'profile'\) \{ openMyProfile\(\); return; \}/);
  assert.match(app,/\$\("btnMore"\)\?\.addEventListener\("click", \(\) => \{ showScreen\('more'\); setActiveNav\('more'\); \}\)/);
});
test('Latest Match card is removed from Home; results live in Matches',()=>{
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  assert.doesNotMatch(html,/homeLatest/);
  const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
  assert.doesNotMatch(app,/function renderHomeLatest\(/);
  const dash=app.slice(app.indexOf('function renderDashboard() {'),app.indexOf('function homeFocusPlayer()'));
  assert.doesNotMatch(dash,/renderHomeLatest/);
  assert.match(html,/data-nav="history"/);
});
test('Notable streaks use a compact two-column grid with player, type and value only — no dates',()=>{
  const hl=readFileSync(new URL('../highlights.js',import.meta.url),'utf8');
  const compact=hl.slice(hl.indexOf('function compactTrendCard('),hl.indexOf('function sync()'));
  assert.match(compact,/trend-player/);
  assert.match(compact,/trend-number/);
  assert.match(compact,/trendName_/);
  assert.doesNotMatch(compact,/lastInStreak|startDate|endDate|data-open-match/);
  assert.match(hl,/trend-grid-compact/);
  const css=readFileSync(new URL('../styles.css',import.meta.url),'utf8');
  assert.match(css,/\.trend-grid-compact\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.equal(translate('en','headlineStreaks'),'Notable streaks');
});

test('unlinked users see no personalization card on Home; pinned and linked cards remain player-focused',()=>{
  const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
  const fn=app.slice(app.indexOf('function renderPinnedPlayer() {'),app.indexOf('function renderHomeTraining() {'));
  assert.match(fn,/if \(!player\) \{\s*box\.classList\.add\("hidden"\);\s*box\.replaceChildren\(\);\s*return;\s*\}/);
  assert.doesNotMatch(fn,/home-personal-empty/);
  assert.match(fn,/home-personal-card/);
  assert.match(fn,/data-open-player="\$\{esc\(id\)\}"/);
  assert.match(app,/function homeFocusPlayer\(\) \{[^}]*pinnedPlayerId \|\| linkedPlayerId/);
});
