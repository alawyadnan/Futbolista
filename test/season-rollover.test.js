import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { buildDataModel, periodModel, computeHeadToHead } from '../data-engine.js';
import { buildPlayerDirectory, riyadhISODate, selectSeasonAwardMonth } from '../ux-utils.js';
import { computeComparisonWindow, computePartnerships, computeSharedMatches } from '../insights-engine.js';
import { summarizeAwards, computeTrends } from '../highlights-engine.js';
import { buildAwardStatistics } from '../award-statistics.js';

const players = [
  { id: 'a', name: 'A', photo: 'player-a.png' },
  { id: 'b', name: 'B' },
  { id: 'c', name: 'C', hidden: true }
];
const match = (date, goals, swap = false) => players.map(({id}, index) => {
  const side = (swap ? index === 0 : index < 2) ? 'A' : 'B';
  return { id: date + id, playerId: id, date, side, result: side === 'A' ? 'win' : 'loss',
    goals: index === 0 ? goals : 0, assistIds: !swap && index === 0 ? ['b'] : [] };
});
const december = ['2026-12-29', '2026-12-30', '2026-12-31'].flatMap(date => match(date, 4));
const january = match('2027-01-01', 1, true);

test('the live default crosses the Riyadh year boundary and explicit archive selection still works', () => {
  const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  let now = Date.parse('2026-12-31T20:59:59.999Z');
  class Clock extends Date { constructor() { super(now); } }
  const rerenders = [];
  const context = {
    Date: Clock, riyadhISODate: (date = new Clock()) => riyadhISODate(date), periodModel,
    model: buildDataModel(players, december), rawLogs: december, hasDataModel: true,
    clearTimeout() {}, setTimeout(fn, delay) { return {fn, delay}; },
    document: {querySelector: () => ({id: 'screen-dashboard', dataset: {}})},
    renderScreenContents: screen => rerenders.push(screen),
  };
  const clock = runInNewContext(source.slice(source.indexOf('let chosenPeriod ='), source.indexOf('function periodPicker()'))
    + '\n({scope: seasonScope, refresh: refreshSeasonCalendar, delay: () => seasonCalendarTimer.delay, select: p => chosenPeriod = p})', context);
  clock.refresh();
  assert.equal(clock.scope().totalMatches, 3);
  assert.equal(clock.delay(), 1);
  rerenders.length = 0;
  now += 1;
  clock.refresh();
  assert.deepEqual(rerenders, ['dashboard']);
  assert.equal(clock.scope().totalMatches, 0);
  assert.equal(clock.scope().forms.a.formResults.length, 0);
  assert.equal(clock.scope().stats.a.winPct, 0);
  assert.equal(clock.scope().playerById.get('a').photo, 'player-a.png');
  assert.equal(clock.scope().playerById.get('c').hidden, true);
  clock.select('2026');
  assert.equal(clock.scope().stats.a.goals, 12);
  clock.select('');
  assert.equal(clock.scope(), context.model);
});

test('first appearance starts fresh for rankings, form, records, directory, comparisons and partnerships', () => {
  const logs = [...december, ...january];
  const model = buildDataModel([...players, {id:'registered-only', name:'No appearance'}], logs);
  const current = periodModel(model, logs, '2027');
  const old = periodModel(model, logs, '2026');
  assert.deepEqual([current.totalMatches, current.stats.a.matches, current.stats.a.goals, current.stats.a.winPct,
    current.stats.a.current, current.stats.a.best, current.stats.b.assists], [1, 1, 1, 1, 1, 1, 0]);
  assert.deepEqual(current.forms.a.formResults, ['win']);
  assert.deepEqual([...current.eligibleIds].sort(), ['a', 'b', 'c']);
  assert.equal(Object.values(current.stats).filter(s => s.matches).length, 3);
  assert.equal(current.playerById.size, 4);
  assert.equal(computeComparisonWindow(current, 'a', 'recent').matches, 1);
  assert.equal(computeHeadToHead(current, 'a', 'b').againstMatches, 1);
  assert.equal(computeSharedMatches(current, 'a', 'b', 'together').length, 0);
  assert.equal(computePartnerships(current, 'a').length, 0);
  assert.equal(computePartnerships(old, 'a')[0].matches, 3);
  assert.equal(computeTrends(current).length, 0);
  assert.equal(computeTrends(old).some(row => row.type === 'wins'), true);
  const listed = buildPlayerDirectory(players, current).rows;
  assert.equal(listed.find(row => row.id === 'a').stats.matches, 1);
  assert.equal(listed.some(row => row.id === 'c'), false);
  assert.equal(model.totalMatches, 4);
});

test('January awards exclude December matches even when their voting closed in January', () => {
  const logs = [...december, ...january];
  const model = buildDataModel(players, logs);
  const openedAt = Date.parse('2027-01-01T18:00:00Z');
  const now = Date.parse('2027-01-04T00:00:00Z');
  const sessions = ['2026-12-31', '2027-01-01'].map(date => ({id: date, matchKey: date, date, openedAt}));
  const results = new Map(sessions.map(session => [session.id, {
    totalBallots: 1, ranking: [{playerId: 'a', points: 5, first: 1, second: 0, third: 0}]
  }]));
  const forPeriod = period => summarizeAwards(sessions, results, now, session => session.date.startsWith(period));
  for (const period of ['2026', '2027']) {
    const stats = buildAwardStatistics(model, forPeriod(period), '2027-01', id => id, period).get('a');
    assert.equal(stats.motmAwards, 1);
    assert.equal(stats.votingPoints, 5);
    assert.equal(stats.monthAwards, Number(period === '2026'));
  }
  const empty = summarizeAwards(sessions.slice(0, 1), results, now, session => session.date.startsWith('2027'));
  assert.equal(empty.latest, null);
  assert.equal(empty.complete, true);
  assert.equal(buildAwardStatistics(model, empty, '2027-01', id => id, '2027').get('a').monthAwards, 0);
  assert.equal(selectSeasonAwardMonth('2027-01', ['2026-12'], '2027'), '2027-01');
  assert.equal(selectSeasonAwardMonth('2027-01', ['2026-12'], '2026'), '2026-12');
});
