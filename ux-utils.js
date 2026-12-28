export function normalizeSearch(value) {
  // Search only: never rewrite a stored name or use this for player identity.
  return String(value || "").normalize("NFKC").toLocaleLowerCase()
    .replace(/[\u064b-\u065f\u0670\u0640]/gu, "")
    .replace(/[أإآٱ]/gu, "ا").replace(/ى/gu, "ي")
    .trim().replace(/\s+/gu, " ");
}

export function matchesPlayerSearch(name, query = "") {
  const normalized = normalizeSearch(name);
  return normalizeSearch(query).split(" ").every(token => normalized.includes(token));
}

export function filterRankingRows(rows, query = "", preserveRanks = true) {
  // Rank before filtering: a search must never promote a player to #1.
  return rows.map((row, index) => ({ ...row, displayRank: preserveRanks && Object.prototype.hasOwnProperty.call(row, 'rank') ? row.rank : index + 1 }))
    .filter(row => matchesPlayerSearch(row.name, query));
}

// Display the selected statistic, never a new score or ranking calculation.
export function buildRankingMetric(row, sortBy) {
  const fields = {assists:'assists',contributions:'contributions',apm:'apm',cpm:'cpm',form:'formPoints',winPct:'winPct',goals:'goals',gpm:'gpm',wins:'wins',matches:'matches',curStreak:'curStreak',bestStreak:'bestStreak',votingPoints:'votingPoints',motmAwards:'motmAwards',monthAwards:'monthAwards'};
  const key = Object.prototype.hasOwnProperty.call(fields,sortBy) ? sortBy : 'form';
  const number = Number(row[fields[key]]) || 0;
  const value = key === 'winPct' ? `${Math.round(number * 100)}%` : ['gpm','apm','cpm'].includes(key) ? number.toFixed(2) : key === 'form' && !Number.isInteger(number) ? number.toFixed(1) : String(number);
  const labelKey = {curStreak:'currentStreak',bestStreak:'bestWinStreak'}[key] || key;
  return {key,labelKey,value};
}

export function normalizePlayerName(value) {
  return String(value || "").normalize("NFKC").trim().replace(/\s+/gu, " ");
}

export function playerNameKey(value) {
  return normalizePlayerName(value).toLocaleLowerCase();
}

export function isValidISODate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ""));
  if (!match) return false;
  const [, year, month, day] = match.map(Number);
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

export function filterAndSortPlayers(players = [], stats = {}, query = "", sortBy = "name") {
  const rows = players
    .filter(player => matchesPlayerSearch(player?.name, query))
    .map(player => ({
      ...player,
      stats: stats[String(player?.id)] || { matches: 0, goals: 0 }
    }));

  rows.sort((a, b) => {
    if (sortBy === "matches") {
      return Number(b.stats.matches || 0) - Number(a.stats.matches || 0)
        || String(a.name || "").localeCompare(String(b.name || ""));
    }
    if (sortBy === "goals") {
      return Number(b.stats.goals || 0) - Number(a.stats.goals || 0)
        || Number(b.stats.matches || 0) - Number(a.stats.matches || 0)
        || String(a.name || "").localeCompare(String(b.name || ""));
    }
    return String(a.name || "").localeCompare(String(b.name || ""));
  });

  return rows;
}

// A training date may contain several match IDs. Use the whole date, not one
// match or the most recently edited log; never change all-time player totals.
export function buildPlayerDirectory(players = [], model = {}, query = "", sortBy = "name", scope = "all") {
  const matches = [...(model.matchSummaries?.values() || [])];
  const latestDate = matches.reduce((latest, match) =>
    isValidISODate(match.date) && match.date > latest ? match.date : latest, "");
  const attendees = new Set(matches.filter(match => latestDate && match.date === latestDate)
    .flatMap(match => (match.parts || []).map(part => String(part.playerId))));
  const listed = players.filter(player => player.hidden !== true);
  const pool = scope === "latest" ? listed.filter(player => attendees.has(String(player.id))) : listed;
  return { rows: filterAndSortPlayers(pool, model.stats, query, sortBy), total: pool.length, latestDate };
}

const riyadhCalendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Riyadh', calendar: 'gregory', numberingSystem: 'latn',
  year: 'numeric', month: '2-digit', day: '2-digit'
});

export function riyadhISODate(date = new Date()) {
  const parts = riyadhCalendar.formatToParts(date);
  return ['year', 'month', 'day'].map(type => parts.find(part => part.type === type).value).join('-');
}

export function selectSeasonAwardMonth(currentMonth, availableMonths, period) {
  if (period.length === 7) return period;
  if (!period) return selectDisplayMonth(currentMonth, availableMonths);
  if (currentMonth.startsWith(period)) return currentMonth;
  return availableMonths.filter(month => month.startsWith(period)).sort().at(-1) || `${period}-01`;
}

export function selectDisplayMonth(currentMonth, availableMonths = []) {
  const valid = [...new Set(availableMonths.filter(month => /^\d{4}-\d{2}$/.test(String(month))))]
    .sort((a, b) => b.localeCompare(a));
  if (valid.includes(currentMonth)) return currentMonth;
  return valid.find(month => month < currentMonth) || valid[0] || currentMonth;
}

export function buildHistoryPeriods(matches = []) {
  const months = [...new Set(matches.map(match => String(match?.date || "").slice(0, 7)))]
    .filter(month => /^\d{4}-\d{2}$/.test(month))
    .sort((a, b) => b.localeCompare(a));
  const years = [...new Set(months.map(month => month.slice(0, 4)))].sort((a, b) => b.localeCompare(a));
  return { months, years };
}

// Recent dates are based on the current search/period, not on the paginated page.
export function buildMatchDates(matches = [], limit = 8) {
  return [...new Set(matches.map(match => String(match?.date || "")))]
    .filter(isValidISODate).sort((a, b) => b.localeCompare(a)).slice(0, limit);
}

export function filterMatches(matches = [], playerNameForId = () => "", query = "", period = "all", playerId = "", exactDate = "") {
  const needle = normalizeSearch(query);
  return matches.filter(match => {
    const date = String(match?.date || "");
    if (exactDate && date !== exactDate) return false;
    const periodMatches = period === "all"
      || (period.startsWith("month:") && date.startsWith(period.slice(6)))
      || (period.startsWith("year:") && date.startsWith(period.slice(5)));
    if (!periodMatches) return false;
    if (playerId && !(match?.parts || []).some(part => String(part.playerId) === String(playerId))) return false;
    if (!needle) return true;
    return (match?.parts || []).some(part => matchesPlayerSearch(playerNameForId(part.playerId), needle));
  });
}

export function isResetConfirmation(value) {
  return String(value || "").trim() === "RESET";
}

export function compareMetricValues(left, right) {
  const a = Number(left);
  const b = Number(right);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a === b) return "tie";
  return a > b ? "left" : "right";
}

export function buildPlayerAvatar(name) {
  const cleaned = String(name || "").trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  const first = words[0] ? [...words[0]][0] : "";
  const second = words.length > 1
    ? [...words[words.length - 1]][0]
    : words[0] ? [...words[0]].slice(1, 2).join("") : "";
  const initials = `${first}${second}`.toLocaleUpperCase() || "?";
  let hash = 0;
  for (const character of cleaned.toLocaleLowerCase()) {
    hash = ((hash * 31) + character.codePointAt(0)) >>> 0;
  }
  return { initials, tone: hash % 5 };
}

const PUBLIC_ROUTE_SCREENS = new Set([
  "dashboard",
  "leaderboard",
  "playerstats",
  "account",
  "history",
  "more"
]);

export const PROFILE_TABS = ['overview', 'awards', 'matches', 'partners'];
export function normalizeProfileTab(value) { return PROFILE_TABS.includes(value) ? value : 'overview'; }

export function parseAppRoute(hash = "") {
  const raw = String(hash || "").replace(/^#\/?/, "");
  const [route = "", first = "", third = "", fourth = "", fifth = ""] = raw.split("/");
  try {
    if (route === 'history' && first === 'match') {
      const key = decodeURIComponent(third).trim();
      return raw.split('/').length === 3 && matchRouteFor(key) !== '#history'
        ? {screen:'history',playerId:'',historyMatchKey:key}
        : {screen:'dashboard',playerId:''};
    }
    if (route === "history" && first === "player" && third) {
      return { screen: "history", playerId: "", historyPlayerId: decodeURIComponent(third).trim() };
    }
    if (route === "player" && first) {
      const playerId = decodeURIComponent(first).trim();
      if (!playerId) return { screen: "dashboard", playerId: "" };
      if (third === "compare") {
        const comparisonPlayerId = decodeURIComponent(fourth).trim();
        return { screen: "playerprofile", playerId, comparison: true, comparisonPlayerId: comparisonPlayerId === playerId ? "" : comparisonPlayerId,
          ...(fifth === 'recent' && comparisonPlayerId && comparisonPlayerId !== playerId ? {comparisonScope:'recent'} : {}) };
      }
      return { screen: "playerprofile", playerId, ...(normalizeProfileTab(third) !== 'overview' ? {profileTab:third} : {}) };
    }
    // Previously shared links keep working, but land inside the first profile.
    if (route === "compare") {
      const playerId = decodeURIComponent(first).trim(), comparisonPlayerId = decodeURIComponent(third).trim();
      return playerId && comparisonPlayerId && playerId !== comparisonPlayerId
        ? { screen: "playerprofile", playerId, comparison: true, comparisonPlayerId }
        : { screen: "playerstats", playerId: "" };
    }
  } catch { return { screen: route === "compare" ? "playerstats" : "dashboard", playerId: "" }; }
  // Table is folded into the consolidated Rankings screen; old links still land there.
  const screen = route === "players" ? "playerstats" : route === "table" ? "leaderboard" : route;
  return PUBLIC_ROUTE_SCREENS.has(screen) ? { screen, playerId: "" } : { screen: "dashboard", playerId: "" };
}

export function appRouteFor(screen, playerId = "", profileTab = "overview") {
  if (screen === "history" && String(playerId || "").trim()) {
    return `#history/player/${encodeURIComponent(String(playerId).trim())}`;
  }
  if (screen === "playerprofile" && String(playerId || "").trim()) {
    const tab = normalizeProfileTab(profileTab);
    return `#player/${encodeURIComponent(String(playerId).trim())}${tab === 'overview' ? '' : '/' + tab}`;
  }
  if (screen === "playerstats") return "#players";
  if (screen === "table") return "#leaderboard";
  return `#${PUBLIC_ROUTE_SCREENS.has(screen) ? screen : "dashboard"}`;
}

export function compareRouteFor(playerAId = "", playerBId = "", scope = "all") {
  const aId = String(playerAId || "").trim(), bId = String(playerBId || "").trim();
  if (!aId) return "#players";
  const route = `#player/${encodeURIComponent(aId)}/compare`;
  return bId && aId !== bId ? `${route}/${encodeURIComponent(bId)}${scope === 'recent' ? '/recent' : ''}` : route;
}

export function matchRouteFor(matchKey = '') {
  const key = String(matchKey ?? '').trim();
  // A route selects one record only; never an action or another path segment.
  if (!key || key.length > 1500 || /[\u0000-\u001f\u007f/]/.test(key)) return '#history';
  try { return `#history/match/${encodeURIComponent(key)}`; }
  catch { return '#history'; }
}

export function publicAppUrl(currentUrl, hash) {
  try {
    const url = new URL(String(currentUrl || ""));
    url.search = "";
    url.hash = String(hash || "#dashboard");
    return url.toString();
  } catch {
    return String(hash || "#dashboard");
  }
}

export function paginateItems(items = [], visibleCount = 10) {
  const count = Math.max(1, Math.floor(Number(visibleCount) || 0));
  const visible = items.slice(0, count);
  return { visible, remaining: Math.max(0, items.length - visible.length) };
}

// Keep an in-progress form stable across background snapshots or a language
// change. Values live only in this synchronous call, never in browser storage.
// The caller must not preserve across an account or form-state transition.
export function renderWithFormDraft(root, render, preserve = true) {
  const form = root?.querySelector('form');
  const active = root?.ownerDocument?.activeElement;
  const focused = !!form?.contains(active);
  const draft = preserve && form && (focused || form.dataset.dirty === 'true') ? {
    id: form.id,
    dirty: form.dataset.dirty,
    fields: [...form.elements].filter(field => field.name).map(field => ({
      name: field.name, value: field.value, checked: field.checked
    })),
    focus: focused ? active.id : '',
    start: focused ? active.selectionStart : null,
    end: focused ? active.selectionEnd : null
  } : null;
  render();
  const next = root?.querySelector('form');
  if (!draft || next?.id !== draft.id) return;
  if (draft.dirty) next.dataset.dirty = draft.dirty;
  for (const saved of draft.fields) {
    const field = next.elements.namedItem(saved.name);
    if (!field) continue;
    field.value = saved.value;
    if (typeof saved.checked === 'boolean') field.checked = saved.checked;
  }
  const target = [...next.elements].find(field => field.id === draft.focus);
  target?.focus({ preventScroll: true });
  if (target && Number.isInteger(draft.start) && Number.isInteger(draft.end)) {
    target.setSelectionRange(draft.start, draft.end);
  }
}

// Frame callbacks may be suspended by Safari or background/PWA windows. A
// bounded timer keeps data rendering from remaining queued indefinitely.
export function createRenderScheduler(render, {
  requestFrame = globalThis.requestAnimationFrame?.bind(globalThis),
  cancelFrame = globalThis.cancelAnimationFrame?.bind(globalThis),
  setTimer = globalThis.setTimeout.bind(globalThis),
  clearTimer = globalThis.clearTimeout.bind(globalThis)
} = {}) {
  let pending = null;
  return () => {
    if (pending) return;
    const ticket = { frame: null, timer: null };
    pending = ticket;
    const run = () => {
      if (pending !== ticket) return;
      pending = null;
      if (ticket.frame !== null) cancelFrame?.(ticket.frame);
      if (ticket.timer !== null) clearTimer(ticket.timer);
      render();
    };
    ticket.timer = setTimer(run, 100);
    if (requestFrame) ticket.frame = requestFrame(run);
  };
}

// The stats scroller uses LTR coordinates even when its table is Arabic (RTL).
// Preserve the distance from the name column when filtering or live data changes.
export function captureTableScrollPosition(wrap) {
  if (!wrap?.clientWidth || !wrap.dataset.tableDirection) return null;
  const max = Math.max(0, wrap.scrollWidth - wrap.clientWidth);
  const left = Math.min(max, Math.max(0, wrap.scrollLeft));
  return { direction: wrap.dataset.tableDirection,
    offset: wrap.dataset.tableDirection === 'rtl' ? max - left : left };
}

export function restoreTableScrollPosition(wrap, direction, previous = null) {
  if (!wrap?.clientWidth) return; // Do not initialize a hidden screen.
  const max = Math.max(0, wrap.scrollWidth - wrap.clientWidth);
  const offset = previous?.direction === direction ? Math.min(max, Math.max(0, previous.offset)) : 0;
  wrap.scrollLeft = direction === 'rtl' ? max - offset : offset;
  wrap.dataset.tableDirection = direction;
}
