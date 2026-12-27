import { attackStats } from './data-engine.js?v=500433';

function playerParticipations(model, playerId) {
  return model?.byPlayer?.get(String(playerId ?? "").trim()) || [];
}

export const PLAYER_MATCH_FILTERS = Object.freeze(['all', 'win', 'draw', 'loss', 'scored', 'hatTrick']);

// Apply after the date/name filters, before pagination. Read the canonical
// appearance: another player's goals and own goals never qualify this player.
export function filterPlayerMatchPerformance(matches, playerId, filter = 'all') {
  const id = String(playerId || '');
  if (!id || !PLAYER_MATCH_FILTERS.includes(filter) || filter === 'all') return matches;
  return matches.filter(match => {
    const part = match.parts?.find(row => String(row.playerId) === id);
    if (!part) return false;
    if (filter === 'scored') return part.normalGoals > 0;
    if (filter === 'hatTrick') return part.normalGoals >= 3;
    return part.result === filter;
  });
}

function summarizeWindow(participations) {
  const summary = { matches: participations.length, wins: 0, draws: 0, losses: 0, goals: 0, winPct: 0, gpm: 0 };
  for (const participation of participations) {
    summary.goals += participation.normalGoals;
    if (participation.result === "win") summary.wins += 1;
    else if (participation.result === "draw") summary.draws += 1;
    else summary.losses += 1;
  }
  if (summary.matches) {
    summary.winPct = summary.wins / summary.matches;
    summary.gpm = summary.goals / summary.matches;
  }
  return summary;
}

// Each player's own latest appearances; absences are never counted as losses.
// Consume canonical participations so duplicates/own goals cannot inflate totals.
export function computeComparisonWindow(model, playerId, scope = "all") {
  const all = playerParticipations(model, playerId);
  const parts = scope === "recent" ? all.slice(-5) : all;
  let current = 0, best = 0;
  for (const part of parts) {
    current = part.result === "win" ? current + 1 : 0;
    best = Math.max(best, current);
  }
  return { ...summarizeWindow(parts), ...attackStats(parts), current, best };
}

// Shared appearances, not adjacent dates or raw log rows. Keep each player's
// recorded result; never infer/rewrite it from the other player or team score.
export function computeSharedMatches(model, playerAId, playerBId, mode = 'against') {
  const aId = String(playerAId ?? ''), bId = String(playerBId ?? '');
  if (!aId || !bId || aId === bId || !model?.playerById?.has(aId) || !model.playerById.has(bId)) return [];
  const rows = [], seen = new Set();
  for (const a of playerParticipations(model, aId)) {
    if (seen.has(a.matchKey)) continue;
    seen.add(a.matchKey);
    const b = model.byMatch?.get(a.matchKey)?.find(part => part.playerId === bId);
    if (!b || (a.side === b.side) !== (mode === 'together')) continue;
    const match = model.matchSummaries?.get(a.matchKey);
    if (!match) continue;
    rows.push({matchKey:a.matchKey,date:match.date,createdAt:match.createdAt || 0,
      aGoals:a.normalGoals,bGoals:b.normalGoals,aOwnGoals:a.ownGoals,bOwnGoals:b.ownGoals,
      aResult:a.result,bResult:b.result});
  }
  return rows.sort((a,b) => String(b.date).localeCompare(String(a.date))
    || b.createdAt - a.createdAt || String(b.matchKey).localeCompare(String(a.matchKey)));
}

// Same-side records, using exactly the existing head-to-head outcome policy.
// One pass over canonical matches; no per-partner queries or raw-log counting.
export function computePartnerships(model, playerId) {
  const id = String(playerId ?? '');
  if (!model?.playerById?.has(id)) return [];
  const rows = new Map(), seen = new Set();
  for (const part of playerParticipations(model, id)) {
    if (seen.has(part.matchKey)) continue;
    seen.add(part.matchKey);
    for (const mate of model?.byMatch?.get(part.matchKey) || []) {
      if (mate.playerId === id || mate.side !== part.side || !model.playerById.has(mate.playerId)) continue;
      if (!rows.has(mate.playerId)) rows.set(mate.playerId, {playerId:mate.playerId,matches:0,wins:0,draws:0,losses:0,winPct:0});
      const row = rows.get(mate.playerId);
      row.matches++;
      if (part.result === 'win' && mate.result === 'win') row.wins++;
      else if (part.result === 'draw' && mate.result === 'draw') row.draws++;
      else row.losses++;
      row.winPct = row.wins / row.matches;
    }
  }
  return [...rows.values()];
}

// Input is canonical match summaries, never raw normal/own-goal log rows.
// Count the full filtered selection, independently of UI pagination.
export function summarizePlayerHistory(matches = [], playerId = '') {
  const seen = new Set();
  const participations = [];
  for (const match of matches) {
    if (seen.has(match.matchKey)) continue;
    seen.add(match.matchKey);
    const part = match.parts?.find(item => String(item.playerId) === String(playerId));
    if (part) participations.push(part);
  }
  return { ...summarizeWindow(participations), ownGoals: participations.reduce((sum, part) => sum + part.ownGoals, 0) };
}

// The data model supplies deduplicated participations in chronological order.
export function computePlayerProgress(model, playerId, windowSize = 5) {
  const requestedSize = Math.floor(Number(windowSize));
  const size = Number.isSafeInteger(requestedSize) && requestedSize > 0 ? requestedSize : 5;
  const participations = playerParticipations(model, playerId);
  const currentStart = Math.max(0, participations.length - size);
  const previousStart = Math.max(0, currentStart - size);
  const current = summarizeWindow(participations.slice(currentStart));
  const previous = summarizeWindow(participations.slice(previousStart, currentStart));
  const canCompare = current.matches === size && previous.matches === size;

  return {
    windowSize: size,
    current,
    previous,
    canCompare,
    deltas: canCompare ? {
      wins: current.wins - previous.wins,
      goals: current.goals - previous.goals,
      gpm: current.gpm - previous.gpm,
      winPctPoints: (current.wins - previous.wins) / size * 100
    } : null,
    recentMatches: participations.slice(-10).map(participation => ({
      matchKey: participation.matchKey,
      date: participation.date,
      result: participation.result,
      goals: participation.normalGoals
    }))
  };
}

export function computePlayerRecords(model, playerId) {
  const participations = playerParticipations(model, playerId);
  const records = {
    bestScoringMatch: null,
    hatTricks: 0,
    scoringMatches: 0,
    scoringRate: 0,
    unbeatenCurrent: 0,
    unbeatenBest: 0
  };

  for (const participation of participations) {
    const goals = participation.normalGoals;
    if (goals > 0) {
      records.scoringMatches += 1;
      const best = records.bestScoringMatch;
      if (!best || goals > best.goals) {
        records.bestScoringMatch = { goals, latestMatchKey: participation.matchKey, date: participation.date, ties: 1 };
      } else if (goals === best.goals) {
        best.latestMatchKey = participation.matchKey;
        best.date = participation.date;
        best.ties += 1;
      }
    }
    if (goals >= 3) records.hatTricks += 1;

    if (participation.result === "win" || participation.result === "draw") {
      records.unbeatenCurrent += 1;
      records.unbeatenBest = Math.max(records.unbeatenBest, records.unbeatenCurrent);
    } else {
      records.unbeatenCurrent = 0;
    }
  }

  records.scoringRate = participations.length ? records.scoringMatches / participations.length : 0;
  return records;
}

// Read canonical summaries: goal-only additions are contributors, never a
// second appearance. Own goals belong to the opponent's score, not a scorer.
export function computeMatchBreakdown(match) {
  const summarize = (side, other) => {
    const scorers = match?.[`scorers${side}`] || match?.[`team${side}`] || [];
    const opponents = match?.[`scorers${other}`] || match?.[`team${other}`] || [];
    return {
      players: new Set((match?.[`team${side}`] || []).map(p => p.playerId)).size,
      goals: scorers.reduce((sum, p) => sum + p.normalGoals, 0),
      scorers: new Set(scorers.filter(p => p.normalGoals > 0).map(p => p.playerId)).size,
      ownGoalsFor: opponents.reduce((sum, p) => sum + p.ownGoals, 0)
    };
  };
  const a = summarize('A', 'B'), b = summarize('B', 'A');
  const contributors = (match?.parts || []).filter(p => p.normalGoals > 0)
    .map(p => ({ playerId: p.playerId, goals: p.normalGoals }))
    .sort((x, y) => y.goals - x.goals || String(x.playerId).localeCompare(String(y.playerId)));
  return { a, b, contributors, normalGoals: a.goals + b.goals };
}

export function computeMonthlyPerformance(model, playerId) {
  const months = new Map();
  for (const part of playerParticipations(model, playerId)) {
    const month = part.date?.slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month || '')) continue;
    if (!months.has(month)) months.set(month, []);
    months.get(month).push(part);
  }
  return [...months].sort(([a], [b]) => b.localeCompare(a))
    .map(([month, parts]) => ({ month, ...summarizeWindow(parts) }));
}

// One cell per recorded group match. Do not call non-participation a loss,
// and do not infer absence before the player's first recorded match.
export function computeParticipationWindow(model, playerId, limit = 12) {
  const id = String(playerId ?? ''), own = playerParticipations(model, id);
  if (!own.length || !model?.playerById?.has(id)) return { matches: [], played: 0, total: 0 };
  const size = Number.isSafeInteger(limit) && limit > 0 ? Math.min(limit, 24) : 12;
  const parts = new Map(own.map(part => [part.matchKey, part]));
  const all = [...(model.matchSummaries?.values() || [])]
    .sort((a,b) => String(a.date).localeCompare(String(b.date)) || (a.createdAt || 0) - (b.createdAt || 0) || String(a.matchKey).localeCompare(String(b.matchKey)));
  const first = all.findIndex(match => parts.has(match.matchKey));
  if (first < 0) return { matches: [], played: 0, total: 0 };
  const matches = all.slice(first).slice(-size).map(match => {
    const part = parts.get(match.matchKey);
    return { matchKey:match.matchKey, date:match.date, played:!!part,
      result:part?.result || null, goals:part?.normalGoals ?? null };
  });
  return { matches, played:matches.filter(match => match.played).length, total:matches.length };
}

// Personal goals in shared opponent appearances. This is not team scoring,
// an xG estimate, or a reclassification of the existing head-to-head results.
export function computeDuelScoring(model, aId, bId) {
  return computeSharedMatches(model, aId, bId).reduce((result, row) => {
    result.aGoals += row.aGoals;
    result.bGoals += row.bGoals;
    return result;
  }, {aGoals:0,bGoals:0});
}
