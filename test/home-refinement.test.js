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

test('Top Contributors shows goals, assists and the G+A total with tied ranks',()=>{
  const html=renderTopContributors(rows.slice(0,3),'en');
  assert.match(html,/Ali/);
  assert.match(html,/3 goals · 4 assists/i);
  assert.match(html,/contributor-total"><strong>7<\/strong>/);
  assert.match(html,/5 goals · 1 assists/i);
  assert.ok(html.includes(translate('en','contributionTotal')));
  const ranks=[...html.matchAll(/scoring-leader-rank" aria-hidden="true">(\d+)/g)].map(m=>m[1]);
  assert.deepEqual(ranks,['1','2','2']);
  const zero=renderTopContributors([{p:{id:'z',name:'Zero'},s:{goals:0,assists:0}}],'ar');
  assert.match(zero,/scoring-leader-rank" aria-hidden="true">—/);
  assert.match(zero,/0 الأهداف · 0 الصناعات/);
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

test('Home removes the quick-action tiles and keeps all destinations in the bottom dock',()=>{
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  assert.doesNotMatch(html,/homeQuickActions|class="home-action"/);
  const dock=html.slice(html.indexOf('<nav class="bottomnav"'),html.indexOf('</nav>',html.indexOf('<nav class="bottomnav"')));
  assert.equal((dock.match(/class="navbtn/g)||[]).length,5);
  for(const nav of ['dashboard','leaderboard','playerstats','history','more']) assert.ok(dock.includes(`data-nav="${nav}"`));
});

test('latest match card omits scorer chips and the secondary All matches action',()=>{
  const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
  const fn=app.slice(app.indexOf('function renderHomeLatest() {'),app.indexOf('function renderHomeTraining() {'));
  assert.doesNotMatch(fn,/home-scorer|home-latest-scorers/);
  assert.doesNotMatch(fn,/homeAllMatches/);
  assert.match(fn,/data-open-match=/);
  assert.match(fn,/t\("matchDetails"\)/);
  assert.equal((fn.match(/class="btn /g)||[]).length,1);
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

test('unlinked personalization prompt stays compact and keeps both actions',()=>{
  const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
  const fn=app.slice(app.indexOf('function renderPinnedPlayer() {'),app.indexOf('function renderHomeLatest() {'));
  assert.doesNotMatch(fn,/home-personal-empty[\s\S]{0,220}<div class="eyebrow"/);
  assert.match(fn,/home-personal-empty-copy/);
  assert.match(fn,/data-home-go="playerstats"/);
  assert.match(fn,/data-more-target="account"/);
});
