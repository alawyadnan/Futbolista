import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";

import {
  getFirestore,
  collection,
  addDoc,
  getDocs,
  deleteDoc,
  updateDoc,
  deleteField,
  doc,
  onSnapshot,
  runTransaction,
  connectFirestoreEmulator
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

import {
  getAuth,
  onAuthStateChanged,
  setPersistence,
  browserLocalPersistence,
  signInWithEmailAndPassword,
  signOut,
  connectAuthEmulator
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

import {
  buildDataModel as buildFootballDataModel,
  calculateMonthScores as calculateFootballMonthScores,
  computeHeadToHead as computeFootballHeadToHead,
  periodModel, assistSlots, assistProviders, attackStats, isGoalAddition, goalAdditionSide, prepareGoalAddition, validateGoalAdditionSave
} from "./data-engine.js?v=500432";

import { countText, directionFor, translate } from "./i18n.js?v=500432";
import { computePlayerProgress, computePlayerRecords, summarizePlayerHistory, computeComparisonWindow, computePartnerships, computeSharedMatches, PLAYER_MATCH_FILTERS, filterPlayerMatchPerformance } from "./insights-engine.js?v=500432";
import { renderRankingPodium, renderAwardComparison } from './sports-ui.js?v=500432';
import { readPinnedPlayer, writePinnedPlayer } from "./personalization.js?v=500432";
import { COMMUNITY_ENABLED } from "./community-config.js?v=500432";
import { resolvePublicPlayers, votingState } from "./community-engine.js?v=500432";
import { createCommunity } from "./community.js?v=500432";
import { createHighlights } from "./highlights.js?v=500432";
import { AWARD_SORT_KEYS, rankAwardRows } from "./award-statistics.js?v=500432";
import { isNativeApp, initializeNativeApp, shareNativeCard, shareNativeContent, exportNativeJSON } from "./platform.js?v=500432";
import { sharedAppUrl, backupFileName } from "./platform-utils.js?v=500432";
import { observeConnectivity } from "./connectivity.js?v=500432";
import { TABLE_VIEWS, applyTableColumns, renderMonthlyPerformance, renderScoringLeaders, toggleComparisonPick, renderComparisonPicker, renderParticipationWindow, renderDuelRecord, matchSharePayload } from './detail-ui.js?v=500432';

import {
  appRouteFor,
  matchRouteFor,
  PROFILE_TABS,
  normalizeProfileTab,
  buildHistoryPeriods,
  buildMatchDates,
  buildPlayerAvatar,
  buildPlayerDirectory,
  buildRankingMetric,
  compareMetricValues,
  compareRouteFor,
  createRenderScheduler,
  captureTableScrollPosition,
  restoreTableScrollPosition,
  filterRankingRows,
  filterMatches,
  isResetConfirmation,
  isValidISODate,
  normalizePlayerName,
  paginateItems,
  parseAppRoute,
  playerNameKey,
  selectDisplayMonth
} from "./ux-utils.js?v=500432";


/* =========================================================
   FIREBASE
========================================================= */

const firebaseConfig = {
  apiKey: "AIzaSyA6rH6OY8e-qr3-jaJX0irmOjoySiL8VAg",
  authDomain: "el-futbolistas.firebaseapp.com",
  projectId: "el-futbolistas",
  storageBucket: "el-futbolistas.appspot.com"
};

const ADMIN_EMAIL = "admin@ftbll.live";


// Explicit loopback-only mode never connects emulated writes to production.
const localEmulator = ['127.0.0.1', 'localhost'].includes(location.hostname)
  && new URLSearchParams(location.search).get('emulator') === '1';
const communityEnabled = COMMUNITY_ENABLED || localEmulator;
const app = initializeApp(localEmulator ? { ...firebaseConfig, projectId: 'demo-futbolista', apiKey: 'demo-key', authDomain: 'localhost' } : firebaseConfig);

const db = getFirestore(app);

const auth = getAuth(app);
if (localEmulator) {
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
}


setPersistence(
  auth,
  browserLocalPersistence
).catch(console.warn);


const playersRef = collection(
  db,
  "players"
);

const logsRef = collection(
  db,
  "logs"
);


/* =========================================================
   STATE
========================================================= */

let players = [];
let rawPlayers = [];
let publicProfiles = new Map();
let community = null;
let highlights = null;

let rawLogs = [];

let playersLoaded = false;

let logsLoaded = false;

let loadError = false;

let retryingData = false;

let hasDataModel = false;

let snapshotGeneration = 0;

let unsubscribePlayers = null;

let unsubscribeLogs = null;

let isAdmin = false;

let linkedPlayerId = null;
let homeSessions = [];
let photoTargetPlayerId = "";
let editingEntryId = "";
let deletingEntryId = "";

let currentProfileId = null;
let currentProfileTab = 'overview';
let partnershipSort = 'matches';

const scheduleRender = createRenderScheduler(() => renderAll());

let addPlayerBusy = false;

let addLogBusy = false;
let addGoalsBusy = false;
let goalAdditionRequest = null;
let exportBusy = false;
let shareBusy = false;

const pendingPlayerNames = new Set();

const pendingLogTypes = new Set();

let showPastMonths = false;

let compareOptionsSignature = "";

let comparisonOpen = false;
let comparisonPlayerId = "";
let comparisonMeetingsMode = 'against';
let comparisonMeetingsLimit = 5;
let historyReturnContext = null;

let logPlayerOptionsSignature = "";

let language = readLanguage();
let pinnedPlayerId = null;
try { pinnedPlayerId = readPinnedPlayer(localStorage); } catch {}

let playerDirectoryScrollY = 0;
let playerDirectoryScope = "all";
let showHiddenPlayers = false;
const directoryComparison = { active:false, ids:[] };

let profileReturnScreen = "playerstats";

let profileReturnScrollY = 0;
const profileTrail = [];

let showAllTeammates = false;

let historyOptionsSignature = "";

let historyInitialized = false;

const HISTORY_PAGE_SIZE = 10;

let historyVisibleCount = HISTORY_PAGE_SIZE;
let historyPlayerId = '';
let historyMatchKey = '';
let historyExactDate = '';
let historyPerformanceFilter = 'all';
let comparisonScope = 'all';

let sortedHistoryModel = null;

let sortedHistoryMatches = [];

const expandedMatchKeys = new Set();

let activeModal = null;
let modalCloseCallback = null;

let modalReturnFocus = null;

let model = emptyModel();


const $ = (id) => (
  document.getElementById(id)
);


const t = (key, variables = {}) => translate(language, key, variables);


const shortResultLabel = result => ({
  win: t("shortWin"),
  draw: t("shortDraw"),
  loss: t("shortLoss")
}[result] || "—");


const teamLabel = side => (
  side === "A"
    ? t("teamA")
    : side === "B"
      ? t("teamB")
      : `${t("team")} ${String(side || "")}`.trim()
);


function readLanguage() {
  try {
    const saved = localStorage.getItem("futbolista-language");
    if (saved === "ar" || saved === "en") return saved;
  } catch {
    // Browser language remains a safe fallback when storage is unavailable.
  }
  return navigator.language?.toLowerCase().startsWith("ar") ? "ar" : "en";
}


function notify(message, type = "success") {
  const region = $("toastRegion");
  if (!region) return;
  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.textContent = String(message);
  region.appendChild(toast);
  window.setTimeout(() => toast.remove(), 4200);
}


/* =========================================================
   ADMIN LOGIN
========================================================= */

window.__adminLogin = async () => {
  if (isAdmin && auth.currentUser) {
    try {
      await signOut(auth);
      showScreen("dashboard");
      setActiveNav("dashboard");
      notify(t("signedOut"));
    } catch (error) {
      console.error(error);
      notify(t("loginFailed"), "error");
    }
    return;
  }
  openModal("loginModal", "loginEmail");
};


window.__exportNow = () => {

  if (isAdmin) {

    exportJSON();

  }

};


function applyLanguage() {
  document.documentElement.lang = language;
  document.documentElement.dir = directionFor(language);
  document.querySelectorAll("[data-i18n]").forEach(element => {
    element.textContent = t(element.dataset.i18n);
  });
  document.querySelectorAll("[data-i18n-placeholder]").forEach(element => {
    element.setAttribute("placeholder", t(element.dataset.i18nPlaceholder));
  });
  document.querySelectorAll("[data-i18n-aria]").forEach(element => {
    element.setAttribute("aria-label", t(element.dataset.i18nAria));
  });
  compareOptionsSignature = "";
  logPlayerOptionsSignature = "";
  historyOptionsSignature = "";
  updateAuthButton();
}


function toggleLanguage() {
  language = language === "en" ? "ar" : "en";
  try {
    localStorage.setItem("futbolista-language", language);
  } catch (error) {
    console.warn("Language preference could not be saved:", error);
  }
  applyLanguage();
  renderLogPlayerOptions();
  renderCompareOptions();
  const screen = document.querySelector(".screen:not(.hidden)")?.id?.replace("screen-", "") || "dashboard";
  updatePageContext(screen);
  renderScreenContents(screen);
  community?.render();
  setActiveNav(screen === "playerprofile" ? "playerstats" : screen);
}


async function shareContent({ title, text, hash }) {
  if (shareBusy) return;
  shareBusy = true;
  const previousFocus = document.activeElement;
  try {
    const url = sharedAppUrl(window.location.href, hash, isNativeApp());
    if (await shareNativeContent({ title, text, url })) return;
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title, text, url });
        return;
      } catch (error) {
        if (error?.name === "AbortError") return;
      }
    }

    await copyTextToClipboard(url);
    notify(t("linkCopied"));
  } catch (error) {
    console.error("Sharing failed:", error);
    notify(t("shareFailed"), "error");
  } finally {
    shareBusy = false;
    if (previousFocus?.isConnected && !previousFocus.closest?.(".hidden, [inert]")) {
      previousFocus.focus?.({ preventScroll: true });
    }
  }
}

function shareMatch(matchKey) {
  const match = model.matchSummaries.get(String(matchKey));
  const payload = matchSharePayload(match, language, formatMatchDate);
  if (payload) return shareContent(payload);
}


async function copyTextToClipboard(url) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(url);
      return;
    } catch {
      // Some browsers expose the API but deny it; retain the user-gesture fallback.
    }
  }
  const input = document.createElement("textarea");
  input.value = url;
  input.tabIndex = -1;
  input.setAttribute("readonly", "");
  input.setAttribute("aria-hidden", "true");
  input.style.position = "fixed";
  input.style.opacity = "0";
  try {
    document.body.appendChild(input);
    input.select();
    if (!document.execCommand("copy")) throw new Error("copy-command-failed");
  } finally {
    input.remove();
  }
}


function sharePlayerProfile() {
  const player = model.playerById?.get(String(currentProfileId || ""));
  if (!player) return;
  const name = player.name || t("player");
  shareContent({
    title: `${name} · Futbolista`,
    text: t("shareProfileText", { name }),
    hash: appRouteFor("playerprofile", currentProfileId, currentProfileTab)
  });
}


function shareComparison() {
  const playerAId = String(currentProfileId || "");
  const playerBId = String($("cmpPlayerB")?.value || "");
  if (!playerAId || !playerBId || playerAId === playerBId) return;
  const playerA = model.playerById?.get(playerAId);
  const playerB = model.playerById?.get(playerBId);
  if (!playerA || !playerB) return;
  shareContent({
    title: `${playerA.name} ${t("versus")} ${playerB.name} · Futbolista`,
    text: t("shareComparisonText", { playerA: playerA.name, playerB: playerB.name }),
    hash: compareRouteFor(playerAId, playerBId, comparisonScope)
  });
}


function updateAuthButton() {
  const button = $("btnAdminLogin");
  if (!button) return;
  button.classList.toggle("hidden", communityEnabled && !isAdmin);
  $("btnAccount")?.classList.toggle("hidden", !communityEnabled || isAdmin);
  button.innerHTML = isAdmin
    ? `<span aria-hidden="true">↪</span><span>${esc(t("logout"))}</span>`
    : `<span aria-hidden="true">⌁</span><span>${esc(t("adminLogin"))}</span>`;
}


function setupModals() {
  document.querySelectorAll("[data-close-modal]").forEach(button => {
    button.addEventListener("click", closeModal);
  });
  document.querySelectorAll(".modal-backdrop").forEach(backdrop => {
    backdrop.addEventListener("click", event => {
      if (event.target === backdrop) closeModal();
    });
  });
  document.addEventListener("keydown", handleModalKeydown);

  $("btnTogglePassword")?.addEventListener("click", () => {
    const input = $("loginPassword");
    const button = $("btnTogglePassword");
    if (!input || !button) return;
    const visible = input.type === "text";
    input.type = visible ? "password" : "text";
    button.setAttribute("aria-pressed", String(!visible));
    button.textContent = t(visible ? "showPassword" : "hidePassword");
  });

  $("loginForm")?.addEventListener("submit", handleLoginSubmit);
  $("resetPhrase")?.addEventListener("input", event => {
    $("btnResetConfirm").disabled = !isResetConfirmation(event.target.value);
  });
  $("resetForm")?.addEventListener("submit", async event => {
    event.preventDefault();
    if (!isAdmin || !isResetConfirmation($("resetPhrase")?.value)) return;
    const button = $("btnResetConfirm");
    setButtonBusy(button, true, t("resetting"));
    closeModal();
    await resetAllData();
    setButtonBusy(button, false, t("confirmReset"));
  });
  $("entryEditForm")?.addEventListener("submit", saveEntryEdit);
  $("btnConfirmDeleteEntry")?.addEventListener("click", confirmDeleteEntry);
  $("photoInput")?.addEventListener("change", handlePhotoInput);
  $("logsList")?.addEventListener("click", event => {
    const edit = event.target.closest?.("[data-edit-entry]");
    if (edit) return openEntryEditor(edit.getAttribute("data-edit-entry"));
    const remove = event.target.closest?.("[data-delete-entry]");
    if (remove) return openDeleteEntry(remove.getAttribute("data-delete-entry"));
  });
}


async function handleLoginSubmit(event) {
  event.preventDefault();
  const emailInput = $("loginEmail");
  const passwordInput = $("loginPassword");
  const errorBox = $("loginError");
  const button = $("btnLoginSubmit");
  const email = String(emailInput?.value || "").trim();
  const password = String(passwordInput?.value || "");
  if (!emailInput?.checkValidity() || !password) {
    errorBox.textContent = t("loginFailed");
    errorBox.hidden = false;
    emailInput?.focus();
    return;
  }
  if (email.toLowerCase() !== ADMIN_EMAIL.toLowerCase()) {
    errorBox.textContent = t("invalidAdmin");
    errorBox.hidden = false;
    emailInput.focus();
    return;
  }
  errorBox.hidden = true;
  setButtonBusy(button, true, t("signingIn"));
  try {
    const credential = await signInWithEmailAndPassword(auth, email, password);
    const authorized = String(credential.user?.email || "").trim().toLowerCase() === ADMIN_EMAIL.toLowerCase();
    if (!authorized) throw new Error("unauthorized-admin-account");
    passwordInput.value = "";
    closeModal();
  } catch (error) {
    console.error(error);
    errorBox.textContent = t("loginFailed");
    errorBox.hidden = false;
    passwordInput.value = "";
    passwordInput.focus();
  } finally {
    setButtonBusy(button, false, t("signIn"));
  }
}


function openModal(id, focusId, onClose = null) {
  const modal = $(id);
  if (!modal) return;
  modalReturnFocus = document.activeElement;
  activeModal = modal;
  modalCloseCallback = onClose;
  modal.classList.remove("hidden");
  document.body.classList.add("modal-open");
  document.querySelectorAll(".topbar, .app, .bottomnav").forEach(element => {
    element.inert = true;
  });
  requestAnimationFrame(() => $(focusId)?.focus());
}


function closeModal() {
  if (!activeModal) return;
  activeModal.classList.add("hidden");
  document.body.classList.remove("modal-open");
  document.querySelectorAll(".topbar, .app, .bottomnav").forEach(element => {
    element.inert = false;
  });
  if (activeModal.id === "loginModal") {
    if ($("loginPassword")) {
      $("loginPassword").value = "";
      $("loginPassword").type = "password";
    }
    $("btnTogglePassword")?.setAttribute("aria-pressed", "false");
    if ($("btnTogglePassword")) $("btnTogglePassword").textContent = t("showPassword");
    if ($("loginError")) $("loginError").hidden = true;
  }
  const previous = modalReturnFocus;
  const callback = modalCloseCallback;
  modalCloseCallback = null;
  activeModal = null;
  modalReturnFocus = null;
  previous?.focus?.();
  callback?.();
}


function handleModalKeydown(event) {
  if (!activeModal) return;
  if (event.key === "Escape") {
    event.preventDefault();
    closeModal();
    return;
  }
  if (event.key !== "Tab") return;
  const focusable = [...activeModal.querySelectorAll("button:not([disabled]), input:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex='-1'])")]
    .filter(element => !element.hidden && element.getClientRects().length);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}


/* =========================================================
   STARTUP
========================================================= */

document.addEventListener("DOMContentLoaded", () => {
  applyLanguage();
  observeConnectivity({onChange: offline => {
    const banner = $("connectivityBanner");
    if (banner) banner.hidden = !offline;
  }});
  initializeNativeApp({
    notificationIntro: {
      canPresent: () => !activeModal && !document.querySelector('.screen:not(.hidden)[data-admin="1"]')
        && ![...document.querySelectorAll('.screen:not(.hidden) form')].some(form => form.getClientRects().length),
      present: onClose => openModal('nativeNotificationIntro','nativeNotificationEnable',onClose),
      close: () => { if (activeModal?.id === 'nativeNotificationIntro') closeModal(); },
      feedback: (message, type) => notify(message, type)
    },
    onResume: () => { community?.resume(); highlights?.render(); },
    onRoute: hash => {
      if (activeModal || addPlayerBusy || addLogBusy) return;
      if (document.querySelector('.screen:not(.hidden)[data-admin="1"]') || [...document.querySelectorAll('.screen:not(.hidden) form')].some(form => form.getClientRects().length)) {
        notify(t('finishFormFirst'), 'warning');
        return;
      }
      window.location.hash = hash;
    },
    onFailure: () => notify(t("nativeUnavailable"), "warning")
  });
  if ($("logDate")) $("logDate").value = localISODate();

  document.querySelector(".skip-link")?.addEventListener("click", event => {
    event.preventDefault();
    $("mainContent")?.focus();
  });

  if (communityEnabled) {
    if (localEmulator) $("emulatorNotice")?.classList.remove("hidden");
    $("btnAccount")?.classList.remove("hidden");
    highlights = createHighlights({ db, getModel: () => model, getProfileId: () => currentProfileId, isAdmin: () => isAdmin, t, esc, notify });
    community = createCommunity({ db, auth, getModel: () => model, getPlayers: () => players, isDataReady, t, esc, notify, openProfile,
      onResultsChanged: state => {
        highlights.setResults(state);
        homeSessions = Array.isArray(state?.sessions) ? state.sessions : [];
        // Refresh only the active rankings when a closed result arrives.
        if (!$("screen-leaderboard")?.classList.contains('hidden') && hasDataModel) { renderLeaderboard(); renderTable(); }
        if (!$("screen-dashboard")?.classList.contains('hidden') && hasDataModel) { renderHomeTraining(); renderDashboard(); }
        if (comparisonOpen && !$("screen-playerprofile")?.classList.contains('hidden') && hasDataModel) renderCompare();
      },
      showAccount: () => { showScreen('account'); setActiveNav('more'); },
      onProfilesChanged: profiles => { publicProfiles = profiles; players = resolvePublicPlayers(rawPlayers, profiles); scheduleRender(); },
      onLinkChanged: playerId => { linkedPlayerId = playerId || null; renderAccountPhoto(); applyPlayerPhotos(); }
    });
    $("btnAccount")?.addEventListener("click", () => { showScreen('account'); setActiveNav('more'); });
  }

  document.querySelectorAll(".navbtn").forEach(btn => {
    btn.addEventListener("click", event => {
      event.preventDefault();
      const target = btn.dataset.nav;
      if (btn.dataset.admin === "1" && !isAdmin) return;
      historyReturnContext = null;
      if (target === 'history' && historyMatchKey) { historyPlayerId = ''; resetHistoryControls(); }
      showScreen(target);
      setActiveNav(target);
    });
  });

  document.querySelector(".brand")?.addEventListener("click", event => {
    event.preventDefault();
    currentProfileId = null;
    showScreen("dashboard");
    setActiveNav("dashboard");
  });

  document.addEventListener("click", event => {
    const homeGo = event.target.closest?.("[data-home-go]");
    if (homeGo) {
      const target = homeGo.dataset.homeGo;
      if (["dashboard", "leaderboard", "playerstats", "history", "more"].includes(target)) { historyReturnContext = null; showScreen(target); setActiveNav(target); }
      return;
    }
    const moreTarget = event.target.closest?.("[data-more-target]");
    if (moreTarget) {
      const target = moreTarget.dataset.moreTarget;
      if (["account", "players", "matches", "settings"].includes(target)) { showScreen(target); setActiveNav(target); }
      return;
    }
    const moreAction = event.target.closest?.("[data-more-action]");
    if (moreAction) {
      const action = moreAction.dataset.moreAction;
      if (action === "awards") {
        if ($("lbSort") && [...$("lbSort").options].some(option => option.value === "monthAwards")) $("lbSort").value = "monthAwards";
        showScreen("leaderboard"); setActiveNav("leaderboard"); renderLeaderboard();
        $("rankingsDetailedTitle")?.scrollIntoView({ block: "start", behavior: "auto" });
      } else if (action === "training") {
        showScreen("dashboard"); setActiveNav("dashboard");
        const target = $("dashboardVoting") && !$("dashboardVoting").classList.contains("hidden") ? $("dashboardVoting") : $("dashboardTrends");
        setTimeout(() => target?.scrollIntoView({ block: "start", behavior: "auto" }), 80);
      }
      return;
    }
  });

  $("playerCards")?.addEventListener("click", event => {
    const card = event.target.closest("[data-player-id]");
    if (!card) return;
    const id = card.getAttribute('data-player-id');
    if (!directoryComparison.active) return openProfile(id);
    const next = toggleComparisonPick(directoryComparison.ids, id, players);
    if (next.length === 2 && directoryComparison.ids.length === 2 && !directoryComparison.ids.includes(id)) {
      notify(t('comparePickLimit'), 'warning');
      return;
    }
    directoryComparison.ids = next;
    updateDirectoryComparison();
  });
  $('btnDirectoryCompare')?.addEventListener('click', () => {
    directoryComparison.active = !directoryComparison.active;
    if (!directoryComparison.active) directoryComparison.ids = [];
    updateDirectoryComparison();
  });
  $('directoryComparePicker')?.addEventListener('click', event => {
    const remove = event.target.closest('[data-remove-compare]');
    if (remove) {
      directoryComparison.ids = directoryComparison.ids.filter(id => id !== remove.dataset.removeCompare);
      updateDirectoryComparison();
      $('btnDirectoryCompare')?.focus({preventScroll:true});
      return;
    }
    if (!event.target.closest('[data-compare-picked]') || directoryComparison.ids.length !== 2) return;
    const [a,b] = directoryComparison.ids;
    if (![a,b].every(id => players.some(player => String(player.id) === id))) return;
    openProfile(a);
    comparisonPlayerId = b;
    comparisonOpen = true;
    comparisonMeetingsMode = 'against';
    comparisonMeetingsLimit = 5;
    renderProfileComparison();
    updateLocationForScreen('playerprofile', {replace:true});
    $('profileComparison')?.scrollIntoView({block:'start',behavior:'auto'});
    $('comparisonHeading')?.focus({preventScroll:true});
  });

  document.addEventListener("click", event => {
    const trigger = event.target.closest?.("[data-open-player]");
    if (trigger) openProfile(trigger.getAttribute("data-open-player"));
    const setPhoto = event.target.closest?.("[data-player-photo]");
    if (setPhoto) openPhotoPicker(setPhoto.getAttribute("data-player-photo"));
    const clearPhoto = event.target.closest?.("[data-player-photo-remove]");
    if (clearPhoto) removePhotoFlow(clearPhoto.getAttribute("data-player-photo-remove"));
    const hidePlayerButton = event.target.closest?.("[data-player-hide]");
    if (hidePlayerButton) hidePlayerFlow(hidePlayerButton.getAttribute("data-player-hide"));
    const unhidePlayerButton = event.target.closest?.("[data-player-unhide]");
    if (unhidePlayerButton) unhidePlayerFlow(unhidePlayerButton.getAttribute("data-player-unhide"));
    const match = event.target.closest?.("[data-open-match]");
    if (match) openHistoryMatch(match.getAttribute("data-open-match"));
    const performance = event.target.closest?.('[data-player-performance]');
    if (performance && currentProfileId && PLAYER_MATCH_FILTERS.includes(performance.dataset.playerPerformance)) {
      historyPlayerId = String(currentProfileId);
      resetHistoryControls();
      historyPerformanceFilter = performance.dataset.playerPerformance;
      showScreen('history'); setActiveNav('history');
      $('historyTitle')?.focus({preventScroll:true});
    }
    const ranking = event.target.closest?.('[data-ranking-open]');
    if (ranking && ['goals','curStreak','winPct'].includes(ranking.dataset.rankingOpen)) {
      $('lbSort').value = ranking.dataset.rankingOpen;
      $('leaderboardSearch').value = '';
      showScreen('leaderboard'); setActiveNav('leaderboard');
    }
  });

  $("btnPinPlayer")?.addEventListener("click", () => {
    if (!currentProfileId) return;
    const next = pinnedPlayerId === currentProfileId ? null : currentProfileId;
    let saved = false;
    try { saved = writePinnedPlayer(localStorage, next); } catch {}
    if (!saved) return notify(t("pinFailed"), "warning");
    pinnedPlayerId = next;
    renderPinButton();
    notify(t(next ? "pinSaved" : "pinRemoved"));
  });

  $("btnProfileBack")?.addEventListener("click", () => {
    const previous = profileTrail.pop();
    if (previous) {
      restoreProfileContext(previous);
      if (document.getElementById(`screen-${previous.screen}`)?.dataset.admin === "1") {
        showScreen(previous.screen, { scroll: false });
        setActiveNav(isAdmin ? previous.screen : "dashboard");
      } else {
        window.history.pushState(null, "", previous.hash);
        syncScreenFromLocation();
      }
      requestAnimationFrame(() => restoreScrollPosition(previous.scrollY));
      return;
    }
    currentProfileId = null;
    showScreen(profileReturnScreen, { scroll: false });
    const activeScreen = document.querySelector(".screen:not(.hidden)")?.id?.replace("screen-", "") || "dashboard";
    setActiveNav(activeScreen);
    requestAnimationFrame(() => restoreScrollPosition(profileReturnScrollY));
  });

  $("btnCompareProfile")?.addEventListener("click", () => {
    if (!currentProfileId) return;
    comparisonOpen = true;
    renderProfileComparison();
    updateLocationForScreen("playerprofile");
    $("profileComparison")?.scrollIntoView({ block: "start", behavior: prefersReducedMotion() ? "auto" : "smooth" });
    $("cmpPlayerB")?.focus({ preventScroll: true });
  });
  $("profileTabs")?.addEventListener('click', event => {
    const tab = event.target.closest('[data-profile-tab]');
    if (tab) selectProfileTab(tab.dataset.profileTab);
  });
  $("profileTabs")?.addEventListener('keydown', event => {
    const tab = event.target.closest('[data-profile-tab]');
    if (!tab || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const index = PROFILE_TABS.indexOf(tab.dataset.profileTab);
    const forward = event.key === (language === 'ar' ? 'ArrowLeft' : 'ArrowRight');
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? PROFILE_TABS.length - 1 : (index + (forward ? 1 : -1) + PROFILE_TABS.length) % PROFILE_TABS.length;
    selectProfileTab(PROFILE_TABS[next]);
  });
  $('partnershipSort')?.addEventListener('change', () => {
    partnershipSort = $('partnershipSort').value === 'wins' ? 'wins' : 'matches';
    if (currentProfileId) renderTeammates(currentProfileId);
  });
  $("btnCloseComparison")?.addEventListener("click", () => {
    comparisonOpen = false;
    renderProfileComparison();
    updateLocationForScreen("playerprofile");
    updatePageContext("playerprofile");
    $("btnCompareProfile")?.focus({ preventScroll: true });
  });
  $("cmpPlayerB")?.addEventListener("change", handleCompareSelection);
  $("compareResult")?.addEventListener("click", event => {
    const meetingMode = event.target.closest('[data-meetings-mode]');
    if (meetingMode) {
      comparisonMeetingsMode = meetingMode.dataset.meetingsMode === 'together' ? 'together' : 'against';
      comparisonMeetingsLimit = 5;
      renderComparisonMeetings();
      return;
    }
    if (event.target.closest('#btnMoreComparisonMeetings')) {
      const oldLimit = comparisonMeetingsLimit;
      comparisonMeetingsLimit += 5;
      renderComparisonMeetings();
      $('comparisonMeetingsList')?.querySelectorAll('[data-open-match]')[oldLimit]?.focus({preventScroll:true});
      return;
    }
    const button = event.target.closest('[data-compare-scope]');
    if (!button || !['all', 'recent'].includes(button.dataset.compareScope)) return;
    comparisonScope = button.dataset.compareScope;
    updateLocationForScreen('playerprofile', {replace:true});
    renderCompare();
    $("compareResult")?.querySelector(`[data-compare-scope="${comparisonScope}"]`)?.focus({ preventScroll: true });
  });

  $('playerSeason')?.addEventListener('click',e=>{ if(e.target.closest('[data-share-card]')) shareSeasonCard(); });
  document.addEventListener('change',event=>{
    if (!event.target.matches('[data-season]')) return;
    chosenPeriod=event.target.value;
    const screen=event.target.closest('.screen');
    renderScreenContents(screen.id.slice(7));
    screen.querySelector('[data-season]')?.focus({preventScroll:true});
  });
  $("btnShareProfile")?.addEventListener("click", sharePlayerProfile);
  $("btnHistoryReturn")?.addEventListener("click", returnFromMatchHistory);
  $('btnBrowseMatches')?.addEventListener('click', () => {
    historyReturnContext = null;
    historyPlayerId = '';
    resetHistoryControls();
    showScreen('history');
    $('historyTitle')?.focus({preventScroll:true});
  });
  $("btnPlayerHistory")?.addEventListener("click", () => {
    if (!currentProfileId) return;
    historyPlayerId = String(currentProfileId);
    resetHistoryControls();
    showScreen('history'); setActiveNav('history');
  });
  $('profileMonthlyPerformance')?.addEventListener('click', event => {
    const button = event.target.closest('[data-player-month]');
    if (!button || !currentProfileId || !/^\d{4}-(0[1-9]|1[0-2])$/.test(button.dataset.playerMonth)) return;
    historyPlayerId = String(currentProfileId);
    resetHistoryControls();
    renderHistoryOptions();
    $('historyPeriod').value = `month:${button.dataset.playerMonth}`;
    showScreen('history'); setActiveNav('history');
  });
  $("btnShareComparison")?.addEventListener("click", shareComparison);
  $("btnComparisonMeetings")?.addEventListener("click", () => {
    $('comparisonMeetings')?.scrollIntoView({block:'start',behavior:prefersReducedMotion() ? 'auto' : 'smooth'});
    $('comparisonMeetingsTitle')?.focus({preventScroll:true});
  });

  $("playerSearch")?.addEventListener("input", renderPlayerCardsNameOnly);
  $("playerSort")?.addEventListener("change", renderPlayerCardsNameOnly);
  $("playerDirectoryScopes")?.addEventListener("click", event => {
    const button = event.target.closest('[data-directory-scope]');
    if (!button || button.disabled) return;
    playerDirectoryScope = button.dataset.directoryScope === 'latest' ? 'latest' : 'all';
    renderPlayerCardsNameOnly();
  });
  $("btnClearPlayerSearch")?.addEventListener("click", () => {
    $("playerSearch").value = "";
    renderPlayerCardsNameOnly();
    $("playerSearch").focus({preventScroll:true});
  });
  $("historySearch")?.addEventListener("input", () => {
    historyExactDate = '';
    historyVisibleCount = HISTORY_PAGE_SIZE;
    renderMatchHistory();
  });
  $("historyPeriod")?.addEventListener("change", () => {
    historyExactDate = '';
    historyVisibleCount = HISTORY_PAGE_SIZE;
    renderMatchHistory();
  });
  $('historyPlayerFilters')?.addEventListener('click', event => {
    const button = event.target.closest('[data-player-match-filter]');
    if (!button || !historyPlayerId || !PLAYER_MATCH_FILTERS.includes(button.dataset.playerMatchFilter)) return;
    historyPerformanceFilter = button.dataset.playerMatchFilter;
    historyExactDate = '';
    historyVisibleCount = HISTORY_PAGE_SIZE;
    renderMatchHistory();
    $('historyPlayerFilters')?.querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});
  });
  $("historyDateRail")?.addEventListener("click", event => {
    const button = event.target.closest('[data-history-date]');
    if (!button) return;
    historyExactDate = button.dataset.historyDate;
    historyVisibleCount = HISTORY_PAGE_SIZE;
    if (historyExactDate) getFilteredMatches().forEach(match => expandedMatchKeys.add(String(match.matchKey)));
    renderMatchHistory();
    $("historyDateRail")?.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
  });
  $("btnClearHistory")?.addEventListener("click", () => {
    historyPlayerId = ''; resetHistoryControls(); renderMatchHistory(); updateLocationForScreen('history');
    $("historySearch")?.focus({ preventScroll: true });
  });
  $("matchHistoryList")?.addEventListener("click", event => {
    const shareButton = event.target.closest('[data-share-match]');
    if (shareButton) { shareMatch(shareButton.dataset.shareMatch); return; }
    if (event.target.closest("[data-history-more]")) {
      historyVisibleCount += HISTORY_PAGE_SIZE;
      renderMatchHistory();
      return;
    }
    const button = event.target.closest("[data-match-toggle]");
    if (!button || historyMatchKey) return;
    const key = button.dataset.matchToggle;
    const expanded = !expandedMatchKeys.has(key);
    expanded ? expandedMatchKeys.add(key) : expandedMatchKeys.delete(key);
    button.setAttribute("aria-expanded", String(expanded));
    const card = button.closest(".matchCard");
    card?.classList.toggle("expanded", expanded);
    card?.classList.toggle("collapsed", !expanded);
    const details = document.getElementById(button.getAttribute("aria-controls") || "");
    if (details) details.hidden = !expanded;
    if (expanded) community?.refreshHistory();
  });
  $("btnExpandAll")?.addEventListener("click", () => {
    const matches = getFilteredMatches();
    historyVisibleCount = Math.max(HISTORY_PAGE_SIZE, matches.length);
    matches.forEach(match => expandedMatchKeys.add(String(match.matchKey)));
    renderMatchHistory();
  });
  $("btnCollapseAll")?.addEventListener("click", () => {
    expandedMatchKeys.clear();
    historyInitialized = true;
    renderMatchHistory();
  });

  $("profileMates")?.addEventListener("click", event => {
    if (!event.target.closest("[data-toggle-teammates]")) return;
    showAllTeammates = !showAllTeammates;
    if (currentProfileId) renderTeammates(currentProfileId);
    $("profileMates")?.querySelector("[data-toggle-teammates]")?.focus({ preventScroll: true });
  });

  $("btnAdminLogin")?.addEventListener("click", window.__adminLogin);
  $("btnLanguage")?.addEventListener("click", toggleLanguage);
  $("btnExportTop")?.addEventListener("click", window.__exportNow);
  $("btnAddPlayer")?.addEventListener("click", addPlayerSafely);
  $("btnHiddenPlayers")?.addEventListener("click", () => {
    showHiddenPlayers = !showHiddenPlayers;
    renderPlayersAdmin();
    $("btnHiddenPlayers")?.focus({ preventScroll: true });
  });
  for (const [mode, fields] of Object.entries({
    log:['logGoals','logSide','logGoalType','logDate','logPlayer'],
    extra:['extraGoalCount','extraGoalSide','extraGoalType','extraGoalMatch','extraGoalPlayer'],
    edit:['editGoals','editSide','editGoalType','editDate','editPlayer']
  })) for (const field of fields) $(field)?.addEventListener('input',()=>refreshSlots(mode));
  $('playersList')?.addEventListener('submit',async event=>{
    event.preventDefault();
    const form = event.target, id = form.dataset.rename;
    if (!isAdmin || !isDataReady() || !id) return;
    const name = normalizePlayerName(form.elements.player.value);
    if (!name) return notify(t('enterName'),'warning');
    if (rawPlayers.some(p=>String(p.id)!==id && playerNameKey(p.name)===playerNameKey(name))) return notify(t('duplicatePlayer'),'warning');
    const button = form.querySelector('button');
    button.disabled = true;
    try {
      await updateDoc(doc(db,'players',id),{name});
      notify(t('saved'));
      form.parentElement.open = false;
    } catch { notify(t('saveFailed'),'error'); }
    finally { button.disabled = false; }
  });
  $('entryFilterDate')?.addEventListener('change',renderLogs);
  $('squadEntry')?.addEventListener('toggle',renderTeamRoster);
  $('teamRoster')?.addEventListener('input',event=>{
    if (event.target.matches('[type=number]')) event.target.closest('.team-row').querySelector('[type=checkbox]').checked = true;
    if (!event.target.matches('select')) refreshTeamSlots();
  });
  $('saveTeam')?.addEventListener('click',saveTeam);
  $('logDate')?.addEventListener('change',()=>{
    if (teamBusy) return;
    $('teamStatus').textContent = '';
    $('teamRoster').replaceChildren();
    renderTeamRoster();
  });
  $('logSide')?.addEventListener('change',()=>refreshTeamSlots());
  document.querySelector('.admin-hub')?.addEventListener('click', event=>{
    const action = event.target.closest('[data-hub]')?.dataset.hub;
    if (!isAdmin || !action) return;
    if (action === 'export') return exportJSON();
    if (action === 'playersList') return $('playersList').scrollIntoView({block:'start'});
    showScreen(action);
  });
  $("btnAddLog")?.addEventListener("click", addLogSafely);
  $('btnAddGoals')?.addEventListener('click', addGoalsSafely);
  $('extraGoalMatch')?.addEventListener('change', renderGoalAdditionForm);
  $('extraGoalPlayer')?.addEventListener('change', renderGoalAdditionForm);
  $("lbSort")?.addEventListener("change", renderLeaderboard);
  $("leaderboardSearch")?.addEventListener("input", renderLeaderboard);
  $("tableSearch")?.addEventListener("input", renderTable);
  $('tableViews')?.addEventListener('click', event => {
    const button = event.target.closest('[data-table-view]');
    const wrap = $('tableBody')?.closest('.tablewrap');
    if (!button || !wrap) return;
    const view = button.dataset.tableView;
    if (view !== 'all' && !Object.prototype.hasOwnProperty.call(TABLE_VIEWS, view)) return;
    wrap.dataset.columnView = view;
    if (view !== 'all') $('tableSort').value = {results:'winPct',attack:'goals',awards:'votingPoints'}[view];
    renderTable();
    restoreTableScrollPosition(wrap, directionFor(language));
  });
  for (const [id, selectId, render] of [['leaderboardShortcuts', 'lbSort', renderLeaderboard], ['tableShortcuts', 'tableSort', renderTable]]) {
    $(id)?.addEventListener('click', event => {
      const button = event.target.closest('[data-ranking-sort]');
      const select = $(selectId);
      if (!button || !select || ![...select.options].some(option => option.value === button.dataset.rankingSort)) return;
      select.value = button.dataset.rankingSort;
      render();
      $(id)?.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
      const wrap = $('tableBody')?.closest('.tablewrap');
      if (id === 'tableShortcuts') restoreTableScrollPosition(wrap, directionFor(language));
    });
  }
  $("btnLeaderboardDetails")?.addEventListener("click", () => {
    const expanded = $("btnLeaderboardDetails").getAttribute('aria-pressed') !== 'true';
    $("btnLeaderboardDetails").setAttribute('aria-pressed',String(expanded));
    $("leaderboardList")?.classList.toggle('show-details',expanded);
  });
  $("tableSort")?.addEventListener("change", () => {
    renderTable();
    const wrap = $('tableBody')?.closest('.tablewrap');
    restoreTableScrollPosition(wrap, directionFor(language));
  });
  document.addEventListener('click', event => {
    const trigger = event.target.closest?.('[data-award-table]');
    if (!trigger || !AWARD_SORT_KEYS.includes(trigger.dataset.awardTable)) return;
    $("tableSort").value = trigger.dataset.awardTable;
    if ($("lbSort") && [...$("lbSort").options].some(option => option.value === trigger.dataset.awardTable)) $("lbSort").value = trigger.dataset.awardTable;
    if ($("tableSearch")) $("tableSearch").value = "";
    showScreen('leaderboard'); setActiveNav('leaderboard');
    $("tableSort").focus({preventScroll:true});
  });
  $("btnExport")?.addEventListener("click", () => isAdmin && exportJSON());
  $("btnReset")?.addEventListener("click", () => {
    if (!isAdmin) return notify(t("adminRequired"), "warning");
    $("resetPhrase").value = "";
    $("btnResetConfirm").disabled = true;
    openModal("resetModal", "resetPhrase");
  });

  setupModals();

  window.addEventListener("hashchange", () => {
    if (window.location.hash === "#mainContent") return;
    syncScreenFromLocation();
  });

  onAuthStateChanged(auth, async user => {
    const email = String(user?.email || "").trim().toLowerCase();
    isAdmin = !!user && email === ADMIN_EMAIL.toLowerCase();
    document.body.classList.toggle("is-admin", isAdmin);
    updateAuthButton();
    updateDataActionState();

    community?.onAuth(user, isAdmin);
    highlights?.render();
    if (user && !isAdmin && !communityEnabled) {
      notify(t("invalidAdmin"), "error");
      await signOut(auth).catch(console.error);
    }

    const openAdminScreen = document.querySelector(".screen:not(.hidden)[data-admin='1']");
    if (openAdminScreen && !isAdmin) {
      showScreen("dashboard");
      setActiveNav("dashboard");
    }
  });

  startDataSubscriptions();

  syncScreenFromLocation();

  // The native builder removes this entire branch; website caching is unchanged.
  if ((typeof __FUTBOLISTA_PACKAGED__ === "undefined" || !__FUTBOLISTA_PACKAGED__) && "serviceWorker" in navigator && !localEmulator && !isNativeApp()) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js?v=500432").catch(error => console.warn("Service worker registration failed:", error));
    }, { once: true });
  }
});


/* =========================================================
   SAFE INPUT
========================================================= */

async function addPlayerSafely() {

  if (!isAdmin) {
    return notify(t("adminRequired"), "warning");

  }


  if (addPlayerBusy) {

    return;

  }

  if (!isDataReady()) {
    return notify(t("dataStillLoading"), "warning");
  }

  const name = normalizePlayerName($("playerName")?.value);


  if (!name) {
    return notify(t("enterName"), "warning");

  }


  const normalizedNameKey = playerNameKey(name);

  const exists = rawPlayers.some(p => playerNameKey(p.name) === normalizedNameKey)
    || pendingPlayerNames.has(normalizedNameKey);


  if (exists) {
    return notify(t("duplicatePlayer"), "warning");

  }


  const btn =
    $("btnAddPlayer");


  addPlayerBusy = true;

  pendingPlayerNames.add(normalizedNameKey);


  setButtonBusy(
    btn,
    true,
    t("adding")
  );


  try {

    await addDoc(
      playersRef,
      {
        name,
        createdAt: Date.now()
      }
    );


    if ($("playerName")) {

      $("playerName").value = "";

    }

    notify(t("playerAdded", { name }));


  } catch (e) {

    pendingPlayerNames.delete(normalizedNameKey);

    console.error(e);


    notify(t("playerAddFailed"), "error");


  } finally {

    addPlayerBusy = false;


    setButtonBusy(
      btn,
      false,
      t("addPlayer")
    );

  }

}


/* =========================================================
   SAFE MATCH ENTRY
========================================================= */

function slotMarkup(parts, log, saved, original = []) {
  if (log.ownGoal || !Number.isInteger(log.goals) || log.goals < 1 || log.goals > 99) return '';
  const options = assistProviders(parts, log).filter(p =>
    model.playerById.get(p.playerId)?.hidden !== true || original.includes(p.playerId));
  if (!options.length) return '<p class="subnote">' + esc(t('recordedFirst')) + '</p>';
  return Array.from({length:log.goals}, (_, i) =>
    '<label class="field"><span>' + esc(t('assistGoal',{n:i+1})) + '</span><select class="select" data-assist>' +
    '<option value="">' + esc(t('noAssist')) + '</option>' + options.filter(p =>
      model.playerById.get(p.playerId)?.hidden !== true || original[i] === p.playerId).map(p =>
      '<option value="'+esc(p.playerId)+'"'+(saved[i] === p.playerId ? ' selected' : '')+'>'+esc(playerName(p.playerId))+'</option>'
    ).join('') + '</select></label>').join('');
}

function readSlots(box) {
  return [...box.querySelectorAll('[data-assist]')].map(select => select.value || null);
}

function refreshSlots(mode, initial) {
  const box = $(mode+'Assists');
  if (!box || !isAdmin) return;
  const edit = mode === 'edit' ? entryById(editingEntryId) : null;
  const prefix = mode === 'extra' ? 'extraGoal' : mode;
  const side = $(prefix+'Side').value;
  const key = mode === 'extra' ? $('extraGoalMatch').value : edit?.matchId || $(prefix+'Date').value;
  const log = {date:key, playerId:$(prefix+'Player').value, side,
    goals:Number($(mode === 'extra' ? 'extraGoalCount' : prefix+'Goals').value),
    ownGoal:$(mode === 'extra' ? 'extraGoalType' : prefix+'GoalType').value === 'own'};
  const signature = JSON.stringify([key,log.playerId,side]);
  const saved = initial ?? (box.dataset.owner === signature ? readSlots(box) : []);
  box.dataset.owner = signature;
  box.innerHTML = slotMarkup(model.byMatch.get(key) || [], log, saved,
    edit && key === matchKeyOf(edit) && log.playerId === String(edit.playerId) ? edit.assistIds : []);
}

function attachSlots(mode, entry, original = {}) {
  const box = $(mode+'Assists');
  if (!box) return;
  const log = {...original, ...entry, assistIds:readSlots(box)};
  const slots = assistSlots(model.byMatch.get(matchKeyOf(log)) || [], log, true);
  if (slots.some((id,i)=>id && model.playerById.get(id)?.hidden === true &&
      (original.assistIds?.[i] !== id || matchKeyOf(log) !== matchKeyOf(original) || log.playerId !== original.playerId))) {
    throw Error('invalidAssist');
  }
  if (slots.some(Boolean) || original.assistIds) entry.assistIds = slots;
}

let teamBusy = false;
function teamRows() {
  return [...$('teamRoster').querySelectorAll('[data-team-player]')];
}

function renderTeamRoster() {
  if (teamBusy || !isAdmin || !$('squadEntry')?.open) return;
  const date = $('logDate').value;
  const box = $('teamRoster');
  const drafts = new Map(teamRows().map(el => [el.dataset.teamPlayer, {
    checked:el.querySelector('[type=checkbox]').checked, goals:el.querySelector('[type=number]').value, slots:readSlots(el)
  }]));
  const taken = new Set((model.byMatch.get(date) || []).map(p=>p.playerId));
  box.innerHTML = '<p class="subnote">'+esc(t('teamPick'))+'</p>' +
    players.filter(p=>p.hidden !== true && !taken.has(String(p.id))).map(p=>{
      const draft = drafts.get(String(p.id));
      return '<div class="team-row" data-team-player="'+esc(p.id)+'"><label><input type="checkbox" '+(draft?.checked?'checked':'')+'>'+esc(p.name)+'</label>'+
        '<input class="input" type="number" min="0" max="99" inputmode="numeric" aria-label="'+esc(p.name+' · '+t('goals'))+'" value="'+esc(draft?.goals || '0')+'"><div class="assist-grid"></div></div>';
    }).join('');
  refreshTeamSlots(drafts);
}

function teamEntries() {
  return teamRows().filter(el=>el.querySelector('[type=checkbox]').checked).map(el=>({
    playerId:el.dataset.teamPlayer, date:$('logDate').value, result:$('logResult').value,
    side:$('logSide').value, goals:el.querySelector('[type=number]').valueAsNumber, ownGoal:false
  }));
}

function refreshTeamSlots(drafts) {
  const entries = teamEntries();
  const date = $('logDate').value;
  const parts = [...(model.byMatch.get(date) || []), ...entries.map(e=>({...e,matchKey:date}))];
  for (const el of teamRows()) {
    const entry = entries.find(e=>e.playerId===el.dataset.teamPlayer);
    const box = el.querySelector('.assist-grid');
    box.innerHTML = entry ? slotMarkup(parts,entry,drafts?.get(entry.playerId)?.slots || readSlots(box)) : '';
  }
  return parts;
}

async function saveTeam() {
  if (!isAdmin || teamBusy || addLogBusy || !community || !isDataReady()) return;
  const entries = teamEntries(), first = entries[0];
  if (!first) return notify(t('choosePlayer'),'warning');
  if (!isValidISODate(first.date)) return notify(t('invalidDate'),'warning');
  if (entries.some(e=>!Number.isInteger(e.goals)||e.goals<0||e.goals>99)) return notify(t('invalidGoals'),'warning');
  const parts = refreshTeamSlots();
  if (entries.length>100) return notify(t('sessionTooLarge'),'warning');
  for (const entry of entries) {
    const row = teamRows().find(el=>el.dataset.teamPlayer===entry.playerId);
    entry.assistIds = readSlots(row);
    if (!entry.assistIds.some(Boolean)) delete entry.assistIds;
    else assistSlots(parts,entry,true);
  }
  if (!window.confirm(t('confirmTeam',{count:entries.length,date:first.date,team:teamLabel(first.side),result:t(first.result)}))) return;
  teamBusy = true;
  $('squadEntry').inert = true;
  for (const id of ['logDate','logSide','logResult','saveTeam']) $(id).disabled = true;
  let count = 0;
  try {
    // The existing voting rules require a single opening entry. Save in order,
    // leaving only uncommitted rows selected if the network drops.
    for (const entry of entries) {
      if (!isAdmin || model.playerById.get(entry.playerId)?.hidden === true ||
          model.byMatch.get(entry.date)?.some(p=>p.playerId===entry.playerId)) throw Error('duplicate');
      await community.saveMatchEntry({...entry,createdAt:Date.now()});
      teamRows().find(el=>el.dataset.teamPlayer===entry.playerId)?.remove();
      $('teamStatus').textContent = t('teamProgress',{count:++count,total:entries.length});
    }
    notify(t('saved'));
  } catch {
    notify(t('saveFailed')+' · '+t('teamProgress',{count,total:entries.length}),'error');
  } finally {
    teamBusy = false;
    $('squadEntry').inert = false;
    for (const id of ['logDate','logSide','logResult','saveTeam']) $(id).disabled = false;
    renderTeamRoster();
  }
}

async function addLogSafely() {
  if (teamBusy) return;

  if (!isAdmin) {
    return notify(t("adminRequired"), "warning");

  }


  /*
    Protect against rapid double-click
    creating duplicate Firestore docs.
  */

  if (addLogBusy) {

    return;

  }

  if (!isDataReady()) {
    return notify(t("dataStillLoading"), "warning");
  }


  const playerId =
    $("logPlayer")?.value || "";


  if (!playerId) {
    return notify(t("choosePlayer"), "warning");

  }

  if (!players.some(player => player.hidden !== true && String(player.id) === String(playerId))) {
    return notify(t("choosePlayer"), "warning");
  }


  const goals =
    clampInt(
      $("logGoals")?.value,
      0,
      99
    );

  const goalsInput = Number($(`logGoals`)?.value);

  if (!Number.isInteger(goalsInput) || goalsInput < 0 || goalsInput > 99) {
    return notify(t("invalidGoals"), "warning");
  }


  const result =
    $("logResult")?.value
    ||
    "win";


  const side =
    $("logSide")?.value
    ||
    "A";


  const ownGoal =
    (
      $("logGoalType")?.value
      ||
      "normal"
    )
    ===
    "own";


  const date =
    $("logDate")?.value
    ||
    localISODate();

  if (!isValidISODate(date)) {
    return notify(t("invalidDate"), "warning");
  }

  if (!["win", "draw", "loss"].includes(result) || !["A", "B"].includes(side)) {
    return notify(t("invalidSelection"), "warning");
  }

  const pendingKey = `${date}::${playerId}::${ownGoal ? "own" : "normal"}`;

  if (pendingLogTypes.has(pendingKey)) {
    return notify(t("alreadySaving"), "warning");
  }


  /*
    Existing raw entries for
    this player + match.
  */

  const samePlayerMatch =
    rawLogs.filter(
      l => !isGoalAddition(l) &&

        String(
          l.playerId
        )
        ===
        String(
          playerId
        )

        &&

        String(
          l.date || ""
        )
        .trim()

        ===
        date
    );


  /*
    Normal + Own Goal is allowed.

    Normal + Normal is NOT allowed.

    Own Goal + Own Goal is NOT allowed.
  */

  const sameTypeExists =
    samePlayerMatch.some(
      l =>
        isOwnGoal(l)
        ===
        ownGoal
    );


  if (sameTypeExists) {

    const typeName =
      ownGoal
        ? t("ownGoal")
        : t("normal");


    return notify(t("duplicateEntry", { type: typeName }), "warning");

  }


  /*
    If the other goal type
    already exists, result/team
    must remain identical.
  */

  if (samePlayerMatch.length) {

    const existing =
      samePlayerMatch
        .slice()
        .sort(
          compareRawLogsNewestFirst
        )[0];


    if (
      normalizeResult(existing)
      !==
      result

      ||

      normalizeSide(existing)
      !==
      side
    ) {

      return notify(t("metadataMismatch"), "warning");

    }

  }


  const btn =
    $("btnAddLog");


  addLogBusy = true;

  pendingLogTypes.add(pendingKey);


  setButtonBusy(
    btn,
    true,
    t("saving")
  );


  try {

    const entry = {
        playerId,
        goals,
        result,
        side,
        ownGoal,
        date,
        createdAt: Date.now()
      };
    attachSlots('log',entry);
    if (community) await community.saveMatchEntry(entry);
    else await addDoc(logsRef,entry);

    if ($("logGoals")) $("logGoals").value = "0";
    if ($("logGoalType")) $("logGoalType").value = "normal";
    refreshSlots("log",[]);
    notify(t("saved"));


  } catch (e) {

    pendingLogTypes.delete(pendingKey);

    console.error(e);


    notify(t("saveFailed"), "error");


  } finally {

    addLogBusy = false;


    setButtonBusy(
      btn,
      false,
      t("saveEntry")
    );

  }

}


function setButtonBusy(
  btn,
  busy,
  text
) {

  if (!btn) {

    return;

  }


  btn.disabled =
    busy;


  btn.textContent =
    text;

  updateDataActionState();
}

/* Goal-only additions keep the original appearance, result and voting intact. */
function renderGoalAdditionForm() {
  const matchSelect = $('extraGoalMatch'), playerSelect = $('extraGoalPlayer');
  if (!matchSelect || !playerSelect || !isAdmin) return;
  const setOptions = (select, html) => {
    if (select.dataset.options === html) return;
    const value = select.value;
    select.innerHTML = html;
    select.dataset.options = html;
    if ([...select.options].some(option => option.value === value)) select.value = value;
  };
  const matches = getSortedMatches();
  const dateCounts = new Map();
  matches.forEach(match => dateCounts.set(match.date, (dateCounts.get(match.date) || 0) + 1));
  setOptions(matchSelect, `<option value="">${esc(t('chooseRecordedMatch'))}</option>` + matches.map(match =>
    `<option value="${esc(match.matchKey)}">${esc(formatMatchDate(match.date))}${dateCounts.get(match.date) > 1 ? ` · ${esc(match.matchKey)}` : ''}</option>`).join(''));
  const match = model.matchSummaries.get(matchSelect.value);
  const parts = (match?.parts || []).filter(part => model.playerById.has(part.playerId) && model.playerById.get(part.playerId).hidden !== true)
    .slice().sort((a, b) => playerName(a.playerId).localeCompare(playerName(b.playerId)));
  setOptions(playerSelect, `<option value="">${esc(t('selectPlayer'))}</option>` + parts.map(part =>
    `<option value="${esc(part.playerId)}">${esc(playerName(part.playerId))}</option>`).join(''));
  const part = parts.find(row => row.playerId === playerSelect.value);
  if ($('extraGoalRecord')) $('extraGoalRecord').textContent = part
    ? t('additionalKeepsResult', { team: teamLabel(part.side), result: t(part.result) }) : t('additionalNeedsAppearance');
  updateGoalAdditionState();
}

function updateGoalAdditionState() {
  const available = isAdmin && isDataReady() && !addGoalsBusy;
  for (const id of ['extraGoalMatch', 'extraGoalPlayer', 'extraGoalSide', 'extraGoalType', 'extraGoalCount']) {
    if ($(id)) $(id).disabled = !available;
  }
  const selected = model.byMatch.get($('extraGoalMatch')?.value)?.some(part => part.playerId === $('extraGoalPlayer')?.value);
  if ($('btnAddGoals')) {
    $('btnAddGoals').disabled = !available || !selected;
    $('btnAddGoals').textContent = t(addGoalsBusy ? 'saving' : 'saveAdditionalGoals');
  }
}

async function addGoalsSafely() {
  if (!isAdmin) return notify(t('adminRequired'), 'warning');
  if (addGoalsBusy) return;
  if (!isDataReady()) return notify(t('dataStillLoading'), 'warning');
  let prepared;
  try {
    prepared = prepareGoalAddition(model, rawLogs, { matchKey: $('extraGoalMatch')?.value,
      playerId: $('extraGoalPlayer')?.value, goals: $('extraGoalCount')?.value,
      side: $('extraGoalSide')?.value, ownGoal: $('extraGoalType')?.value === 'own' });
    attachSlots('extra',prepared.entry);
  } catch (error) { return notify(t(error.message), 'warning'); }
  const signature = JSON.stringify(prepared);
  if (goalAdditionRequest?.signature !== signature) goalAdditionRequest = {
    signature, reference: doc(logsRef), sourceId: prepared.sourceId, entry: { ...prepared.entry, createdAt: Date.now() }
  };
  const request = goalAdditionRequest;
  addGoalsBusy = true;
  updateGoalAdditionState();
  try {
    await runTransaction(db, async transaction => {
      const source = await transaction.get(doc(logsRef, request.sourceId));
      const existing = await transaction.get(request.reference);
      const action = validateGoalAdditionSave(source.exists() ? source.data() : null, request.entry,
        existing.exists() ? existing.data() : null);
      if (action === 'create') transaction.set(request.reference, request.entry);
    });
    goalAdditionRequest = null;
    if ($('extraGoalCount')) $('extraGoalCount').value = '1';
    refreshSlots('extra',[]);
    notify(t('additionalGoalsSaved'));
  } catch (error) {
    console.error('Goal addition failed:', error);
    notify(t(['additionalNeedsAppearance', 'additionalSaveConflict'].includes(error.message) ? error.message : 'saveFailed'), 'error');
  } finally {
    addGoalsBusy = false;
    updateGoalAdditionState();
  }
}


/* =========================================================
   FIREBASE ERROR
========================================================= */

function isDataReady() {
  return playersLoaded && logsLoaded && !loadError;
}


function updateDataActionState() {
  const unavailable = !isAdmin || !isDataReady();
  for (const id of ["btnExportTop", "btnExport", "btnAddPlayer", "btnAddLog"]) {
    const button = $(id);
    if (!button) continue;
    button.disabled = unavailable
      || ((id === "btnExportTop" || id === "btnExport") && exportBusy)
      || (id === "btnAddPlayer" && addPlayerBusy)
      || (id === "btnAddLog" && addLogBusy);
  }
  updateGoalAdditionState();
}


function startDataSubscriptions(retry = false) {
  const generation = ++snapshotGeneration;
  unsubscribePlayers?.();
  unsubscribeLogs?.();
  unsubscribePlayers = null;
  unsubscribeLogs = null;
  playersLoaded = false;
  logsLoaded = false;
  loadError = false;
  retryingData = retry;
  updateDataActionState();
  updateDataStatus();

  let nextPlayers = players;
  let nextLogs = rawLogs;
  const acceptedSnapshot = () => generation === snapshotGeneration && !loadError;
  const receivedSnapshot = () => {
    if (isDataReady()) {
      rawPlayers = nextPlayers;
      players = resolvePublicPlayers(rawPlayers, publicProfiles);
      rawLogs = nextLogs;
      retryingData = false;
    }
    updateDataActionState();
    scheduleRender();
  };
  const failedSnapshot = error => handleSnapshotError(error, generation);

  // No orderBy: legacy documents without createdAt remain readable.
  try {
    unsubscribePlayers = onSnapshot(playersRef, snap => {
      if (!acceptedSnapshot()) return;
      nextPlayers = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) =>
        Number(a.createdAt || 0) - Number(b.createdAt || 0)
        || String(a.name || "").localeCompare(String(b.name || ""))
      );
      playersLoaded = true;
      nextPlayers.forEach(player => pendingPlayerNames.delete(playerNameKey(player.name)));
      receivedSnapshot();
    }, failedSnapshot);

    unsubscribeLogs = onSnapshot(logsRef, snap => {
      if (!acceptedSnapshot()) return;
      nextLogs = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort(compareRawLogsNewestFirst);
      logsLoaded = true;
      nextLogs.forEach(log => {
        const type = isOwnGoal(log) ? "own" : "normal";
        pendingLogTypes.delete(`${matchKeyOf(log)}::${String(log.playerId || "")}::${type}`);
      });
      receivedSnapshot();
    }, failedSnapshot);
  } catch (error) {
    failedSnapshot(error);
  }
}


function handleSnapshotError(error, generation = snapshotGeneration) {
  if (generation !== snapshotGeneration || loadError) return;
  loadError = true;
  retryingData = false;
  updateDataActionState();
  notify(t("loadFailed"), "error");
  console.error("Firebase snapshot error:", error);
  scheduleRender();
}


function updateDataStatus() {
  if ($('profileLoading')) $('profileLoading').hidden = hasDataModel || loadError;
  let banner = $("dataStatusBanner");
  if (!loadError && !retryingData) {
    if (banner?.contains(document.activeElement)) $("mainContent")?.focus({ preventScroll: true });
    banner?.remove();
    return;
  }
  if (!banner) {
    banner = document.createElement("aside");
    banner.id = "dataStatusBanner";
    banner.className = "data-status-banner";
    banner.setAttribute("role", "status");
    banner.setAttribute("aria-live", "polite");
    banner.innerHTML = `<div class="data-status-copy"><strong id="dataStatusTitle"></strong><p id="dataStatusMessage"></p></div><button id="btnRetryData" type="button" class="btn btn-quiet" data-retry-data></button>`;
    banner.addEventListener("click", event => {
      if (event.target.closest?.("[data-retry-data]") && loadError) startDataSubscriptions(true);
    });
    $("mainContent")?.prepend(banner);
  }
  banner.classList.toggle("is-retrying", retryingData);
  $("dataStatusTitle").textContent = t(retryingData ? "retryingData" : "noData");
  $("dataStatusMessage").textContent = t(retryingData ? "dataStillLoading" : "loadFailed");
  $("btnRetryData").textContent = t(retryingData ? "retryingData" : "retryData");
  $("btnRetryData").disabled = retryingData;
}


/* =========================================================
   RENDER QUEUE
========================================================= */

/* =========================================================
   NAVIGATION
========================================================= */

function syncScreenFromLocation() {
  const previousScreen = document.querySelector(".screen:not(.hidden)")?.id?.replace("screen-", "") || "";
  for (let index = profileTrail.length - 1; index >= 0; index--) {
    if (profileTrail[index].hash === window.location.hash) {
      restoreProfileContext(profileTrail[index]);
      profileTrail.length = index;
      break;
    }
  }
  const route = parseAppRoute(window.location.hash);
  currentProfileId = route.screen === "playerprofile" ? route.playerId : null;
  currentProfileTab = normalizeProfileTab(route.profileTab);
  comparisonOpen = route.comparison === true;
  comparisonPlayerId = route.comparisonPlayerId || "";
  comparisonScope = route.comparisonScope === 'recent' ? 'recent' : 'all';
  if (route.screen === 'playerprofile') renderProfilePanels();
  if (route.screen === 'history') {
    if (historyPlayerId !== (route.historyPlayerId || '') || historyMatchKey !== (route.historyMatchKey || '')) resetHistoryControls();
    historyPlayerId = route.historyPlayerId || '';
    historyMatchKey = route.historyMatchKey || '';
  }
  showScreen(route.screen, { scroll: false, updateRoute: false });
  setActiveNav(route.screen === "playerprofile" ? "playerstats" : route.screen);

  const activeScreen = document.querySelector(".screen:not(.hidden)")?.id?.replace("screen-", "");
  if (activeScreen !== route.screen) return;

  const canonical = route.screen === "playerprofile" && comparisonOpen
    ? currentComparisonRoute()
    : route.screen === 'history' && historyMatchKey ? matchRouteFor(historyMatchKey)
    : appRouteFor(route.screen, route.screen === 'history' ? historyPlayerId : route.playerId, currentProfileTab);
  if (window.location.hash !== canonical) window.history.replaceState(null, "", canonical);
  for (let index = profileTrail.length - 1; index >= 0; index--) {
    if (profileTrail[index].hash === canonical) { profileTrail.length = index; break; }
  }

  if (previousScreen === "playerprofile" && route.screen === profileReturnScreen) {
    requestAnimationFrame(() => restoreScrollPosition(profileReturnScrollY));
  } else if (previousScreen === "playerprofile" && route.screen === "playerstats") {
    requestAnimationFrame(() => restoreScrollPosition(playerDirectoryScrollY));
  } else if (previousScreen && previousScreen !== route.screen) {
    window.scrollTo({ top: 0, behavior: "auto" });
  }
}


function updateLocationForScreen(name, { replace = false } = {}) {
  const section = document.getElementById(`screen-${name}`);
  if (!section || section.dataset.admin === "1") return;
  const nextHash = name === "playerprofile" && comparisonOpen
    ? currentComparisonRoute()
    : name === 'history' && historyMatchKey ? matchRouteFor(historyMatchKey)
    : appRouteFor(name, name === "playerprofile" ? currentProfileId : name === 'history' ? historyPlayerId : "", currentProfileTab);
  if (window.location.hash === nextHash) return;
  window.history[replace ? "replaceState" : "pushState"](null, "", nextHash);
}


function currentComparisonRoute() { return compareRouteFor(currentProfileId, comparisonPlayerId, comparisonScope); }

function restoreProfileContext(previous) {
  if (previous?.screen !== 'playerprofile') return;
  showAllTeammates = previous.showAllTeammates === true;
  partnershipSort = previous.partnershipSort === 'wins' ? 'wins' : 'matches';
}

function showScreen(
  name,
  { scroll = true, updateRoute = true, replaceRoute = false } = {}
) {

  if (name === "table") name = "leaderboard";

  let target = document.getElementById(`screen-${name}`);
  if (!target || (target.dataset.admin === "1" && !isAdmin)) {
    name = "dashboard";
    target = document.getElementById("screen-dashboard");
  }
  if (name !== 'history' && name !== 'playerprofile') historyReturnContext = null;

  document
    .querySelectorAll(".screen")
    .forEach(
      s =>
        s.classList.add(
          "hidden"
        )
    );


  target?.classList.remove("hidden");

  updatePageContext(name);
  if (name === 'account' && !communityEnabled) { showScreen('dashboard', { scroll: false, replaceRoute: true }); return; }

  renderScreenContents(name);

  if (updateRoute) updateLocationForScreen(name, { replace: replaceRoute });
  community?.render();
  renderAccountPhoto();
  applyPlayerPhotos();

  if (scroll) {
    window.scrollTo({
      top: 0,
      behavior: prefersReducedMotion() ? "auto" : "smooth"
    });
  }

}


function updatePageContext(screen, customLabel = "") {
  const titleKeys = {
    dashboard: "dashboardTitle",
    leaderboard: "leaderboard",
    table: "statsTable",
    playerstats: "playerStats",
    history: historyMatchKey ? 'matchDetails' : 'history',
    players: "managePlayers",
    matches: "matchEntry",
    settings: "settings",
    account: "account"
  };
  const player = screen === "playerprofile"
    ? model.playerById?.get(String(currentProfileId || ""))
    : null;
  const label = customLabel || player?.name || t(titleKeys[screen] || (screen === "playerprofile" ? "profile" : "dashboardTitle"));
  document.title = `${label} · Futbolista`;
  const status = $("routeStatus");
  if (status && status.textContent !== label) status.textContent = label;
}


function setActiveNav(
  name
) {

  if (name === "table") name = "leaderboard";
  if (name === "playerprofile") name = "playerstats";
  if (["account", "players", "matches", "settings"].includes(name)) name = "more";

  document
    .querySelectorAll(
      ".navbtn"
    )
    .forEach(
      b => {
        b.classList.remove("active");
        b.removeAttribute("aria-current");
      }
    );


  const el =
    document.querySelector(
      `.navbtn[data-nav="${name}"]`
    );


  el?.classList.add(
    "active"
  );

  el?.setAttribute("aria-current", "page");


  const scroller =
    document.querySelector(
      ".bottomnav-inner"
    );


  if (
    scroller &&
    el &&
    scroller.scrollWidth >
    scroller.clientWidth
  ) {

    el.scrollIntoView({
      behavior: prefersReducedMotion() ? "auto" : "smooth",
      block: "nearest",
      inline: "center"
    });

  }

}


function prefersReducedMotion() {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
}


function restoreScrollPosition(top) {
  document.documentElement.classList.add("restoring-scroll");
  window.scrollTo({ top, behavior: "auto" });
  requestAnimationFrame(() => document.documentElement.classList.remove("restoring-scroll"));
}


/* =========================================================
   LEGACY SUPPORT
========================================================= */

function normalizeResult(
  l
) {

  if (
    l?.result === "win"
    ||
    l?.result === "draw"
    ||
    l?.result === "loss"
  ) {

    return l.result;

  }


  /*
    Old logs used:
    win: true / false
  */

  if (
    typeof l?.win
    ===
    "boolean"
  ) {

    return l.win
      ? "win"
      : "loss";

  }


  return "loss";

}


function normalizeSide(
  l
) {

  if (
    l?.side === "A"
    ||
    l?.side === "B"
  ) {

    return l.side;

  }


  /*
    Legacy fallback.
  */

  const r =
    normalizeResult(l);


  if (
    r === "win"
  ) {

    return "A";

  }


  if (
    r === "loss"
  ) {

    return "B";

  }


  return "A";

}


function isOwnGoal(
  l
) {

  return l?.ownGoal === true;

}


/* =========================================================
   MATCH ID
========================================================= */

function matchKeyOf(
  l
) {

  const date =
    String(
      l?.date || ""
    )
    .trim();


  /*
    Forward compatible.

    If matchId is added someday,
    the engine already supports it.

    Current data continues using date.
  */

  const matchId =
    String(
      l?.matchId || ""
    )
    .trim();


  return (
    matchId
    ||
    date
  );

}


/* =========================================================
   STATS MODEL
========================================================= */

function emptyStats() {

  return {

    matches: 0,

    wins: 0,

    draws: 0,

    losses: 0,

    goals: 0,

    winPct: 0,

    gpm: 0,

    current: 0,

    best: 0

  };

}


function emptyModel() {

  return {

    participations: [],

    byPlayer:
      new Map(),

    byMatch:
      new Map(),

    matchSummaries:
      new Map(),

    stats: {},

    forms: {},

    totalMatches: 0,

    minEligibleMatches: 1,

    eligibleIds:
      new Set()

  };

}


/* =========================================================
   MAIN RENDER
========================================================= */

function renderAll() {

  updateDataStatus();

  if (loadError) {
    renderLoadFailure(document.querySelector(".screen:not(.hidden)")?.id?.replace("screen-", "") || "dashboard");
    return;
  }

  if (!playersLoaded || !logsLoaded) {
    return;
  }

  /*
    One model calculation
    for the entire app.
  */

  model =
    buildFootballDataModel(players, rawLogs);

  hasDataModel = true;


  renderLogPlayerOptions();

  renderCompareOptions();

  const activeScreen = document.querySelector(".screen:not(.hidden)")?.id?.replace("screen-", "") || "dashboard";

  renderScreenContents(activeScreen);
  community?.render();
  renderAccountPhoto();
  applyPlayerPhotos();

}


function renderScreenContents(screen) {

  updateDataStatus();
  if (screen === "account") { community?.render(); return; }
  if (!hasDataModel) {
    if (loadError) return renderLoadFailure(screen);
    if (!isDataReady()) return;
  }

  if (screen === "dashboard") {
    renderInForm();
    renderPlayerOfMonth();
    renderDashboard();
  } else if (screen === "leaderboard" || screen === "table") {
    renderLeaderboard();
    renderTable();
  } else if (screen === "playerstats") {
    renderPlayerCardsNameOnly();
  } else if (screen === "playerprofile" && currentProfileId) {
    renderPlayerProfile(currentProfileId);

  } else if (screen === "history") {
    renderMatchHistory();
  } else if (screen === "players") {
    renderPlayersAdmin();
  } else if (screen === "matches") {
    renderLogs();
    renderGoalAdditionForm();
    refreshSlots('log');
    refreshSlots('extra');
    renderTeamRoster();
  }

  document.querySelectorAll(`#screen-${screen} .skeleton-list`).forEach(element => {
    element.classList.remove("skeleton-list");
    element.removeAttribute("aria-busy");
  });
  highlights?.render();
  applyPlayerPhotos();

}


function renderLoadFailure(screen) {
  updateDataStatus();
  if (hasDataModel) return;
  document.querySelectorAll(`#screen-${screen} .skeleton-list`).forEach(element => {
    element.classList.remove("skeleton-list");
    element.removeAttribute("aria-busy");
    element.innerHTML = emptyState("!", t("noData"), t("noDataLead"), true);
  });
  if (screen === "table" && $("tableBody")) {
    $("tableBody").innerHTML = `<tr><td colspan="16" class="noteCell">${esc(t("noData"))}</td></tr>`;
  }
}


/* =========================================================
   ENTRY PLAYER SELECT
========================================================= */

function renderLogPlayerOptions() {

  const sel =
    $("logPlayer");


  if (!sel) {

    return;

  }


  const sorted =
    players
      .filter(
        p => p.hidden !== true
      )
      .sort(
        (
          a,
          b
        ) =>

          String(
            a.name || ""
          )
          .localeCompare(
            String(
              b.name || ""
            )
          )

      );


  const signature =
    `${language}:` + sorted
      .map(
        p =>
          `${p.id}:${p.name}`
      )
      .join("|");


  /*
    Don't rebuild the select
    after every stats render.
  */

  if (
    signature
    ===
    logPlayerOptionsSignature
  ) {

    return;

  }


  const cur =
    sel.value;


  sel.innerHTML =
    sorted
      .map(
        p =>

          `<option value="${esc(p.id)}">${esc(p.name || "")}</option>`

      )
      .join("");


  if (
    cur
    &&
    sorted.some(
      p =>
        String(p.id)
        ===
        String(cur)
    )
  ) {

    sel.value =
      cur;

  }


  logPlayerOptionsSignature =
    signature;

}


/* =========================================================
   COMPARE OPTIONS
========================================================= */

function renderCompareOptions() {
  const select = $("cmpPlayerB");
  if (!select || !playersLoaded) return;
  const sorted = players.filter(player => String(player.id) !== currentProfileId).sort((a,b) => String(a.name).localeCompare(String(b.name)));
  const signature = `${language}:${currentProfileId}:` + sorted.map(player => `${player.id}:${player.name}`).join("|");
  if (signature !== compareOptionsSignature) {
    select.innerHTML = `<option value="">${esc(t("selectPlayer"))}</option>` + sorted.map(player => `<option value="${esc(player.id)}">${esc(player.name)}</option>`).join("");
    compareOptionsSignature = signature;
  }
  if (!sorted.some(player => String(player.id) === comparisonPlayerId)) comparisonPlayerId = "";
  select.value = comparisonPlayerId;
}

function renderProfileComparison() {
  renderProfilePanels();
  $("profileComparison")?.classList.toggle("hidden", !comparisonOpen);
  $("btnCompareProfile")?.setAttribute("aria-expanded", String(comparisonOpen));
  $("btnCompareProfile")?.setAttribute("aria-controls", "profileComparison");
  if (!comparisonOpen) return;
  renderCompareOptions();
  renderCompare();
}

function renderProfilePanels() {
  $('profileTabs')?.classList.toggle('hidden', comparisonOpen);
  for (const key of PROFILE_TABS) {
    const selected = key === currentProfileTab;
    const tab = $(`profile-tab-${key}`);
    tab?.setAttribute('aria-selected', String(selected));
    if (tab) tab.tabIndex = selected ? 0 : -1;
    const panel = $(`profile-panel-${key}`);
    if (panel) panel.hidden = comparisonOpen || !selected;
  }
}

function selectProfileTab(value) {
  currentProfileTab = normalizeProfileTab(value);
  comparisonOpen = false;
  renderProfileComparison();
  updateLocationForScreen('playerprofile', {replace:true});
  $(`profile-tab-${currentProfileTab}`)?.focus({preventScroll:true});
  $('profileTabs')?.scrollIntoView({block:'nearest',behavior:'auto'});
}

function handleCompareSelection() {
  comparisonPlayerId = $("cmpPlayerB")?.value || "";
  comparisonMeetingsLimit = 5;
  renderCompare();
  updateLocationForScreen("playerprofile", { replace: true });
}

/* =========================================================
   IN FORM PLAYERS
========================================================= */

function renderInForm() {

  const scope = seasonScope();
  const box =
    $("inFormList");


  if (!box) {

    return;

  }


  const rows =
    players

      .filter(
        p =>
          scope
            .eligibleIds
            .has(
              String(
                p.id
              )
            )
      )

      .map(
        p => {

          const pid =
            String(
              p.id
            );


          const form =
            scope.forms[pid]
            ||
            {
              formPoints: 0,
              formIcons: "",
              formResults: [],
              totalPlayerMatches: 0
            };


          const s =
            scope.stats[pid]
            ||
            emptyStats();


          return {

            id:
              pid,

            name:
              p.name || "",

            formPoints:
              form.formPoints,

            formIcons:
              form.formIcons,

            formResults:
              form.formResults || [],

            matches:
              s.matches,

            goals:
              s.goals,

            winPct:
              s.winPct

          };

        }
      )

      .sort(
        (
          a,
          b
        ) =>

          (
            b.formPoints
            -
            a.formPoints
          )

          ||

          (
            b.winPct
            -
            a.winPct
          )

          ||

          (
            b.goals
            -
            a.goals
          )

          ||

          a.name.localeCompare(
            b.name
          )

      )

      .slice(
        0,
        3
      );


  if (
    !rows.length
  ) {

    box.innerHTML = emptyState("◉", t("noRanked"), t("noRankedLead"), true);


    return;

  }


  box.innerHTML =
    rows
      .map(
        (
          r,
          i
        ) => `

          <button type="button" class="item player-link" data-open-player="${esc(r.id)}">

            <div>

              <div class="name">
                ${medal(i)} <bdi dir="auto">${esc(r.name)}</bdi>
              </div>

              <div class="meta form-meta">
                <span>${esc(t("score"))}: <b>${formatFormPoints(r.formPoints)}</b></span>
                ${renderFormDots(r.formResults)}
              </div>

            </div><span class="sr-only">${esc(t("openProfileAction"))}</span>

          </button>

        `
      )
      .join("");

}


/* =========================================================
   PLAYER OF THE MONTH
========================================================= */

function getPlayerOfMonthBox() {

  /*
    Direct ID in the new index.
  */

  if (
    $("playerOfMonthList")
  ) {

    return $(
      "playerOfMonthList"
    );

  }


  /*
    Compatibility with older
    versions if the ID differed.
  */

  if (
    $("dashPlayerOfMonth")
  ) {

    return $(
      "dashPlayerOfMonth"
    );

  }


  if (
    $("playerOfTheMonthList")
  ) {

    return $(
      "playerOfTheMonthList"
    );

  }


  /*
    Last fallback:
    find the card by title.
  */

  const title =
    Array
      .from(
        document.querySelectorAll(
          ".card-title"
        )
      )
      .find(
        el =>

          String(
            el.textContent || ""
          )
          .trim()
          .toLowerCase()

          ===

          "player of the month"
      );


  return (

    title
      ?.closest(".card")
      ?.querySelector(
        ".list, [data-potm-list]"
      )

    ||

    null

  );

}


function renderPlayerOfMonth() {

  const box =
    getPlayerOfMonthBox();


  if (!box) {

    return;

  }


  const currentMonth =
    localISODate()
      .slice(
        0,
        7
      );

  const availableMonths = Array.from(model.participationsByMonth?.keys?.() || [])
    .filter(month => calculateMonthScores(month).length > 0);

  const displayMonth = selectDisplayMonth(currentMonth, availableMonths);

  const currentRows =
    calculateMonthScores(
      displayMonth
    )
    .slice(
      0,
      3
    );


  const pastMonths =
    Array
      .from(
        new Set(

          availableMonths

        )
      )
      .filter(
        m =>

          /^\d{4}-\d{2}$/
            .test(m)

          &&

          m !== displayMonth
      )
      .sort(
        (
          a,
          b
        ) =>
          b.localeCompare(a)
      );

  if ($("playerOfMonthMonth")) {
    $("playerOfMonthMonth").textContent = formatMonthLabel(displayMonth);
  }


  if (
    !currentRows.length
  ) {

    box.innerHTML =

      emptyState("★", t("noMonthly"), t("noMonthlyLead"), true)

      +

      renderPastMonthsToggle(
        pastMonths
      );

  } else {

    box.innerHTML =

      currentRows
        .map(
          (
            r,
            i
          ) =>
            monthPlayerItem(
              r,
              i
            )
        )
        .join("")

      +

      renderPastMonthsToggle(
        pastMonths
      );

  }


  const btn =
    box.querySelector(
      "[data-toggle-past-months]"
    );


  btn?.addEventListener(
    "click",
    () => {

      showPastMonths =
        !showPastMonths;


      renderPlayerOfMonth();

    }
  );

}


function renderPastMonthsToggle(
  months
) {

  if (
    !months.length
  ) {

    return "";

  }


  const details =
    showPastMonths
      ?
      `

        <div style="margin-top:12px">

          ${

            months
              .map(
                month => {

                  const rows =
                    calculateMonthScores(
                      month
                    )
                    .slice(
                      0,
                      3
                    );


                  if (
                    !rows.length
                  ) {

                    return "";

                  }


                  return `

                    <div class="item">

                      <div style="width:100%">

                        <div class="name">
                          ${esc(formatMonthLabel(month))}
                        </div>

                        <div style="margin-top:8px">

                          ${

                            rows
                              .map(
                                (
                                  r,
                                  i
                                ) => `

                                  <div class="meta" style="margin:5px 0">

                                    ${medal(i)}

                                    <b>${esc(r.name)}</b>

                                    ·

                                    ${fmt1(r.score)}/10

                                    ·

                                    ${esc(countText(language, r.matches, "match"))}

                                    ·

                                    ${esc(countText(language, r.goals, "goal"))}

                                  </div>

                                `
                              )
                              .join("")

                          }

                        </div>

                      </div>

                    </div>

                  `;

                }
              )
              .join("")

          }

        </div>

      `
      :
      "";


  return `

    <div style="margin-top:12px">

      <button
        type="button"
        class="btn ghost"
        data-toggle-past-months
      >

        ${
          showPastMonths
            ? t("hidePast")
            : t("showPast")
        }

      </button>

    </div>

    ${details}

  `;

}


/* =========================================================
   MONTHLY SCORE
========================================================= */

function calculateMonthScores(monthKey) {
  return calculateFootballMonthScores(model, monthKey, playerName);
}


function monthPlayerItem(
  r,
  i
) {

  return `

    <button type="button" class="item player-link" data-open-player="${esc(r.playerId)}">

      <div>

        <div class="name">
          ${medal(i)} <bdi dir="auto">${esc(r.name)}</bdi>
        </div>

        <div class="meta">

          ${esc(t("score"))}
          <b>${fmt1(r.score)}/10</b>

          ·

          ${esc(t("matches"))}
          <b>${r.matches}</b>

          ·

          ${esc(t("shortWin"))}
          <b>${r.wins}</b>

          ·

          ${esc(t("shortDraw"))}
          <b>${r.draws}</b>

          ·

          ${esc(t("shortLoss"))}
          <b>${r.losses}</b>

          ·

          ${esc(t("goals"))}
          <b>${r.goals}</b>

        </div>

      </div><span class="sr-only">${esc(t("openProfileAction"))}</span>

    </button>

  `;

}


/* =========================================================
   DASHBOARD
========================================================= */

// Keep voting, the account directory and entry validation on the full model.
let chosenPeriod = null, periodCache;
function seasonScope() {
  const period = chosenPeriod ?? localISODate().slice(0,4);
  if (periodCache?.source !== model || periodCache.period !== period) {
    periodCache = {source:model, period, value:periodModel(model,rawLogs,period)};
  }
  return periodCache.value;
}

function periodPicker(awards = false) {
  const current = localISODate().slice(0,4);
  const active = awards ? '' : chosenPeriod ?? current;
  const months = [...model.participationsByMonth.keys()].sort().reverse();
  const years = [...new Set([current,...months.map(m=>m.slice(0,4))])].sort().reverse();
  const options = ['', ...years, ...months].map(key =>
    '<option value="'+key+'"'+(key===active?' selected':'')+'>'+esc(key || t('allTime'))+'</option>').join('');
  return '<label class="period-control"><span>'+esc(t(awards?'allTime':'periodStats'))+'</span><select class="select" data-season '+(awards?'disabled':'')+'>'+options+'</select></label>';
}

function seasonPanel(pid) {
  const box = $(pid ? 'playerSeason' : 'seasonLeaders');
  if (!box) return;
  const source = seasonScope();
  let html = periodPicker();
  if (pid) {
    const stats = source.stats[pid] || emptyStats();
    const recent = (source.byPlayer.get(pid) || []).slice(-5);
    const rolling = attackStats(recent);
    html += '<div class="season-numbers">'+['matches','goals','assists','contributions','apm','cpm'].map(key =>
      '<div><strong>' + (['apm','cpm'].includes(key) ? fmt2(stats[key] || 0) : stats[key] || 0) + '</strong><span>'+esc(t(key))+'</span></div>').join('')+'</div>';
    html += '<div class="season-recent"><span>'+esc(t('last5'))+' · '+esc(t('contributions'))+' <b>'+rolling.contributions+'</b></span>'+renderFormDots(recent.map(p=>p.result))+'</div>';
    html += '<button class="btn btn-quiet full" data-share-card type="button">'+esc(t('shareCard'))+'</button>';
  } else {
    html += '<div class="season-top">'+['assists','contributions'].map(key=>{
      const rows = Object.entries(source.stats).filter(([,s])=>s[key]>0).sort((a,b)=>b[1][key]-a[1][key]);
      const leaders = rows.filter(([,s])=>s[key]===rows[0][1]);
      return '<section><h3>'+esc(t(key))+'</h3>'+(leaders.map(([id,s])=>
        '<button type="button" data-open-player="'+esc(id)+'"><bdi>'+esc(playerName(id))+'</bdi><strong>'+s[key]+'</strong></button>'
      ).join('') || '—')+'</section>';
    }).join('')+'</div>';
  }
  box.innerHTML = html;
}

async function shareSeasonCard() {
  if (shareBusy) return;
  const id = String(currentProfileId), stats = seasonScope().stats[id];
  if (!stats) return;
  shareBusy = true;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 1080; canvas.height = 1080;
    const ctx = canvas.getContext('2d');
    const gradient = ctx.createLinearGradient(0,0,1080,1080);
    gradient.addColorStop(0,'#174a35'); gradient.addColorStop(1,'#050907');
    ctx.fillStyle=gradient; ctx.fillRect(0,0,1080,1080);
    ctx.strokeStyle='#43df8726'; ctx.lineWidth=5;
    ctx.beginPath(); ctx.arc(540,0,450,0,Math.PI); ctx.stroke();
    ctx.textAlign='center';
    const line = (value,x,y,size,color='#f1fbf5',width=930)=>{
      ctx.font='bold '+size+'px system-ui'; ctx.fillStyle=color; ctx.fillText(value,x,y,width);
    };
    line('FUTBOLISTA',540,108,48,'#43df87');
    line(playerName(id),540,256,96);
    line((chosenPeriod ?? localISODate().slice(0,4)) || t('allTime'),540,345,45,'#b7f36b');
    ['matches','goals','assists','contributions','apm','cpm'].forEach((key,i)=>{
      const x=180+360*(language==='ar'?2-i%3:i%3), y=535+230*Math.floor(i/3);
      line(i>3?fmt2(stats[key]):stats[key],x,y,88);
      line(t(key),x,y+66,35,'#b9dace',318);
    });
    line('ftbll.live',540,998,38,'#43df87');
    const png = canvas.toDataURL('image/png');
    if (await shareNativeCard(png)) return;
    const blob = await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    if (!blob) throw Error('card');
    const files = [new File([blob],'Futbolista.png',{type:'image/png'})];
    if (navigator.canShare?.({files})) await navigator.share({files});
    else {
      const link=document.createElement('a'); link.href=png; link.download='Futbolista.png'; link.click();
    }
  } catch(error) {
    if (error.name!=='AbortError') notify(t('shareFailed'),'error');
  } finally { shareBusy=false; }
}

function renderDashboard() {
  const scope = seasonScope();
  renderPinnedPlayer();
  renderHomeLatest();
  renderHomeTraining();
  const focus = homeFocusPlayer();
  if ($("homeGreeting")) $("homeGreeting").textContent = focus
    ? t("homeWelcome", { name: String(focus.name || "") })
    : t("homeWelcomeGuest");

  if ($("seasonMatches")) $("seasonMatches").textContent = scope.totalMatches;
  if ($("seasonPlayers")) $("seasonPlayers").textContent = Object.values(scope.stats).filter(s=>s.matches).length;

  const rows =
    players

      .filter(
        p =>
          scope
            .eligibleIds
            .has(
              String(
                p.id
              )
            )
      )

      .map(
        p => ({

          p,

          s:
            scope.stats[
              String(
                p.id
              )
            ]
            ||
            emptyStats()

        })
      );


  /*
    TOP SCORERS
  */

  const topGoals =
    rows
      .slice()
      .sort(
        (
          a,
          b
        ) =>

          (
            b.s.goals
            -
            a.s.goals
          )

          ||

          (
            b.s.gpm
            -
            a.s.gpm
          )

          ||

          String(
            a.p.name || ""
          )
          .localeCompare(
            String(
              b.p.name || ""
            )
          )

      )
      .slice(
        0,
        3
      );


  if (
    $("dashTopScorers")
  ) {

    $("dashTopScorers").innerHTML =
      topGoals.length
        ?
        renderScoringLeaders(topGoals, language)

        :

        emptyState("⚽", t("noRanked"), t("noRankedLead"), true);

  }


  /*
    CURRENT STREAK
  */

  const topStreak =
    rows
      .slice()
      .sort(
        (
          a,
          b
        ) =>

          (
            b.s.current
            -
            a.s.current
          )

          ||

          (
            b.s.best
            -
            a.s.best
          )

          ||

          String(
            a.p.name || ""
          )
          .localeCompare(
            String(
              b.p.name || ""
            )
          )

      )
      .slice(
        0,
        3
      );


  if (
    $("dashTopStreaks")
  ) {

    $("dashTopStreaks").innerHTML =
      topStreak.length
        ?
        topStreak
          .map(
            (
              x,
              i
            ) =>

              dashItem(

                `${medal(i)} <bdi dir="auto">${esc(x.p.name)}</bdi>`,

                `${esc(t("current"))}: ${x.s.current} · ${esc(t("best"))}: ${x.s.best} · ${esc(countText(language, x.s.matches, "match"))}`,

                x.p.id,

                x.p.name

              )

          )
          .join("")

        :

        emptyState("⚡", t("noRanked"), t("noRankedLead"), true);

  }


  /*
    WIN %
  */

  const topWin =
    rows
      .slice()
      .sort(
        (
          a,
          b
        ) =>

          (
            b.s.winPct
            -
            a.s.winPct
          )

          ||

          (
            b.s.wins
            -
            a.s.wins
          )

          ||

          (
            b.s.goals
            -
            a.s.goals
          )

          ||

          String(
            a.p.name || ""
          )
          .localeCompare(
            String(
              b.p.name || ""
            )
          )

      )
      .slice(
        0,
        3
      );


  if (
    $("dashTopWinPct")
  ) {

    $("dashTopWinPct").innerHTML =
      topWin.length
        ?
        topWin
          .map(
            (
              x,
              i
            ) =>

              dashItem(

                `${medal(i)} <bdi dir="auto">${esc(x.p.name)}</bdi>`,

                `${esc(t("winPct"))} ${fmtPct(x.s.winPct)} · ${esc(t("wins"))} ${x.s.wins}/${x.s.matches} · ${esc(countText(language, x.s.goals, "goal"))}`,

                x.p.id,

                x.p.name

              )

          )
          .join("")

        :

        emptyState("◎", t("noRanked"), t("noRankedLead"), true);

  }

}


/* =========================================================
   LEADERBOARD
========================================================= */

function rankingRows(sortBy) {
  const awardSort = communityEnabled && AWARD_SORT_KEYS.includes(sortBy);
  const snapshot = highlights?.getStatistics();
  const scope = awardSort ? model : seasonScope();
  const attackSort = ['assists','contributions','apm','cpm'].includes(sortBy);
  const rows = players.filter(p => awardSort || (attackSort ? scope.stats[p.id]?.matches > 0 : scope.eligibleIds.has(String(p.id)))).map(p => {
    const id = String(p.id), s = scope.stats[id] || emptyStats();
    const form = scope.forms[id] || {formPoints:0,formIcons:'',formResults:[]};
    const awards = snapshot?.byPlayer.get(id);
    return {id, name:p.name || '', assists:s.assists,contributions:s.contributions,apm:s.apm,cpm:s.cpm, matches:s.matches, wins:s.wins, goals:s.goals, winPct:s.winPct,
      gpm:s.gpm, curStreak:s.current, bestStreak:s.best, formPoints:form.formPoints,
      formIcons:form.formIcons, formResults:form.formResults || [],
      votingPoints:awards?.votingPoints || 0, motmAwards:awards?.motmAwards || 0, monthAwards:awards?.monthAwards || 0};
  });
  const ready = sortBy === 'monthAwards' || snapshot?.complete;
  // Never publish an apparently final ordering from a partially loaded archive.
  return {rows: awardSort ? (ready ? rankAwardRows(rows,sortBy) : []) : rows.sort(sorter(sortBy)),
    awardSort, scoped:scope !== model, complete:!!snapshot?.complete, pending:awardSort && !ready, error:!!snapshot?.error};
}

function rankingStatus(error) {
  return `<p class="note" role="status">${esc(t(error ? 'awardLoadError' : 'loadingMvp'))}</p>${error ? `<button type="button" class="btn btn-quiet" data-community-action="retry-results">${esc(t('retryData'))}</button>` : ''}`;
}

function renderRankingShortcuts(id, sortBy) {
  const box = $(id);
  if (!box) return;
  const periodBox = $(id==='tableShortcuts'?'tablePeriod':'leaderPeriod');
  if (periodBox) {
    const label = periodPicker(AWARD_SORT_KEYS.includes(sortBy));
    if (periodBox.dataset.markup !== label) {
      periodBox.innerHTML = label;
      periodBox.dataset.markup = label;
    }
  }
  const keys = [['winPct', 'winPct'], ['goals', 'topScorers'], ['assists','assists'],['contributions','contributions'], ...(communityEnabled ? [['motmAwards', 'motmShort'], ['votingPoints', 'votingPoints']] : [])];
  // Keep the button nodes stable: sorting must not reset internal scroll or focus.
  const signature = `${language}:${communityEnabled}`;
  if (box.dataset.signature !== signature) {
    box.innerHTML = keys.map(([key, label]) => `<button type="button" data-ranking-sort="${key}" aria-pressed="false">${esc(t(label))}</button>`).join('');
    box.dataset.signature = signature;
  }
  box.querySelectorAll('[data-ranking-sort]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.rankingSort === sortBy)));
}

function renderLeaderboard() {

  const sortBy =
    $("lbSort")?.value
    ||
    "form";

  renderRankingShortcuts('leaderboardShortcuts', sortBy);


  const { rows: allRows, awardSort, scoped, complete, pending, error } = rankingRows(sortBy);
  const rows = filterRankingRows(allRows, $("leaderboardSearch")?.value || "", awardSort);
  const podium = $('leaderboardPodium');
  if (podium) {
    const html = pending || $('leaderboardSearch')?.value.trim() ? '' : renderRankingPodium(rows, sortBy, language);
    podium.hidden = !html;
    podium.innerHTML = html;
  }
  if ($("leaderboardSearchCount")) $("leaderboardSearchCount").textContent = pending ? "" : t('searchResultsCount', { count: rows.length, total: allRows.length });


  const box =
    $("leaderboardList");


  if (!box) {

    return;

  }


  box.innerHTML = pending ? rankingStatus(error) :
    rows.length
      ?
      rows
        .map(
          (
            r,
            i
          ) => {
            const metric = buildRankingMetric(r,sortBy);
            const avatar = buildPlayerAvatar(r.name);
            return `

            <button type="button" class="item leader-row player-link" data-open-player="${esc(r.id)}">
              <span class="leader-overview">
                <span class="rank-badge ${r.displayRank !== null && r.displayRank <= 3 ? "top" : ""}">${r.displayRank ?? '—'}</span>
                <span class="leader-avatar" data-avatar-tone="${avatar.tone}" aria-hidden="true">${esc(avatar.initials)}</span>
                <span class="leader-copy"><span class="name"><bdi dir="auto">${esc(r.name)}</bdi></span><span class="leader-form">${renderFormDots(r.formResults)}</span></span>
                <span class="leader-score" data-primary-metric="${metric.key}"><strong dir="ltr">${esc(metric.value)}</strong><span>${esc(t(metric.labelKey))}</span></span>
              </span>
                  <span class="leader-metrics">
                    ${communityEnabled && !scoped ? `<span class="metric-chip ${sortBy === 'votingPoints' ? 'is-sort-key' : ''}">${esc(t('votingPoints'))} <strong>${complete ? r.votingPoints : '—'}</strong></span><span class="metric-chip ${sortBy === 'motmAwards' ? 'is-sort-key' : ''}">MOTM <strong>${complete ? r.motmAwards : '—'}</strong></span><span class="metric-chip ${sortBy === 'monthAwards' ? 'is-sort-key' : ''}">${esc(t('monthAwards'))} <strong>${r.monthAwards}</strong></span>` : ''}
                    <span class="metric-chip ${sortBy === "form" ? "is-sort-key" : ""}">${esc(t("form"))} <strong>${formatFormPoints(r.formPoints)}</strong></span>
                    <span class="metric-chip">${renderFormDots(r.formResults)}</span>
                    <span class="metric-chip ${sortBy === "matches" ? "is-sort-key" : ""}">${esc(t("matches"))} <strong>${r.matches}</strong></span>
                    <span class="metric-chip ${sortBy === "wins" ? "is-sort-key" : ""}">${esc(t("wins"))} <strong>${r.wins}</strong></span>
                    <span class="metric-chip ${sortBy === "goals" ? "is-sort-key" : ""}">${esc(t("goals"))} <strong>${r.goals}</strong></span>
                    <span class="metric-chip ${sortBy === "winPct" ? "is-sort-key" : ""}">${esc(t("winPct"))} <strong>${fmtPct(r.winPct)}</strong></span>
                    <span class="metric-chip ${sortBy === "gpm" ? "is-sort-key" : ""}">${esc(t("gpm"))} <strong>${fmt2(r.gpm)}</strong></span>
                    <span class="metric-chip ${sortBy === "curStreak" || sortBy === "bestStreak" ? "is-sort-key" : ""}">${esc(t("current"))} <strong>${r.curStreak}</strong> · ${esc(t("best"))} ${r.bestStreak}</span>
                  </span><span class="sr-only">${esc(t("openProfileAction"))}</span>
            </button>

          `; }
        )
        .join("")

      :

      allRows.length ? emptyState("⌕", t("noSearchPlayers"), t("noSearchPlayersLead")) : emptyState("♛", t("noRanked"), t("noRankedLead"));

}


/* =========================================================
   TABLE
========================================================= */

function renderTable() {

  const sortBy =
    $("tableSort")?.value
    ||
    "winPct";

  renderRankingShortcuts('tableShortcuts', sortBy);


  const { rows: allRows, awardSort, scoped, complete, pending, error } = rankingRows(sortBy);
  const rows = filterRankingRows(allRows, $("tableSearch")?.value || "", awardSort);
  if ($("tableSearchCount")) $("tableSearchCount").textContent = pending ? "" : t('searchResultsCount', { count: rows.length, total: allRows.length });


  const body =
    $("tableBody");


  if (!body) {

    return;

  }


  if ($('tableScope')) $('tableScope').textContent = t(awardSort ? 'allPlayersRanking' : ['assists','contributions','apm','cpm'].includes(sortBy) ? 'periodStats' : 'allEligible');
  const wrap = body.closest('.tablewrap');
  const scrollPosition = captureTableScrollPosition(wrap);
  // On narrow screens, bring the requested award metric beside the player name.
  body.closest('table')?.classList.toggle('award-sorted', awardSort);
  body.innerHTML = pending ? `<tr><td colspan="16">${rankingStatus(error)}</td></tr>` :
    rows.length
      ?
      rows
        .map(
          (
            r,
            idx
          ) => `

            <tr>

              <td>${r.displayRank ?? '—'}</td>

              <td data-sort-key="name"><button type="button" class="inline-player-link table-player-link" data-open-player="${esc(r.id)}"><bdi dir="auto">${esc(r.name)}</bdi><span class="sr-only"> ${esc(t("openProfileAction"))}</span></button></td>

              <td data-sort-key="votingPoints" data-award-stat>${complete ? r.votingPoints : '—'}</td>

              <td data-sort-key="motmAwards" data-award-stat>${complete ? r.motmAwards : '—'}</td>

              <td data-sort-key="monthAwards" data-award-stat>${r.monthAwards}</td>

              <td data-sort-key="matches">${r.matches}</td>

              <td data-sort-key="wins">${r.wins}</td>

              <td data-sort-key="goals">${r.goals}</td>
              <td data-sort-key="assists">${r.assists || 0}</td>
              <td data-sort-key="contributions">${r.contributions ?? r.goals}</td>
              <td data-sort-key="apm">${fmt2(r.apm || 0)}</td>
              <td data-sort-key="cpm">${fmt2(r.cpm || 0)}</td>

              <td data-sort-key="winPct">${fmtPct(r.winPct)}</td>

              <td data-sort-key="gpm">${fmt2(r.gpm)}</td>

              <td data-sort-key="curStreak">${r.curStreak}</td>

              <td data-sort-key="bestStreak">${r.bestStreak}</td>

            </tr>

          `
        )
        .join("")

      :

      `<tr><td colspan="16" class="noteCell">${esc(t(allRows.length ? "noSearchPlayers" : "noRanked"))}</td></tr>`;

  const table = body.closest("table");
  table?.querySelectorAll('tr').forEach(row => {
    const keys = awardSort ? [sortBy, ...AWARD_SORT_KEYS.filter(key => key !== sortBy)] : AWARD_SORT_KEYS;
    const cells = keys.map(key => row.querySelector(`[data-sort-key="${key}"]`)).filter(Boolean);
    if (awardSort) cells.reverse().forEach(cell => row.insertBefore(cell,row.children[2]));
    else cells.forEach(cell => row.appendChild(cell));
    cells.forEach(cell => { cell.hidden = !communityEnabled; });
  });
  table?.querySelectorAll("[data-sort-key]").forEach(cell => {
    cell.classList.toggle("is-sort-key", cell.dataset.sortKey === sortBy);
  });
  table?.querySelectorAll("thead th[aria-sort]").forEach(header => header.removeAttribute("aria-sort"));
  const activeHeader = table?.querySelector(`thead th[data-sort-key="${sortBy}"]`);
  activeHeader?.setAttribute("aria-sort", sortBy === "name" ? "ascending" : "descending");
  applyTableColumns(table, sortBy, communityEnabled, language);
  if (scoped) table?.querySelectorAll('[data-award-stat]').forEach(cell=>{cell.hidden=true;});
  restoreTableScrollPosition(wrap, directionFor(language), scrollPosition);

}


/* =========================================================
   PLAYER CARDS
========================================================= */

function renderPlayerCardsNameOnly() {
  const box = $("playerCards");
  if (!box) return;
  const query = $("playerSearch")?.value || "";
  const sort = $("playerSort")?.value || "name";
  const directory = buildPlayerDirectory(players, model, query, sort, playerDirectoryScope);
  $("playerDirectoryScopes")?.querySelectorAll('[data-directory-scope]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.directoryScope === playerDirectoryScope));
    button.disabled = button.dataset.directoryScope === 'latest' && !directory.latestDate;
  });
  if ($("playerSearchCount")) $("playerSearchCount").textContent = query.trim()
    ? t('searchResultsCount', {count:directory.rows.length,total:directory.total})
    : countText(language, directory.rows.length, 'player');
  if ($("btnClearPlayerSearch")) $("btnClearPlayerSearch").hidden = !query;
  if ($("playerDirectoryTotals")) $("playerDirectoryTotals").hidden = playerDirectoryScope !== 'latest';
  const date = $("playerDirectoryDate");
  if (date) {
    date.hidden = playerDirectoryScope !== 'latest' || !directory.latestDate;
    date.textContent = directory.latestDate ? formatMatchDate(directory.latestDate) : '';
    date.dateTime = directory.latestDate;
  }
  box.classList.remove("note");
  if (!players.length) {
    box.innerHTML = emptyState("◉", t("noPlayers"), t("noPlayersLead"));
    updateDirectoryComparison();
    return;
  }
  if (!directory.rows.length) {
    box.innerHTML = emptyState("⌕", t("noDirectoryPlayers"), t("noDirectoryPlayersLead"));
    updateDirectoryComparison();
    return;
  }
  const goalsFirst = sort === 'goals';
  box.innerHTML = directory.rows.map(p => {
    const avatar = buildPlayerAvatar(p.name);
    const form = model.forms[p.id]?.formResults || [];
    return `<button type="button" class="pCard directory-player" data-player-id="${esc(p.id)}" data-avatar-tone="${avatar.tone}">
      <span class="directory-avatar" aria-hidden="true">${esc(avatar.initials)}</span>
      <span class="pName"><bdi dir="auto">${esc(p.name || '')}</bdi>
        <span class="pCardMeta">${esc(countText(language, p.stats[goalsFirst ? 'matches' : 'goals'] || 0, goalsFirst ? 'match' : 'goal'))}</span>
        ${form.length ? `<span class="directory-form"><span class="sr-only">${esc(t('recentFive'))}: </span>${renderFormDots(form)}</span>` : ''}
      </span>
      <span class="directory-metric"><strong>${Number(p.stats[goalsFirst ? 'goals' : 'matches']) || 0}</strong><span>${esc(t(goalsFirst ? 'goals' : 'matches'))}</span></span>
      <span class="sr-only">${esc(t('openProfileAction'))}</span>
    </button>`;
  }).join('');
  updateDirectoryComparison();
}

function updateDirectoryComparison() {
  const picker = $('directoryComparePicker'), toggle = $('btnDirectoryCompare');
  if (!picker || !toggle) return;
  directoryComparison.ids = [...new Set(directoryComparison.ids)].filter(id => players.some(player => String(player.id) === id)).slice(0,2);
  toggle.setAttribute('aria-pressed', String(directoryComparison.active));
  toggle.textContent = t(directoryComparison.active ? 'cancelComparePick' : 'chooseComparison');
  toggle.disabled = players.length < 2;
  picker.hidden = !directoryComparison.active;
  picker.innerHTML = directoryComparison.active ? renderComparisonPicker(directoryComparison.ids, players, language) : '';
  $('playerCards')?.querySelectorAll('[data-player-id]').forEach(card => {
    const index = directoryComparison.ids.indexOf(card.dataset.playerId);
    if (directoryComparison.active) card.setAttribute('aria-pressed', String(index >= 0));
    else card.removeAttribute('aria-pressed');
    card.classList.toggle('picking', directoryComparison.active);
    card.classList.toggle('picked', directoryComparison.active && index >= 0);
    let marker = card.querySelector('.directory-choice');
    if (directoryComparison.active && !marker) {
      marker = document.createElement('span'); marker.className = 'directory-choice'; marker.setAttribute('aria-hidden','true');
      card.querySelector('.directory-avatar')?.append(marker);
    }
    if (marker) { marker.hidden = !directoryComparison.active; marker.textContent = index >= 0 ? index + 1 : ''; }
    const action = card.querySelector('.sr-only:last-child');
    if (action) action.textContent = t(directoryComparison.active ? 'chooseComparison' : 'openProfileAction');
  });
}


/* =========================================================
   PROFILE
========================================================= */

function openProfile(
  pid
) {

  const sourceScreen = document.querySelector(".screen:not(.hidden)")?.id?.replace("screen-", "") || "playerstats";
  if (sourceScreen !== "playerprofile") profileTrail.length = 0;
  if (sourceScreen !== "playerprofile" || String(pid) !== currentProfileId) {
    profileTrail.push({ screen: sourceScreen, hash: window.location.hash || "#players", scrollY: window.scrollY, showAllTeammates, partnershipSort });
    if (profileTrail.length > 30) profileTrail.shift();
  }
  if (sourceScreen !== "playerprofile") {
    profileReturnScreen = sourceScreen;
    profileReturnScrollY = window.scrollY;
    if (sourceScreen === "playerstats") playerDirectoryScrollY = window.scrollY;
  }

  showAllTeammates = false;
  currentProfileTab = 'overview';
  comparisonOpen = false;
  comparisonPlayerId = "";
  comparisonScope = 'all';

  currentProfileId =
    String(pid);


  showScreen(
    "playerprofile"
  );


  setActiveNav(
    "playerstats"
  );

}


function renderPlayerProfile(
  pid
) {

  const p =
    players.find(
      x =>
        String(x.id)
        ===
        String(pid)
    );


  if (!p) {
    if (playersLoaded) {
      currentProfileId = null;
      notify(t("playerNotFound"), "warning");
      showScreen("playerstats", { scroll: false, replaceRoute: true });
      setActiveNav("playerstats");
    }
    return;

  }

  updatePageContext("playerprofile", p.name || t("profile"));
  seasonPanel(String(pid));


  const s =
    model.stats[
      String(pid)
    ]
    ||
    emptyStats();


  if (
    $("profileName")
  ) {

    $("profileName").textContent =
      p.name || t("player");

  }

  if ($("profileInitial")) {
    const avatar = buildPlayerAvatar(p.name || "P");
    $("profileInitial").textContent = avatar.initials;
    $("profileInitial").dataset.avatarTone = String(avatar.tone);
  }


  if (
    $("profileSub")
  ) {

    $("profileSub").textContent =
      "";

  }


  const grid =
    $("profileStatsGrid");


  if (grid) {

    grid.innerHTML =
      [

        tile(
          t("matches"),
          s.matches
        ),

        tile(
          t("goals"),
          s.goals,
          "highlight"
        ),

        tile(
          t("wins"),
          s.wins
        ),

        tile(
          t("winPct"),
          fmtPct(
            s.winPct
          ),
          "highlight"
        ),

        tile(
          t("gpm"),
          fmt2(
            s.gpm
          )
        ),

        tile(
          t("currentStreak"),
          s.current
        ),

        tile(
          t("bestWinStreak"),
          s.best,
          "highlight"
        )

      ]
      .join("");

  }

  if (grid && communityEnabled) grid.insertAdjacentHTML('beforeend', '<div id="profileMotmStat" class="statTile motm-stat"></div><div id="profileVotePointsStat" class="statTile motm-stat"></div><div id="profileMonthAwardsStat" class="statTile motm-stat"></div>');
  const record = $("profileRecord");
  if (record) {
    const resultTotal = s.wins + s.draws + s.losses;
    const recordSeparator = language === "ar" ? " · " : ", ";
    const recordLabel = [countText(language, s.wins, "win"), countText(language, s.draws, "draw"), countText(language, s.losses, "loss")].join(recordSeparator);
    record.innerHTML = `
      <div class="record-heading"><strong>${esc(t("resultsRecord"))}</strong><span>${esc(recordLabel)}</span></div>
      <div class="record-track" role="img" aria-label="${esc(recordLabel)}">
        ${resultTotal ? `<span class="record-segment win" style="flex-grow:${s.wins}"></span><span class="record-segment draw" style="flex-grow:${s.draws}"></span><span class="record-segment loss" style="flex-grow:${s.losses}"></span>` : `<span class="record-segment empty"></span>`}
      </div>
      <div class="record-legend interactive-record">${[['win',s.wins],['draw',s.draws],['loss',s.losses]].map(([result,total]) => `<button type="button" class="${result}" data-player-performance="${result}" aria-label="${esc(countText(language,total,result) + ' · ' + t('showTheseMatches'))}">${esc(t({win:'shortWin',draw:'shortDraw',loss:'shortLoss'}[result]))} ${total}</button>`).join('')}</div>`;
  }


  const form =
    model.forms[
      String(pid)
    ]
    ||
    {
      formIcons: "",
      formResults: []
    };


  if (
    $("profileForm")
  ) {

    $("profileForm").innerHTML = form.formResults?.length
      ? renderFormDots(form.formResults)
      : `<span class="note">${esc(t("noForm"))}</span>`;

  }

  renderProfileMatches(String(pid));
  renderProfileInsights(String(pid));
  renderPinButton();
  renderProfileComparison();
  const publicProfile = community?.getProfile(pid);
  if ($("profileSub") && publicProfile?.preferredNumber !== null && publicProfile?.preferredNumber !== undefined) {
    $("profileSub").textContent = `${t("preferredNumber")} · ${publicProfile.preferredNumber}`;
  }


  renderTeammates(
    pid
  );

}


function renderProfileMatches(pid) {
  if ($('profileMonthlyPerformance')) $('profileMonthlyPerformance').innerHTML = renderMonthlyPerformance(model, pid, language, formatMonthLabel);
  const box = $("profileMatches");
  if (!box) return;
  const matches = (model.byPlayer.get(pid) || []).slice(-5).reverse();
  if (!matches.length) {
    box.innerHTML = emptyState("◷", t("noMatches"), t("noProfileMatches"), true);
    return;
  }

  box.innerHTML = matches.map(participation => {
    const match = model.matchSummaries.get(participation.matchKey);
    const score = match ? `${match.scoreA}–${match.scoreB}` : "—";
    const ownGoal = participation.ownGoals ? `<span class="own-goal-tag">${esc(t("ownGoal"))}${participation.ownGoals > 1 ? ` ×${participation.ownGoals}` : ""}</span>` : "";
    return `<button type="button" class="profile-match-row" data-open-match="${esc(participation.matchKey)}">
      <span class="result-badge ${participation.result}" aria-label="${esc(t(participation.result))}">${esc(shortResultLabel(participation.result))}</span>
      <div><strong>${esc(formatMatchDate(participation.date))}</strong><span>${esc(teamLabel(participation.side))} · ${esc(countText(language, participation.normalGoals, "goal"))}${participation.assists ? ' · '+esc(t('assists'))+' '+participation.assists : ''}</span></div>
      ${ownGoal}<b dir="ltr" aria-label="${esc(match ? t("matchScoreAria", { a: match.scoreA, b: match.scoreB }) : "—")}">${score}</b><span class="sr-only">${esc(t("details"))}</span>
    </button>`;
  }).join("");
}

function renderPinButton() {
  const button = $("btnPinPlayer");
  if (!button) return;
  const pinned = pinnedPlayerId === currentProfileId;
  button.setAttribute("aria-pressed", String(pinned));
  button.innerHTML = `<span aria-hidden="true">${pinned ? "★" : "☆"}</span><span>${esc(t(pinned ? "unpinPlayer" : "pinPlayer"))}</span>`;
}

function homeFocusPlayer() {
  const id = pinnedPlayerId || linkedPlayerId;
  return id ? players.find(player => String(player.id) === String(id)) || null : null;
}

function renderPinnedPlayer() {
  const box = $("pinnedPlayer");
  if (!box) return;
  const player = homeFocusPlayer();
  if (!player) {
    box.classList.remove("hidden");
    box.className = "pinned-player home-personal is-empty";
    box.innerHTML = `<article class="card home-personal-card home-personal-empty">
      <div class="card-heading"><div><div class="eyebrow">${esc(t("homePersonal"))}</div><h2>${esc(t("makeItYours"))}</h2></div></div>
      <p class="subnote">${esc(t("homePersonalEmpty"))}</p>
      <div class="home-personal-actions">
        <button type="button" class="btn btn-primary btn-compact" data-home-go="playerstats">${esc(t("homeOpenPlayers"))}</button>
        ${communityEnabled ? `<button type="button" class="btn btn-quiet btn-compact" data-more-target="account">${esc(t("homeOpenAccount"))}</button>` : ''}
      </div>
    </article>`;
    return;
  }
  const id = String(player.id);
  const stats = model.stats[id] || emptyStats();
  const avatar = buildPlayerAvatar(player.name);
  const form = model.forms[id]?.formResults || [];
  const pinned = String(pinnedPlayerId || "") === id;
  box.classList.remove("hidden");
  box.className = "pinned-player home-personal";
  box.innerHTML = `<article class="card home-personal-card">
    <div class="home-personal-head">
      <button type="button" class="home-personal-identity" data-open-player="${esc(id)}">
        <span class="pinned-avatar" data-avatar-tone="${avatar.tone}" aria-hidden="true">${esc(avatar.initials)}</span>
        <span class="home-personal-name"><span class="eyebrow">${esc(t(pinned ? "pinnedPlayer" : "yourProfile"))}</span><strong><bdi dir="auto">${esc(player.name)}</bdi></strong></span>
      </button>
      <button type="button" class="btn btn-quiet btn-compact" data-open-player="${esc(id)}">${esc(t("openProfileAction"))}</button>
    </div>
    <div class="home-personal-stats">
      <div><strong>${stats.matches}</strong><span>${esc(t("matches"))}</span></div>
      <div><strong>${stats.goals}</strong><span>${esc(t("goals"))}</span></div>
      <div><strong>${stats.assists || 0}</strong><span>${esc(t("assists"))}</span></div>
      <div><strong>${fmtPct(stats.winPct)}</strong><span>${esc(t("winPct"))}</span></div>
    </div>
    <div class="home-personal-form"><span>${esc(t("last5"))}</span>${form.length ? renderFormDots(form) : `<span class="note">${esc(t("noRecentForm"))}</span>`}</div>
  </article>`;
}

function renderHomeLatest() {
  const box = $("homeLatest");
  if (!box) return;
  const match = getSortedMatches()[0];
  if (!match) {
    box.innerHTML = `<article class="card home-latest-card is-empty"><div class="card-heading"><div><div class="eyebrow">${esc(t("latestMatch"))}</div><h2>${esc(t("noMatches"))}</h2></div></div><p class="subnote">${esc(t("noMatchesLead"))}</p></article>`;
    return;
  }
  const outcomeA = match.scoreA > match.scoreB ? "winners" : match.scoreA < match.scoreB ? "losers" : "draw";
  const outcomeB = match.scoreB > match.scoreA ? "winners" : match.scoreB < match.scoreA ? "losers" : "draw";
  const scorers = [...(match.scorersA || []), ...(match.scorersB || [])]
    .filter(row => (row.normalGoals || 0) + (row.ownGoals || 0) > 0)
    .sort((a, b) => ((b.normalGoals || 0) + (b.ownGoals || 0)) - ((a.normalGoals || 0) + (a.ownGoals || 0)));
  const scorerLine = scorers.slice(0, 4).map(row => `<span class="home-scorer"><bdi dir="auto">${esc(playerName(row.playerId))}</bdi><b>${(row.normalGoals || 0) + (row.ownGoals || 0)}</b></span>`).join("");
  box.innerHTML = `<article class="card home-latest-card">
    <div class="card-heading"><div><div class="eyebrow">${esc(t("latestMatch"))}</div><h2>${esc(formatMatchDate(match.date))}</h2></div><span class="status-pill live">${esc(t("latest"))}</span></div>
    <button type="button" class="home-latest-score" data-open-match="${esc(match.matchKey)}" aria-label="${esc(t("matchDetails"))}">
      <span class="home-team ${outcomeA}"><small>${esc(t("teamA"))}</small><strong>${match.scoreA}</strong></span>
      <span class="home-latest-divider" aria-hidden="true">:</span>
      <span class="home-team ${outcomeB}"><small>${esc(t("teamB"))}</small><strong>${match.scoreB}</strong></span>
    </button>
    ${scorerLine ? `<div class="home-latest-scorers">${scorerLine}</div>` : ""}
    <div class="home-latest-actions">
      <button type="button" class="btn btn-primary btn-compact" data-open-match="${esc(match.matchKey)}">${esc(t("matchDetails"))}</button>
      <button type="button" class="btn btn-quiet btn-compact" data-home-go="history">${esc(t("homeAllMatches"))}</button>
    </div>
  </article>`;
}

function renderHomeTraining() {
  const box = $("homeTraining");
  if (!box) return;
  const today = localISODate();
  const next = homeSessions
    .filter(session => String(session.date || "") >= today && ["open", "pending"].includes(votingState(session).state))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))[0];
  if (!next) { box.classList.add("hidden"); box.replaceChildren(); return; }
  const state = votingState(next).state;
  box.classList.remove("hidden");
  box.innerHTML = `<article class="card home-training-card">
    <div class="card-heading"><div><div class="eyebrow">${esc(t("trainingDate"))}</div><h2>${esc(formatMatchDate(next.date))}</h2></div><span class="status-pill ${state === "open" ? "live" : ""}">${esc(t(state === "open" ? "openVoting" : "upcoming"))}</span></div>
    <p class="subnote">${esc(t("homeTrainingLead"))}</p>
    <button type="button" class="btn btn-quiet btn-compact" data-more-action="training">${esc(t("viewTraining"))}</button>
  </article>`;
}

function appearanceWindowLabel(count) {
  return count === 1 ? t("lastAppearance") : count === 2 ? t("lastTwoAppearances") : t("lastAppearances", { count });
}

function renderProfileInsights(pid) {
  const box = $("profileInsights");
  if (!box) return;
  const progress = computePlayerProgress(model, pid);
  const records = computePlayerRecords(model, pid);
  if (!progress.current.matches) { box.replaceChildren(); return; }
  const maxGoals = Math.max(1, ...progress.recentMatches.map(match => match.goals));
  const chart = progress.recentMatches.map(match => {
    const label = `${formatMatchDate(match.date)} · ${t(match.result)} · ${countText(language, match.goals, "goal")}`;
    return `<button type="button" class="goal-column ${match.result}" data-open-match="${esc(match.matchKey)}" aria-label="${esc(label + ". " + t("details"))}" title="${esc(label)}">
      <span class="goal-stem"><span class="goal-value">${match.goals}</span><span class="goal-bar" style="height:${Math.max(3, match.goals / maxGoals * 92)}px"></span></span>
      <span class="goal-result">${esc(shortResultLabel(match.result))}</span><time class="goal-date" datetime="${esc(match.date)}"><bdi>${esc(match.date.slice(8)+'/'+match.date.slice(5,7))}</bdi></time></button>`;
  }).join("");
  const progressRow = (label, key, format = String, deltaKey = key) => {
    const delta = progress.deltas?.[deltaKey] || 0;
    const change = delta ? `<bdi dir="ltr">${delta > 0 ? "+" : "−"}${Math.abs(delta)}</bdi>${key === "winPct" ? ` <span>${esc(t("percentagePoints"))}</span>` : ""}` : esc(t("unchanged"));
    return `<tr><th scope="row">${esc(t(label))}</th><td>${esc(format(progress.current[key]))}</td><td>${esc(format(progress.previous[key]))}</td><td class="progress-delta ${delta > 0 ? "positive" : delta < 0 ? "negative" : ""}">${change}</td></tr>`;
  };
  const best = records.bestScoringMatch;
  const recordTile = (value, label, detail, key = null, filter = null) => `<${key || filter ? 'button type="button"' : 'div'} class="personal-record" ${key ? `data-open-match="${esc(key)}"` : filter ? `data-player-performance="${filter}"` : ''}><span>${esc(t(label))}</span><strong>${esc(value)}</strong><small>${esc(detail)}</small>${key || filter ? `<span class="sr-only">${esc(t(key ? 'details' : 'showTheseMatches'))}</span>` : ''}</${key || filter ? 'button' : 'div'}>`;
  box.innerHTML = `
    ${renderParticipationWindow(model,pid,language,formatMatchDate)}
    <article class="card goals-card"><div class="card-heading"><h2>${esc(t("goalTimeline"))}</h2><span class="status-pill">${esc(appearanceWindowLabel(progress.recentMatches.length))}</span></div>
      <div class="goals-chart" dir="ltr">${chart}</div><div class="chart-axis" dir="ltr"><span>${esc(t("oldest"))}</span><span>${esc(t("newest"))}</span></div>
      <div class="chart-legend">${["win", "draw", "loss"].map(result => `<span class="${result}"><i aria-hidden="true"></i>${esc(t(result))}</span>`).join("")}</div>
    </article>
    <article class="card progress-card"><div class="card-heading"><h2>${esc(t("playerProgress"))}</h2></div>
      ${progress.canCompare ? `<table class="progress-table"><thead><tr><th scope="col"><span class="sr-only">${esc(t("individualStats"))}</span></th><th scope="col">${esc(t("currentFive"))}</th><th scope="col">${esc(t("previousFive"))}</th><th scope="col">${esc(t("performanceChange"))}</th></tr></thead><tbody>${progressRow("goals", "goals")}${progressRow("wins", "wins")}${progressRow("winPct", "winPct", fmtPct, "winPctPoints")}</tbody></table>` : `<div class="progress-preview">${tile(t("goals"), progress.current.goals)}${tile(t("winPct"), fmtPct(progress.current.winPct))}</div><p class="note">${esc(appearanceWindowLabel(progress.current.matches))} · ${esc(t("comparisonUnlock"))}</p>`}
    </article>
    <article class="card records-card"><div class="card-heading"><h2>${esc(t("personalRecords"))}</h2></div><div class="personal-records">
      ${recordTile(best?.goals || 0, "bestScoringMatch", best ? formatMatchDate(best.date) : "—", best?.latestMatchKey)}
      ${recordTile(records.hatTricks, "hatTricks", t("hatTrickThreshold"), null, 'hatTrick')}
      ${recordTile(fmtPct(records.scoringRate), "scoredIn", countText(language, records.scoringMatches, "match"), null, 'scored')}
      ${recordTile(records.unbeatenBest, "unbeatenBest", t("unbeatenNow", { count: records.unbeatenCurrent }))}
    </div></article>`;
}

function openHistoryMatch(matchKey) {
  const index = getSortedMatches().findIndex(match => String(match.matchKey) === String(matchKey));
  if (index < 0) return;
  const fromProfile = document.querySelector('.screen:not(.hidden)')?.id === 'screen-playerprofile';
  historyReturnContext = fromProfile ? {
    screen:'playerprofile', hash:window.location.hash, scrollY:window.scrollY,
    comparison:comparisonOpen, meetingsMode:comparisonMeetingsMode, meetingsLimit:comparisonMeetingsLimit, matchKey:String(matchKey),
    showAllTeammates, partnershipSort, trail:profileTrail.slice()
  } : null;
  historyPlayerId = '';
  historyMatchKey = String(matchKey);
  historyExactDate = '';
  if ($("historySearch")) $("historySearch").value = "";
  if ($("historyPeriod")) $("historyPeriod").value = "all";
  historyVisibleCount = Math.max(HISTORY_PAGE_SIZE, index + 1);
  expandedMatchKeys.add(String(matchKey));
  historyInitialized = true;
  showScreen("history", { scroll: false });
  setActiveNav("history");
  requestAnimationFrame(() => {
    const button = [...document.querySelectorAll("[data-match-toggle]")].find(item => item.dataset.matchToggle === String(matchKey));
    (button?.closest('.matchCard') || button)?.scrollIntoView({ block: "start", behavior: "instant" });
    button?.focus({ preventScroll: true });
  });
}

function returnFromMatchHistory() {
  const context = historyReturnContext;
  if (!context || parseAppRoute(context.hash).screen !== 'playerprofile') return;
  historyReturnContext = null;
  profileTrail.splice(0, profileTrail.length, ...context.trail);
  restoreProfileContext(context);
  comparisonMeetingsMode = context.meetingsMode;
  comparisonMeetingsLimit = context.meetingsLimit;
  window.history.pushState(null, '', context.hash);
  syncScreenFromLocation();
  requestAnimationFrame(() => {
    const source = context.comparison ? '.comparison-meetings' : '.profile-panel:not([hidden])';
    [...document.querySelectorAll(`${source} [data-open-match]`)].find(button => button.dataset.openMatch === context.matchKey)?.focus({preventScroll:true});
    restoreScrollPosition(context.scrollY);
  });
}


/* =========================================================
   TEAMMATES
========================================================= */

function renderTeammates(pid) {
  const rows = computePartnerships(model, pid);
  const sorted = rows.slice().sort((a, b) =>
    (partnershipSort === 'wins' ? b.wins - a.wins : 0)
    || b.matches - a.matches
    || playerName(a.playerId).localeCompare(playerName(b.playerId))
    || a.playerId.localeCompare(b.playerId));
  const playedIds = new Set(rows.map(row => row.playerId));
  const matesBox = $('profileMates'), neverBox = $('profileNever');
  if ($('partnershipSort')) $('partnershipSort').value = partnershipSort;
  if (matesBox) {
    matesBox.classList.toggle('note', !sorted.length);
    if (!sorted.length) matesBox.innerHTML = emptyState('◉', t('noTeammates'), '', true);
    else {
      const visible = showAllTeammates ? sorted : sorted.slice(0, 10);
      matesBox.innerHTML = visible.map(row => {
        const name = playerName(row.playerId), avatar = buildPlayerAvatar(name);
        return `<button type="button" class="mateRow partnership-row player-link" data-open-player="${esc(row.playerId)}">
          <span class="partner-avatar" data-avatar-tone="${avatar.tone}" aria-hidden="true">${esc(avatar.initials)}</span>
          <span class="partner-copy"><bdi dir="auto">${esc(name)}</bdi><span>${esc(countText(language, row.matches, 'match'))} · ${esc(t('sharedWinPct', {percent:fmtPct(row.winPct)}))}</span></span>
          <span class="partner-wins"><strong>${row.wins}</strong><span>${esc(t('winsTogether'))}</span></span>
          <span class="sr-only">${esc(t('openProfileAction'))}</span>
        </button>`;
      }).join('') + (sorted.length > 10 ? `<button type="button" class="btn btn-quiet mates-toggle" data-toggle-teammates>${esc(t(showAllTeammates ? 'showLess' : 'showAll'))}</button>` : '');
    }
  }
  if (neverBox) {
    const never = players.filter(player => String(player.id) !== String(pid) && !playedIds.has(String(player.id)))
      .map(player => player.name || t('unknown')).sort((a, b) => a.localeCompare(b));
    neverBox.classList.toggle('note', !never.length);
    neverBox.innerHTML = never.length ? `<div class="never-chips">${never.map(name => `<span class="never-chip">${esc(name)}</span>`).join('')}</div>` : '—';
  }
}


/* =========================================================
   MATCH HISTORY
========================================================= */

function renderMatchHistory() {
  const box = $("matchHistoryList");
  if (!box) return;
  const focused = !!historyMatchKey;
  $('screen-history')?.classList.toggle('is-single-match', focused);
  $('btnBrowseMatches')?.classList.toggle('hidden', !focused);
  if ($('historyTitle')) {
    $('historyTitle').dataset.i18n = focused ? 'matchDetails' : 'history';
    $('historyTitle').textContent = t(focused ? 'matchDetails' : 'history');
  }
  const back = $('btnHistoryReturn');
  $('screen-history')?.classList.toggle('has-context-return', !!historyReturnContext);
  if (back) {
    back.classList.toggle('hidden', !historyReturnContext);
    back.textContent = t(historyReturnContext?.comparison ? 'backToComparison' : 'backToProfile');
  }
  const allMatches = getSortedMatches();
  renderHistoryOptions(allMatches);
  renderHistoryDateRail(allMatches);
  const matches = getFilteredMatches(allMatches);
  renderHistorySelection(matches);
  if (!allMatches.length && !focused) {
    box.innerHTML = emptyState("◷", t("noMatches"), t("noMatchesLead"));
    return;
  }
  if (!historyInitialized && allMatches.length) {
    expandedMatchKeys.add(String(allMatches[0].matchKey));
    historyInitialized = true;
  }
  if (!matches.length) {
    box.innerHTML = emptyState("⌕", t(focused ? 'matchLinkMissing' : 'noFilteredMatches'), t(focused ? 'matchLinkMissingLead' : 'noFilteredMatchesLead'));
    return;
  }

  const page = paginateItems(matches, historyVisibleCount);

  box.innerHTML = page.visible.map((match, index) => {
    const key = String(match.matchKey);
    const expanded = focused || expandedMatchKeys.has(key);
    const outcomeA = match.scoreA > match.scoreB ? "winners" : match.scoreA < match.scoreB ? "losers" : "draw";
    const outcomeB = match.scoreB > match.scoreA ? "winners" : match.scoreB < match.scoreA ? "losers" : "draw";
    const labelForOutcome = outcome => t(outcome === "draw" ? "tie" : outcome);
    const detailsId = `match-details-${index}`;
    const participation = historyPlayerId ? match.parts.find(part => part.playerId === historyPlayerId) : null;
    const month = match.date.slice(0, 7);
    const monthHeading = !focused && (index === 0 || page.visible[index - 1].date.slice(0, 7) !== month);
    return `
      ${monthHeading ? `<h2 class="history-month-heading">${esc(formatMonthLabel(month))}</h2>` : ''}
      <article class="matchCard ${expanded ? "expanded" : "collapsed"}" data-match-key="${esc(key)}">
        <${focused ? 'div tabindex="-1"' : 'button type="button"'} class="matchTop match-summary" data-match-toggle="${esc(key)}" ${focused ? '' : `aria-expanded="${expanded}" aria-controls="${detailsId}"`}>
          <span class="matchDate"><span>${esc(formatMatchWeekday(match.date))}</span><time datetime="${esc(match.date)}">${esc(formatMatchDate(match.date))}</time></span>
          <span class="match-summary-end"><span class="matchScore labeled-score" dir="ltr" aria-label="${esc(t('matchScoreAria',{a:match.scoreA,b:match.scoreB}))}"><span class="${outcomeA}" aria-hidden="true"><small dir="auto">${esc(t('teamA'))}</small><b>${match.scoreA}</b></span><span class="score-divider" aria-hidden="true">:</span><span class="${outcomeB}" aria-hidden="true"><small dir="auto">${esc(t('teamB'))}</small><b>${match.scoreB}</b></span></span><span class="match-chevron" aria-hidden="true">⌄</span></span>
        </${focused ? 'div' : 'button'}>
        ${participation ? `<div class="history-appearance"><span class="result-badge ${participation.result}">${esc(t(participation.result))}</span><span>${esc(teamLabel(participation.side))}</span><strong>${esc(countText(language,participation.normalGoals,'goal'))}</strong>${participation.ownGoals ? `<span class="own-goal-tag">${esc(t('ownGoals'))} · ${participation.ownGoals}</span>` : ''}</div>` : ''}
        <div id="${detailsId}" class="match-details" ${expanded ? "" : "hidden"}>
          <div class="matchGrid">
            <section class="teamBox ${outcomeA}" aria-label="${esc(t("teamA"))}">
              <div class="teamTitle"><span>${esc(t("teamA"))}<small>${esc(countText(language, match.teamA.length, 'player'))}</small></span><strong>${esc(labelForOutcome(outcomeA))}</strong></div>
              ${sideLines(match.scorersA || match.teamA)}
            </section>
            <section class="teamBox ${outcomeB}" aria-label="${esc(t("teamB"))}">
              <div class="teamTitle"><span>${esc(t("teamB"))}<small>${esc(countText(language, match.teamB.length, 'player'))}</small></span><strong>${esc(labelForOutcome(outcomeB))}</strong></div>
              ${sideLines(match.scorersB || match.teamB)}
            </section>
          </div>
          ${community?.historyMarkup(key) || ''}
          <div class="match-detail-actions"><button type="button" class="btn btn-quiet match-share" data-share-match="${esc(key)}" aria-label="${esc(t('shareMatch'))}"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3m-4 4 4-4 4 4M5 11v9a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-9"/></svg><span>${esc(t('shareMatch'))}</span></button></div>
        </div>
      </article>`;
  }).join("") + (page.remaining ? `
    <button type="button" class="btn btn-quiet history-more" data-history-more>
      <span>${esc(t("showMoreMatches"))}</span><strong>${page.remaining}</strong>
    </button>` : "");
  community?.refreshHistory();
}


function getSortedMatches() {
  if (sortedHistoryModel === model) return sortedHistoryMatches;
  sortedHistoryModel = model;
  sortedHistoryMatches = Array.from(model.matchSummaries.values()).sort((a, b) =>
    String(b.date).localeCompare(String(a.date))
    || Number(b.createdAt || 0) - Number(a.createdAt || 0)
  );
  return sortedHistoryMatches;
}


function getFilteredMatches(sortedMatches = getSortedMatches()) {
  if (historyMatchKey) return sortedMatches.filter(match => String(match.matchKey) === historyMatchKey);
  return filterPlayerMatchPerformance(filterMatches(sortedMatches, playerName, $("historySearch")?.value || "", $("historyPeriod")?.value || "all", historyPlayerId, historyExactDate), historyPlayerId, historyPerformanceFilter);
}

function formatMatchWeekday(date) {
  if (!isValidISODate(date)) return t('matchday');
  return new Intl.DateTimeFormat(language === 'ar' ? 'ar-SA-u-ca-gregory' : 'en-GB', { weekday: 'long' }).format(new Date(`${date}T12:00:00`));
}

function renderHistoryDateRail(allMatches) {
  const box = $('historyDateRail');
  if (!box) return;
  const matches = filterPlayerMatchPerformance(filterMatches(allMatches, playerName, $('historySearch')?.value || '', $('historyPeriod')?.value || 'all', historyPlayerId), historyPlayerId, historyPerformanceFilter);
  const dates = buildMatchDates(matches);
  if (!dates.includes(historyExactDate)) historyExactDate = '';
  box.classList.toggle('hidden', !dates.length);
  const signature = `${language}:${dates.join('|')}`;
  if (box.dataset.signature !== signature) {
    box.innerHTML = `<button type="button" class="date-chip date-chip-all" data-history-date="" aria-pressed="false"><span aria-hidden="true">◷</span><strong>${esc(t('allDates'))}</strong></button>` + dates.map(date => `<button type="button" class="date-chip" data-history-date="${date}" aria-pressed="false" aria-label="${esc(formatMatchDate(date))}"><span>${esc(formatMatchWeekday(date))}</span><strong>${Number(date.slice(8))}</strong><small>${esc(formatMonthLabel(date.slice(0, 7)))}</small></button>`).join('');
    box.dataset.signature = signature;
  }
  box.querySelectorAll('[data-history-date]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.historyDate === historyExactDate)));
}

function resetHistoryControls() {
  historyMatchKey = '';
  historyExactDate = '';
  historyPerformanceFilter = 'all';
  if ($('historySearch')) $('historySearch').value = '';
  if ($('historyPeriod')) $('historyPeriod').value = 'all';
  historyVisibleCount = HISTORY_PAGE_SIZE;
}

function renderHistorySelection(matches) {
  const filters = $('historyPlayerFilters');
  if (filters) {
    filters.classList.toggle('hidden', !historyPlayerId);
    // Retain nodes while selecting a filter, including their keyboard focus.
    const signature = `${language}:${historyPlayerId}`;
    if (filters.dataset.signature !== signature) {
      const labels = {all:'allMatches',win:'wins',draw:'draws',loss:'losses',scored:'scoredMatches',hatTrick:'hatTrickMatches'};
      filters.innerHTML = PLAYER_MATCH_FILTERS.map(key => `<button type="button" data-player-match-filter="${key}" aria-controls="matchHistoryList" aria-pressed="false">${esc(t(labels[key]))}</button>`).join('');
      filters.dataset.signature = signature;
    }
    filters.querySelectorAll('[data-player-match-filter]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.playerMatchFilter === historyPerformanceFilter)));
  }
  const active = !!(historyExactDate || historyPlayerId || $('historySearch')?.value.trim() || $('historyPeriod')?.value !== 'all');
  $('historySearch')?.closest('.field')?.classList.toggle('hidden', !!historyPlayerId);
  document.querySelector('#screen-history .screen-intro .eyebrow')?.classList.toggle('hidden', !!historyPlayerId);
  $('btnClearHistory')?.classList.toggle('hidden', !active);
  if ($('historyCount')) $('historyCount').textContent = countText(language,matches.length,'match');
  const box = $('historyPlayerSummary');
  if (!box) return;
  box.classList.toggle('hidden', !historyPlayerId);
  if (!historyPlayerId) { box.replaceChildren(); return; }
  const player = players.find(item => String(item.id) === historyPlayerId);
  const name = player?.name || t('unknown');
  const avatar = buildPlayerAvatar(name);
  const stats = summarizePlayerHistory(matches,historyPlayerId);
  box.innerHTML = `<div class="history-player-heading"><span class="pinned-avatar" data-avatar-tone="${avatar.tone}" aria-hidden="true">${esc(avatar.initials)}</span><div><div class="eyebrow">${esc(t('playerMatchHistory'))}</div><h2><bdi dir="auto">${esc(name)}</bdi></h2></div>${player ? `<button type="button" class="btn btn-quiet" data-open-player="${esc(historyPlayerId)}">${esc(t('profile'))}</button>` : ''}</div>
    <dl class="history-player-totals">${[['win','wins'],['draw','draws'],['loss','losses'],['goals','goals']].map(([label,key]) => `<div class="${label}"><dt>${esc(t(label))}</dt><dd>${stats[key]}</dd></div>`).join('')}</dl>${stats.ownGoals ? `<p class="note">${esc(t('ownGoals'))} · ${stats.ownGoals}</p>` : ''}`;
}


function renderHistoryOptions(sortedMatches = getSortedMatches()) {
  const select = $("historyPeriod");
  if (!select) return;
  const periods = buildHistoryPeriods(sortedMatches);
  const signature = `${language}:${periods.months.join("|")}:${periods.years.join("|")}`;
  if (signature === historyOptionsSignature) return;
  const current = select.value || "all";
  select.innerHTML = `<option value="all">${esc(t("allDates"))}</option>`
    + periods.months.map(month => `<option value="month:${month}">${esc(t("month"))}: ${esc(formatMonthLabel(month))}</option>`).join("")
    + periods.years.map(year => `<option value="year:${year}">${esc(t("year"))}: ${esc(year)}</option>`).join("");
  if ([...select.options].some(option => option.value === current)) select.value = current;
  historyOptionsSignature = signature;
}


/* =========================================================
   MATCH HISTORY PLAYERS
========================================================= */

function sideLines(
  entries
) {

  if (
    !entries.length
  ) {

    return (
      `<div class="meta">—</div>`
    );

  }


  const sorted =
    entries
      .slice()
      .sort(
        (
          a,
          b
        ) => {

          const aScored =
            a.normalGoals > 0
              ?
              1
              :
              0;


          const bScored =
            b.normalGoals > 0
              ?
              1
              :
              0;


          if (
            bScored !==
            aScored
          ) {

            return (
              bScored -
              aScored
            );

          }


          if (
            b.normalGoals
            !==
            a.normalGoals
          ) {

            return (
              b.normalGoals
              -
              a.normalGoals
            );

          }


          if (
            b.ownGoals
            !==
            a.ownGoals
          ) {

            return (
              b.ownGoals
              -
              a.ownGoals
            );

          }


          return (
            playerName(
              a.playerId
            )
            .localeCompare(
              playerName(
                b.playerId
              )
            )
          );

        }
      );


  return (
    sorted
      .map(
        x => {

          let name =
            playerName(
              x.playerId
            );


          /*
            Player appears ONCE.

            Example:

            Ali scores 2 normal goals
            and 1 own goal:

            Ali (own goal)   (2)
          */

          const ownGoalBadge = x.ownGoals > 0
            ? `<span class="own-goal-tag">${esc(t("ownGoal"))}${x.ownGoals > 1 ? ` ×${x.ownGoals}` : ""}</span>`
            : "";


          const goals =
            x.normalGoals > 0
              ?
              `<span class="scorer-pill ${x.normalGoals >= 3 ? 'hat-trick' : ''}" aria-label="${esc(countText(language, x.normalGoals, 'goal'))}"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m12 7 5 4-2 6H9l-2-6zM12 7V3m5 8 4-2m-6 8 3 3M9 17l-3 3m1-9L3 9"/></svg><b>${x.normalGoals}</b></span>`
              :
              "";


          return `

            <div class="teamLine ${x.normalGoals > 0 ? 'has-goals' : ''}">

              <button type="button" class="playerName inline-player-link" data-open-player="${esc(x.playerId)}">
                <bdi dir="auto">${esc(name)}</bdi>
                ${x.goalsOnly ? `<span class="goals-only-tag">${esc(t('goalsOnly'))}</span>` : ''}
                ${ownGoalBadge}
                ${x.assistedBy?.length ? '<small class="pass-line">'+esc(t('assists'))+' · '+x.assistedBy.map(a=>esc(playerName(a.playerId))).join(' · ')+'</small>' : ''}
                <span class="sr-only">${esc(t("openProfileAction"))}</span>
              </button>

              <div class="playerGoals">
                ${goals}
              </div>

            </div>

          `;

        }
      )
      .join("")
  );

}


/* =========================================================
   ADMIN PLAYER LIST
========================================================= */

function renderPlayersAdmin() {

  const box =
    $("playersList");


  if (!box) {

    return;

  }


  const byName = (a, b) => String(a.name || "").localeCompare(String(b.name || ""));
  const visiblePlayers = players.filter(p => p.hidden !== true).slice().sort(byName);
  const hiddenPlayers = players.filter(p => p.hidden === true).slice().sort(byName);
  const statsFor = p => model.stats[String(p.id)] || emptyStats();
  const statsLine = s =>
    `${esc(t("matches"))} <b>${s.matches}</b> · ${esc(t("wins"))} <b>${s.wins}</b> · ${esc(t("goals"))} <b>${s.goals}</b> · ${esc(t("winPct"))} <b>${fmtPct(s.winPct)}</b>`;


  const html =
    visiblePlayers

      .map(
        p => {

          const s = statsFor(p);

          return `

            <div class="item">

              <div>

                <div class="name admin-player-name"><span class="admin-player-avatar" data-player-photo-preview="${esc(p.id)}" aria-hidden="true">${esc(buildPlayerAvatar(p.name).initials)}</span><span><bdi dir="auto">${esc(p.name || "")}</bdi></span></div>

                <div class="meta">

                  ${statsLine(s)}

                  ·

                  ${esc(t("gpm"))}
                  <b>${fmt2(s.gpm)}</b>

                  ·

                  ${esc(t("streak"))}
                  <b>${s.current}</b>

                  (${esc(t("best"))} ${s.best})

                </div>

                <details class="rename-panel"><summary>${esc(t('renamePlayer'))}</summary>
                  <form data-rename="${esc(p.id)}"><input name="player" class="input" required aria-label="${esc(t('name'))}" value="${esc(rawPlayers.find(row=>row.id===p.id)?.name || p.name)}"><button type="submit" class="btn btn-primary">${esc(t('saveChanges'))}</button></form>
                </details>
                <div class="entry-actions admin-player-actions">
                  <button type="button" class="btn btn-quiet btn-compact" data-player-photo="${esc(p.id)}">${esc(t(p.photo ? 'changePhoto' : 'setPhoto'))}</button>
                  ${p.photo ? `<button type="button" class="btn btn-quiet btn-compact" data-player-photo-remove="${esc(p.id)}">${esc(t('removePhoto'))}</button>` : ''}
                  <button type="button" class="btn btn-quiet btn-compact btn-hide-player" data-player-hide="${esc(p.id)}">${esc(t('hidePlayer'))}</button>
                </div>

              </div>

            </div>

          `;

        }
      )
      .join("");


  box.innerHTML =
    html || emptyState("◉", t("noPlayers"), t("addFirstPlayer"));


  const toggle = $("btnHiddenPlayers");
  if (toggle) {
    toggle.setAttribute("aria-pressed", String(showHiddenPlayers));
    toggle.textContent = showHiddenPlayers
      ? t("hideHiddenPlayers")
      : `${t("showHiddenPlayers")} (${hiddenPlayers.length})`;
  }
  const panel = $("hiddenPlayersPanel");
  if (panel) panel.hidden = !showHiddenPlayers;
  const hiddenBox = $("hiddenPlayersList");
  if (hiddenBox) {
    hiddenBox.innerHTML = hiddenPlayers.length
      ? hiddenPlayers.map(p => {
          const s = statsFor(p);
          return `
            <div class="item hidden-player-row">
              <div>
                <div class="name admin-player-name"><span class="admin-player-avatar" data-player-photo-preview="${esc(p.id)}" aria-hidden="true">${esc(buildPlayerAvatar(p.name).initials)}</span><span><bdi dir="auto">${esc(p.name || "")}</bdi></span></div>
                <div class="meta">${statsLine(s)}</div>
                <div class="entry-actions admin-player-actions">
                  <button type="button" class="btn btn-primary btn-compact" data-player-unhide="${esc(p.id)}">${esc(t('unhidePlayer'))}</button>
                </div>
              </div>
            </div>`;
        }).join("")
      : emptyState("◌", t("noHiddenPlayers"), "");
  }

}


/* =========================================================
   RAW ADMIN ENTRIES
========================================================= */

function renderLogs() {

  const box =
    $("logsList");


  if (!box) {

    return;

  }


  /*
    Admin list stays RAW.

    This is useful because you can still
    see both Normal and Own Goal docs.

    But statistics use aggregated data.
  */

  const duplicateTypeCounts =
    new Map();


  for (
    const l
    of
    rawLogs
  ) {

    if (isGoalAddition(l)) continue;

    const key =
      `${matchKeyOf(l)}::${String(l.playerId || "")}::${isOwnGoal(l) ? "own" : "normal"}`;


    duplicateTypeCounts.set(
      key,

      (
        duplicateTypeCounts.get(
          key
        )
        ||
        0
      )
      +
      1
    );

  }


  box.innerHTML =
    rawLogs.filter(l=>!$('entryFilterDate')?.value || l.date === $('entryFilterDate').value)
      .slice(0,$('entryFilterDate')?.value ? Infinity : 30)
      .map(
        l => {

          const additional = goalAdditionSide(l);
          const result =
            normalizeResult(l);


          const side =
            normalizeSide(l);


          const own =
            isOwnGoal(l);


          const key =
            `${matchKeyOf(l)}::${String(l.playerId || "")}::${own ? "own" : "normal"}`;


          const duplicate =
            (
              duplicateTypeCounts.get(
                key
              )
              ||
              0
            )
            >
            1;


          return `

            <div class="item">

              <div>

                <div class="name">

                  ${esc(playerName(l.playerId))}

                  —

                  ${esc(t(additional ? 'additionalGoals' : result))}

                  ${own ? ` · ${esc(t("ownGoal"))}` : ""}

                  ${!additional && duplicate ? ` · ${esc(t("duplicate"))}` : ""}

                </div>


                <div class="meta">

                  ${esc(l.date || "")}

                  ·

                  ${esc(teamLabel(additional || side))}

                  ·

                  ${esc(t("goals"))}:
                  <b>${Number(l.goals || 0)}</b>

                </div>

                ${isAdmin ? `<div class="entry-actions"><button type="button" class="btn btn-quiet btn-compact" data-edit-entry="${esc(l.id)}">${esc(t('editEntry'))}</button><button type="button" class="btn btn-quiet btn-compact entry-delete" data-delete-entry="${esc(l.id)}">${esc(t('deleteEntry'))}</button></div>` : ''}

              </div>

            </div>

          `;

        }
      )
      .join("")

    ||

    emptyState("＋", t("noEntries"), t("noEntriesLead"));

}


/* =========================================================
   COMPARE
========================================================= */

/* =========================================================
   PLAYER PHOTOS (avatars)
======================================================== */

const AVATAR_SELECTOR = '.leader-avatar, .podium-avatar, .directory-avatar, .contribution-avatar, .profileAvatar, .compare-avatar, .pinned-avatar, .partner-avatar, .admin-player-avatar';

function playerPhoto(playerId) {
  const player = rawPlayers.find(item => String(item.id) === String(playerId));
  const photo = player?.photo;
  return typeof photo === "string" && photo.startsWith("data:image/") ? photo : "";
}

function canEditPhoto(playerId) {
  return isAdmin || (!!linkedPlayerId && String(linkedPlayerId) === String(playerId));
}

function paintAvatar(element, playerId) {
  if (!element) return;
  const url = playerPhoto(playerId);
  if (url) {
    element.classList.add("has-photo");
    element.style.backgroundImage = `url("${url}")`;
  } else {
    element.classList.remove("has-photo");
    element.style.backgroundImage = "";
  }
}

// Photos are painted after each render so the photo layer never touches the
// pure renderers. Initials always stay in the DOM for assistive technology.
function applyPlayerPhotos(root = document) {
  root.querySelectorAll("[data-open-player], [data-player-id]").forEach(host => {
    const playerId = host.getAttribute("data-open-player") || host.getAttribute("data-player-id");
    if (!playerId) return;
    host.querySelectorAll(AVATAR_SELECTOR).forEach(avatar => paintAvatar(avatar, playerId));
  });
  root.querySelectorAll("[data-player-photo-preview]").forEach(node => paintAvatar(node, node.getAttribute("data-player-photo-preview")));
  paintAvatar($("profileInitial"), currentProfileId);
}

function readImageAsAvatar(file) {
  return new Promise((resolve, reject) => {
    if (!file || !/^image\/(png|jpe?g|webp)$/.test(file.type)) return reject(new Error("photoTypeError"));
    if (file.size > 12 * 1024 * 1024) return reject(new Error("photoSizeError"));
    const objectUrl = URL.createObjectURL(file);
    const image = new Image();
    const finish = (error, value) => { URL.revokeObjectURL(objectUrl); error ? reject(error) : resolve(value); };
    image.onload = () => {
      try {
        const size = 256;
        const canvas = document.createElement("canvas");
        canvas.width = size; canvas.height = size;
        const context = canvas.getContext("2d");
        const scale = Math.max(size / image.width, size / image.height);
        const width = image.width * scale, height = image.height * scale;
        context.drawImage(image, (size - width) / 2, (size - height) / 2, width, height);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
        if (!dataUrl.startsWith("data:image/jpeg;base64,") || dataUrl.length > 120000) return finish(new Error("photoSizeError"));
        finish(null, dataUrl);
      } catch (error) { finish(error); }
    };
    image.onerror = () => finish(new Error("photoTypeError"));
    image.src = objectUrl;
  });
}

function savePlayerPhoto(playerId, dataUrl) {
  return updateDoc(doc(db, "players", String(playerId)), { photo: dataUrl });
}

function removePlayerPhoto(playerId) {
  return updateDoc(doc(db, "players", String(playerId)), { photo: deleteField() });
}

function openPhotoPicker(playerId) {
  if (!canEditPhoto(playerId)) return;
  photoTargetPlayerId = String(playerId);
  const input = $("photoInput");
  if (!input) return;
  input.value = "";
  input.click();
}

async function handlePhotoInput(event) {
  const input = event.target;
  const file = input.files?.[0];
  input.value = "";
  const playerId = photoTargetPlayerId;
  photoTargetPlayerId = "";
  if (!file || !playerId) return;
  try {
    const dataUrl = await readImageAsAvatar(file);
    await savePlayerPhoto(playerId, dataUrl);
    notify(t("photoSaved"));
  } catch (error) {
    console.error(error);
    const message = error?.message === "photoTypeError" || error?.message === "photoSizeError" ? error.message : "photoFailed";
    notify(t(message), "error");
  }
}

async function removePhotoFlow(playerId) {
  if (!canEditPhoto(playerId)) return;
  try {
    await removePlayerPhoto(playerId);
    notify(t("photoRemoved"));
  } catch (error) {
    console.error(error);
    notify(t("photoFailed"), "error");
  }
}

/* Reversible visibility. Hidden players keep every match, award and statistic. */
async function hidePlayerFlow(playerId) {
  if (!isAdmin || !isDataReady()) return;
  try {
    await updateDoc(doc(db, "players", String(playerId)), { hidden: true });
    notify(t("playerHidden"));
  } catch (error) {
    console.error(error);
    notify(t("hidePlayerFailed"), "error");
  }
}

async function unhidePlayerFlow(playerId) {
  if (!isAdmin || !isDataReady()) return;
  try {
    await updateDoc(doc(db, "players", String(playerId)), { hidden: deleteField() });
    notify(t("playerUnhidden"));
  } catch (error) {
    console.error(error);
    notify(t("hidePlayerFailed"), "error");
  }
}

function renderAccountPhoto() {
  const box = $("accountPhoto");
  if (!box) return;
  const playerId = linkedPlayerId;
  const visible = communityEnabled && !isAdmin && !!playerId;
  box.classList.toggle("hidden", !visible);
  if (!visible) { box.replaceChildren(); return; }
  const id = String(playerId);
  const name = playerName(id);
  const photo = playerPhoto(id);
  box.innerHTML = `<div class="card-heading"><div><div class="eyebrow">${esc(t('playerPhoto'))}</div><h2><bdi dir="auto">${esc(name)}</bdi></h2></div></div>
    <div class="photo-field">
      <span class="photo-preview${photo ? ' has-photo' : ''}" data-player-photo-preview="${esc(id)}" role="img" aria-label="${esc(t('photoAlt', { name }))}"${photo ? ` style="background-image:url(&quot;${esc(photo)}&quot;)"` : ''}>${photo ? '' : esc(buildPlayerAvatar(name).initials)}</span>
      <div class="photo-actions">
        <button type="button" class="btn btn-quiet" data-player-photo="${esc(id)}">${esc(t(photo ? 'changePhoto' : 'setPhoto'))}</button>
        ${photo ? `<button type="button" class="btn btn-quiet" data-player-photo-remove="${esc(id)}">${esc(t('removePhoto'))}</button>` : ''}
      </div>
    </div>
    <p class="subnote">${esc(t('playerPhotoCardLead'))}</p>`;
}

/* =========================================================
   ADMIN ENTRY EDIT / DELETE
======================================================== */

function entryById(id) {
  return rawLogs.find(log => String(log.id) === String(id)) || null;
}

function openEntryEditor(id) {
  if (!isAdmin) return notify(t("adminRequired"), "warning");
  const entry = entryById(id);
  if (!entry) return;
  editingEntryId = String(id);
  const additional = isGoalAddition(entry);
  const playerSelect = $("editPlayer");
  if (playerSelect) {
    playerSelect.innerHTML = players.filter(player => player.hidden !== true || String(player.id) === String(entry.playerId)).slice().sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")))
      .map(player => `<option value="${esc(player.id)}">${esc(player.name || "")}</option>`).join("");
    playerSelect.value = String(entry.playerId || "");
  }
  if ($("editDate")) $("editDate").value = String(entry.date || "");
  if ($("editGoals")) $("editGoals").value = String(Math.max(0, Math.min(99, Number(entry.goals) || 0)));
  if ($("editResult")) $("editResult").value = normalizeResult(entry);
  if ($("editSide")) $("editSide").value = additional ? (goalAdditionSide(entry) || "A") : normalizeSide(entry);
  if ($("editGoalType")) $("editGoalType").value = isOwnGoal(entry) ? "own" : "normal";
  if ($("entryEditTitle")) $("entryEditTitle").textContent = t(additional ? "editAdditionalTitle" : "editEntryTitle");
  if ($("entryEditLead")) $("entryEditLead").textContent = t(additional ? "editAdditionalLead" : "entryEditorLead");
  if ($("editLockedNote")) $("editLockedNote").hidden = !additional;
  for (const fieldId of ["editDate", "editPlayer", "editResult"]) if ($(fieldId)) $(fieldId).disabled = additional;
  if ($("entryEditError")) $("entryEditError").hidden = true;
  refreshSlots('edit',entry.assistIds || []);
  openModal("entryEditModal", additional ? "editGoals" : "editDate");
}

async function saveEntryEdit(event) {
  event.preventDefault();
  if (!isAdmin) return;
  const entry = entryById(editingEntryId);
  if (!entry) return closeModal();
  const errorBox = $("entryEditError");
  const fail = message => {
    if (errorBox) { errorBox.textContent = message; errorBox.hidden = false; }
    else notify(message, "warning");
  };
  const additional = isGoalAddition(entry);
  const goals = Number($("editGoals")?.value);
  if (!Number.isInteger(goals) || goals < 0 || goals > 99) return fail(t("invalidGoals"));
  const ownGoal = $("editGoalType")?.value === "own";
  let payload;
  if (additional) {
    if (!goals) return fail(t('invalidAdditionalGoals'));
    payload = { goals, ownGoal, createdAt: Date.now(), goalAddition: { side: $("editSide")?.value === "B" ? "B" : "A" } };
  } else {
    const playerId = String($("editPlayer")?.value || "");
    const date = String($("editDate")?.value || "");
    const result = $("editResult")?.value || "";
    const side = $("editSide")?.value || "";
    if (!players.some(player => String(player.id) === playerId)) return fail(t("choosePlayer"));
    if (!isValidISODate(date)) return fail(t("invalidDate"));
    if (!["win", "draw", "loss"].includes(result) || !["A", "B"].includes(side)) return fail(t("invalidSelection"));
    const siblings = rawLogs.filter(log => String(log.id) !== String(entry.id) && !isGoalAddition(log)
      && String(log.playerId) === playerId && String(log.date || "").trim() === date);
    if (siblings.some(log => isOwnGoal(log) === ownGoal)) return fail(t("duplicateEntry", { type: t(ownGoal ? "ownGoal" : "normal") }));
    if (siblings.length) {
      const existing = siblings.slice().sort(compareRawLogsNewestFirst)[0];
      if (normalizeResult(existing) !== result || normalizeSide(existing) !== side) return fail(t("metadataMismatch"));
    }
    payload = { playerId, date, goals, result, side, ownGoal, createdAt: Date.now() };
  }
  try { attachSlots('edit',payload,entry); } catch { return fail(t('invalidAssist')); }
  const button = $("btnSaveEntryEdit");
  setButtonBusy(button, true, t("saving"));
  try {
    await updateDoc(doc(db, "logs", String(entry.id)), payload);
    closeModal();
    notify(t("entryUpdated"));
  } catch (error) {
    console.error("Entry update failed:", error);
    fail(t("entryUpdateFailed"));
  } finally {
    setButtonBusy(button, false, t("saveChanges"));
  }
}

function openDeleteEntry(id) {
  if (!isAdmin) return notify(t("adminRequired"), "warning");
  const entry = entryById(id);
  if (!entry) return;
  deletingEntryId = String(id);
  if ($("entryDeleteSummary")) {
    $("entryDeleteSummary").textContent = `${playerName(entry.playerId)} — ${String(entry.date || "")} — ${t(isGoalAddition(entry) ? "additionalGoals" : normalizeResult(entry))} · ${t("goals")}: ${Math.max(0, Number(entry.goals) || 0)}`;
  }
  openModal("entryDeleteModal", "btnConfirmDeleteEntry");
}

async function confirmDeleteEntry() {
  if (!isAdmin) return;
  const entry = entryById(deletingEntryId);
  if (!entry) return closeModal();
  const button = $("btnConfirmDeleteEntry");
  setButtonBusy(button, true, t("deleteEntry"));
  try {
    await deleteDoc(doc(db, "logs", String(entry.id)));
    deletingEntryId = "";
    closeModal();
    notify(t("entryDeleted"));
  } catch (error) {
    console.error("Entry delete failed:", error);
    notify(t("entryDeleteFailed"), "error");
  } finally {
    setButtonBusy(button, false, t("confirmDeleteEntry"));
  }
}


function renderCompare() {
  const aId = String(currentProfileId || "");
  const bId = String($("cmpPlayerB")?.value || "");
  const box = $("compareResult");
  const shareButton = $("btnShareComparison");
  const meetingsButton = $('btnComparisonMeetings');
  if (!box) return;
  shareButton?.classList.add("hidden");
  meetingsButton?.classList.add('hidden');
  if (!aId || !bId || aId === bId) {
    box.replaceChildren();
    updatePageContext("playerprofile");
    return;
  }
  const aPlayer = players.find(player => String(player.id) === aId);
  const bPlayer = players.find(player => String(player.id) === bId);
  if (!aPlayer || !bPlayer) {
    box.innerHTML = emptyState("!", t("playersNotFound"), t("playersNotFoundLead"), true);
    return;
  }
  shareButton?.classList.remove("hidden");
  meetingsButton?.classList.remove('hidden');
  updatePageContext("compare", `${aPlayer.name} ${t("versus")} ${bPlayer.name}`);
  const scope = seasonScope();
  const aStats = computeComparisonWindow(scope, aId, comparisonScope);
  const bStats = computeComparisonWindow(scope, bId, comparisonScope);
  const aForm = scope.forms[aId] || { formResults: [], formPoints: 0 };
  const bForm = scope.forms[bId] || { formResults: [], formPoints: 0 };
  const h2h = computeHeadToHead(aId, bId);
  const identity = (player, side) => `<button type="button" class="compareName compare-player-${side} inline-player-link" data-open-player="${esc(player.id)}"><span class="compare-avatar" aria-hidden="true">${esc(buildPlayerAvatar(player.name).initials)}</span><bdi dir="auto">${esc(player.name)}</bdi><span class="sr-only"> ${esc(t("openProfileAction"))}</span></button>`;
  const metric = (key, label = key, format = String) => compareStatLine(t(label), format(aStats[key]), format(bStats[key]), aStats[key], bStats[key]);
  box.innerHTML = `
    <div class="card compare-identities">
      <div class="compareHeader horizontal">
        ${identity(aPlayer, 'a')}<div class="compareVs">${esc(t("versus"))}</div>${identity(bPlayer, 'b')}
      </div>
    </div>
    <div class="card compare-individual">
      <h2 class="card-title">${esc(t("individualStats"))}</h2>
      ${periodPicker()}
      <div class="segment-control compare-scope" role="group" aria-label="${esc(t('comparisonPeriod'))}">
        <button type="button" data-compare-scope="all" aria-pressed="${comparisonScope === 'all'}">${esc(chosenPeriod === '' ? t('allTime') : t('periodStats'))}</button>
        <button type="button" data-compare-scope="recent" aria-pressed="${comparisonScope === 'recent'}">${esc(t('recentFive'))}</button>
      </div>
      ${comparisonScope === 'recent' ? `<p class="compare-scope-caption">${esc(t('recentFiveEach'))}</p>` : ''}
      <div class="compareTable">
        ${metric('matches')}
        ${metric('goals')}
        ${metric('assists')}
        ${metric('contributions')}
        ${metric('apm','apm',fmt2)}
        ${metric('cpm','cpm',fmt2)}
        ${metric('wins')}
        ${metric('winPct', 'winPct', fmtPct)}
        ${metric('gpm', 'gpm', fmt2)}
        ${metric('best', 'bestWinStreak')}
        ${compareFormStatLine(t("form"), renderFormDots(aForm.formResults || []), renderFormDots(bForm.formResults || []), aForm.formPoints, bForm.formPoints)}
      </div>
    </div>
    ${communityEnabled ? renderAwardComparison(highlights?.getStatistics(), aId, bId, language) : ''}
    <div class="card compare-head-to-head">
      <h2 class="card-title">${esc(t("headToHead"))}</h2>
      ${renderDuelRecord(model,aPlayer,bPlayer,h2h,language)}
    </div>
    <div class="card compare-together">
      <h2 class="card-title">${esc(t("teammatesRecord"))}</h2>
      <span class="compare-scope-caption">${esc(t('allTime'))}</span>
      <div class="compareRows">
        ${compareCenterValueRow(t("matches"), h2h.togetherMatches)}
        ${compareCenterValueRow(t("wins"), h2h.togetherWins)}
        ${compareCenterValueRow(t("draws"), h2h.togetherDraws)}
        ${compareCenterValueRow(t("losses"), h2h.togetherLosses)}
      </div>
    </div>
    <article id="comparisonMeetings" class="card comparison-meetings" aria-labelledby="comparisonMeetingsTitle">
      <div class="card-heading"><h2 id="comparisonMeetingsTitle" tabindex="-1">${esc(t('sharedMatches'))}</h2><span id="comparisonMeetingsCount" class="status-pill" role="status"></span></div>
      <p class="compare-scope-caption">${esc(t('allTime'))}</p>
      <div id="comparisonMeetingsModes" class="segment-control" role="group" aria-label="${esc(t('meetingType'))}">
        <button type="button" data-meetings-mode="against" aria-pressed="true" aria-controls="comparisonMeetingsList">${esc(t('asOpponents'))}</button>
        <button type="button" data-meetings-mode="together" aria-pressed="false" aria-controls="comparisonMeetingsList">${esc(t('sameTeam'))}</button>
      </div>
      <div class="meeting-player-labels"><bdi dir="auto">${esc(aPlayer.name)}</bdi><span>${esc(t('goals'))}</span><bdi dir="auto">${esc(bPlayer.name)}</bdi></div>
      <div id="comparisonMeetingsList" class="comparison-meeting-list"></div>
      <button type="button" id="btnMoreComparisonMeetings" class="btn btn-quiet full" hidden>${esc(t('showMoreMatches'))}</button>
    </article>`;
  renderComparisonMeetings();
}

function renderComparisonMeetings() {
  const list = $('comparisonMeetingsList');
  if (!list) return;
  const rows = computeSharedMatches(model, currentProfileId, comparisonPlayerId, comparisonMeetingsMode);
  const page = paginateItems(rows, comparisonMeetingsLimit);
  $('comparisonMeetingsModes')?.querySelectorAll('[data-meetings-mode]').forEach(button =>
    button.setAttribute('aria-pressed', String(button.dataset.meetingsMode === comparisonMeetingsMode)));
  if ($('comparisonMeetingsCount')) $('comparisonMeetingsCount').textContent = countText(language, rows.length, 'match');
  if ($('btnMoreComparisonMeetings')) $('btnMoreComparisonMeetings').hidden = !page.remaining;
  const side = (row, key, name) => {
    const result = ['win','draw','loss'].includes(row[key+'Result']) ? row[key+'Result'] : 'loss';
    const own = row[key+'OwnGoals'];
    return `<span class="meeting-side"><span class="sr-only">${esc(name)}: </span><strong>${row[key+'Goals']}</strong><span class="sr-only">${esc(t('goals'))}</span><span class="meeting-outcome ${result}">${esc(t(result))}</span>${own ? `<small class="meeting-own">${esc(t('ownGoals'))}: ${own}</small>` : ''}</span>`;
  };
  if (!rows.length) {
    list.innerHTML = emptyState('◷', t(comparisonMeetingsMode === 'together' ? 'noTogetherMatches' : 'noAgainstMatches'), '');
    return;
  }
  list.innerHTML = page.visible.map(row => `<button type="button" class="meeting-row" data-open-match="${esc(row.matchKey)}">
    ${side(row,'a',playerName(currentProfileId))}
    <span class="meeting-date"><time datetime="${esc(row.date)}">${esc(formatMatchDate(row.date))}</time><span>${esc(t('details'))}<span aria-hidden="true"> ↗</span></span></span>
    ${side(row,'b',playerName(comparisonPlayerId))}
  </button>`).join('');
}


/* =========================================================
   HEAD TO HEAD
========================================================= */

function computeHeadToHead(aId, bId) {
  return computeFootballHeadToHead(model, aId, bId);
}


/* =========================================================
   COMPARE UI
========================================================= */

function compareCenterValueRow(
  label,
  value
) {

  return `

    <div class="compareRow compareRowCenterOnly">

      <div class="compareSingleWrap">

        <span class="compareSingleLabel">
          ${esc(label)}
        </span>

        <span class="compareSingleVal">
          ${esc(value)}
        </span>

      </div>

    </div>

  `;

}


function compareCompactDualRow(
  label,
  leftVal,
  rightVal
) {

  return `

    <div class="compareRow compareRowCompactDual">

      <div class="compareCompactSide">
        ${esc(leftVal)}
      </div>

      <div class="compareCompactLabel">
        ${esc(label)}
      </div>

      <div class="compareCompactSide">
        ${esc(rightVal)}
      </div>

    </div>

  `;

}


function compareStatLine(
  label,
  aDisplay,
  bDisplay,
  aRaw = null,
  bRaw = null
) {

  const outcome = aRaw === null || bRaw === null ? "tie" : compareMetricValues(aRaw, bRaw);
  const leftBetter = outcome === "left";
  const rightBetter = outcome === "right";
  const tied = outcome === "tie";


  return `

    <div class="compareStatLine compare-metric">

      <div class="compareSide ${leftBetter ? "better" : ""}">
        <span>${esc(aDisplay)}</span>
        ${leftBetter ? `<span class="sr-only">${esc(t("bestLabel"))}</span>` : ""}
      </div>

      <div class="compareCenter">
        ${esc(label)}
        ${tied ? `<span class="sr-only">${esc(t("tie"))}</span>` : ""}
      </div>

      <div class="compareSide ${rightBetter ? "better" : ""}">
        <span>${esc(bDisplay)}</span>
        ${rightBetter ? `<span class="sr-only">${esc(t("bestLabel"))}</span>` : ""}
      </div>

      <div class="compare-bars" aria-hidden="true"><span style="--bar-width:${aRaw > 0 ? aRaw / Math.max(aRaw, bRaw) * 100 : 0}%"></span><span style="--bar-width:${bRaw > 0 ? bRaw / Math.max(aRaw, bRaw) * 100 : 0}%"></span></div>
    </div>

  `;

}


function compareFormStatLine(
  label,
  aDisplay,
  bDisplay,
  aRaw = null,
  bRaw = null
) {

  const outcome = aRaw === null || bRaw === null ? "tie" : compareMetricValues(aRaw, bRaw);
  const leftBetter = outcome === "left";
  const rightBetter = outcome === "right";
  const tied = outcome === "tie";


  return `

    <div class="compareStatLine compareStatLineForm">

      <div class="compareSide compareFormSide ${leftBetter ? "better" : ""}">
        <span>${aDisplay}</span>
        ${leftBetter ? `<span class="better-tag"><span aria-hidden="true">✓</span> ${esc(t("bestLabel"))}</span>` : ""}
      </div>

      <div class="compareCenter">
        ${esc(label)}
        ${tied ? `<span class="tie-tag"><span aria-hidden="true">=</span> ${esc(t("tie"))}</span>` : ""}
      </div>

      <div class="compareSide compareFormSide ${rightBetter ? "better" : ""}">
        <span>${bDisplay}</span>
        ${rightBetter ? `<span class="better-tag"><span aria-hidden="true">✓</span> ${esc(t("bestLabel"))}</span>` : ""}
      </div>

    </div>

  `;

}


/* =========================================================
   HELPERS
========================================================= */

function tile(
  label,
  value,
  tone = ""
) {

  return `

    <div class="statTile ${esc(tone)}">

      <div class="stLabel">
        ${esc(label)}
      </div>

      <div class="stValue">
        ${esc(value)}
      </div>

    </div>

  `;

}


function emptyState(icon, title, message, compact = false) {
  return `
    <div class="empty-state ${compact ? "compact" : ""}">
      <span class="empty-icon" aria-hidden="true">${esc(icon)}</span>
      <strong>${esc(title)}</strong>
      <p>${esc(message)}</p>
    </div>
  `;
}


function renderFormDots(results, large = false) {
  if (!Array.isArray(results) || !results.length) return `<span class="note">—</span>`;
  const label = { win: t("win"), draw: t("draw"), loss: t("loss") };
  return `<span class="result-dots ${large ? "large" : ""}" aria-label="${esc(results.map(result => label[result] || label.loss).join(", "))}">${results.map(result => {
    const safeResult = result === "win" || result === "draw" ? result : "loss";
    return `<span class="result-dot ${safeResult}" title="${esc(label[safeResult])}">${esc(label[safeResult].charAt(0))}</span>`;
  }).join("")}</span>`;
}


/* =========================================================
   SORT
========================================================= */

function sorter(
  k
) {

  if (
    k === "name"
  ) {

    return (
      (
        a,
        b
      ) =>
        a.name.localeCompare(
          b.name
        )
    );

  }


  if (
    k === "form"
  ) {

    return (
      (
        a,
        b
      ) =>

        (
          Number(
            b.formPoints || 0
          )
          -
          Number(
            a.formPoints || 0
          )
        )

        ||

        (
          Number(
            b.winPct || 0
          )
          -
          Number(
            a.winPct || 0
          )
        )

        ||

        (
          Number(
            b.goals || 0
          )
          -
          Number(
            a.goals || 0
          )
        )

        ||

        a.name.localeCompare(
          b.name
        )
    );

  }


  const key =
    (
      {
        assists:'assists', contributions:'contributions', apm:'apm', cpm:'cpm',
        winPct:
          "winPct",

        goals:
          "goals",

        gpm:
          "gpm",

        wins:
          "wins",

        matches:
          "matches",

        curStreak:
          "curStreak",

        bestStreak:
          "bestStreak"
      }[k]
    )
    ||
    "winPct";


  return (
    (
      a,
      b
    ) =>

      (
        Number(
          b[key] || 0
        )
        -
        Number(
          a[key] || 0
        )
      )

      ||

      (
        Number(
          b.goals || 0
        )
        -
        Number(
          a.goals || 0
        )
      )

      ||

      a.name.localeCompare(
        b.name
      )
  );

}


/* =========================================================
   DATE / ENTRY SORT
========================================================= */

function compareRawLogsNewestFirst(
  a,
  b
) {

  const da =
    String(
      a.date || ""
    );


  const db =
    String(
      b.date || ""
    );


  if (
    da !== db
  ) {

    return (
      db.localeCompare(
        da
      )
    );

  }


  return (

    Number(
      b.createdAt || 0
    )

    -

    Number(
      a.createdAt || 0
    )

  );

}


function compareRawLogsOldestFirst(
  a,
  b
) {

  const da =
    String(
      a.date || ""
    );


  const db =
    String(
      b.date || ""
    );


  if (
    da !== db
  ) {

    return (
      da.localeCompare(
        db
      )
    );

  }


  return (

    Number(
      a.createdAt || 0
    )

    -

    Number(
      b.createdAt || 0
    )

  );

}


function compareParticipationsOldestFirst(
  a,
  b
) {

  if (
    a.date !==
    b.date
  ) {

    return (
      a.date.localeCompare(
        b.date
      )
    );

  }


  if (
    a.matchKey !==
    b.matchKey
  ) {

    return (
      a.matchKey.localeCompare(
        b.matchKey
      )
    );

  }


  return (

    Number(
      a.createdAt || 0
    )

    -

    Number(
      b.createdAt || 0
    )

  );

}


/* =========================================================
   RESULT ICON
========================================================= */

function resultIcon(
  result
) {

  if (
    result === "win"
  ) {

    return "🟢";

  }


  if (
    result === "draw"
  ) {

    return "🟡";

  }


  return "🔴";

}


/* =========================================================
   PLAYER NAME
========================================================= */

function playerName(
  id
) {

  return (

    model.playerById?.get(String(id))
    ?.name

    ||

    t("unknown")

  );

}


/* =========================================================
   LOCAL DATE
========================================================= */

function localISODate() {

  const d =
    new Date();


  const y =
    d.getFullYear();


  const m =
    String(
      d.getMonth()
      +
      1
    )
    .padStart(
      2,
      "0"
    );


  const day =
    String(
      d.getDate()
    )
    .padStart(
      2,
      "0"
    );


  return (
    `${y}-${m}-${day}`
  );

}


function formatMatchDate(date) {
  const parts = String(date || "").split("-").map(Number);
  if (parts.length !== 3 || parts.some(part => !Number.isFinite(part))) return String(date || "");
  return new Intl.DateTimeFormat(language === "ar" ? "ar-SA-u-ca-gregory" : "en", { day: "numeric", month: "short", year: "numeric" })
    .format(new Date(parts[0], parts[1] - 1, parts[2]));
}


/* =========================================================
   MONTH LABEL
========================================================= */

function formatMonthLabel(
  monthKey
) {

  const [
    y,
    m
  ] =
    monthKey
      .split("-")
      .map(Number);


  if (
    !y ||
    !m
  ) {

    return monthKey;

  }


  return (

    new Intl.DateTimeFormat(
      language === "ar" ? "ar-SA-u-ca-gregory" : "en",
      {
        month:
          "long",

        year:
          "numeric"
      }
    )
    .format(
      new Date(
        y,
        m - 1,
        1
      )
    )

  );

}


/* =========================================================
   FORMAT
========================================================= */

function formatFormPoints(
  n
) {

  return (
    Number.isInteger(n)
      ?
      String(n)
      :
      Number(
        n || 0
      )
      .toFixed(1)
  );

}


function clampInt(
  v,
  min,
  max
) {

  const n =
    Math.floor(
      Number(v)
    );


  if (
    !Number.isFinite(n)
  ) {

    return min;

  }


  return (
    Math.max(
      min,
      Math.min(
        max,
        n
      )
    )
  );

}


function round1(
  n
) {

  return (

    Math.round(
      (
        Number(n)
        +
        Number.EPSILON
      )
      *
      10
    )

    /

    10

  );

}


function fmtPct(
  x
) {

  return (

    `${

      Math.round(

        (
          Number(x)
          ||
          0
        )

        *

        100

      )

    }%`

  );

}


function fmt2(
  x
) {

  return (
    (
      Number(x)
      ||
      0
    )
    .toFixed(2)
  );

}


function fmt1(
  x
) {

  return (
    (
      Number(x)
      ||
      0
    )
    .toFixed(1)
  );

}


function medal(
  i
) {

  return (
    i === 0
      ?
      "🥇"
      :
      i === 1
        ?
        "🥈"
        :
        i === 2
          ?
          "🥉"
          :
          ""
  );

}


function dashItem(
  titleMarkup,
  metaMarkup,
  playerId = "",
  playerDisplayName = ""
) {

  return `

    <button type="button" class="item player-link" data-open-player="${esc(playerId)}">

      <div>

        <div class="name">
          ${titleMarkup}
        </div>

        <div class="meta">
          ${metaMarkup}
        </div>

      </div><span class="sr-only">${esc(t("openProfileAction"))}</span>

    </button>

  `;

}


/* =========================================================
   HTML ESCAPE
========================================================= */

function esc(
  s
) {

  return (
    String(s)

      .replaceAll(
        "&",
        "&amp;"
      )

      .replaceAll(
        "<",
        "&lt;"
      )

      .replaceAll(
        ">",
        "&gt;"
      )

      .replaceAll(
        '"',
        "&quot;"
      )

      .replaceAll(
        "'",
        "&#039;"
      )
  );

}


/* =========================================================
   EXPORT
========================================================= */

async function exportJSON() {

  if (!isAdmin) return notify(t("adminRequired"), "warning");
  if (!isDataReady()) return notify(t("dataStillLoading"), "warning");

  /*
    Export RAW Firebase data,
    not aggregated data.

    This preserves the true backup.
  */

  const data = {

    exportedAt:
      new Date()
        .toISOString(),

    players: rawPlayers,

    logs:
      rawLogs

  };

  if (isNativeApp()) {
    if (exportBusy) return;
    exportBusy = true;
    updateDataActionState();
    try { await exportNativeJSON(JSON.stringify(data, null, 2), backupFileName(localISODate())); }
    catch { notify(t("exportFailed"), "error"); }
    finally { exportBusy = false; updateDataActionState(); }
    return;
  }

  const blob =
    new Blob(
      [
        JSON.stringify(
          data,
          null,
          2
        )
      ],
      {
        type:
          "application/json"
      }
    );


  const url =
    URL.createObjectURL(
      blob
    );


  const a =
    document.createElement(
      "a"
    );


  a.href =
    url;


  a.download =
    `ftbll_backup_${localISODate()}.json`;


  document.body.appendChild(
    a
  );


  a.click();


  a.remove();


    URL.revokeObjectURL(
      url
    );

  notify(t("backupDone"));

}


/* =========================================================
   RESET
========================================================= */

async function resetAllData() {

  let deletedLogs = 0;
  let deletedPlayers = 0;

  try {

    const logsSnap =
      await getDocs(
        logsRef
      );


    for (
      const d
      of
      logsSnap.docs
    ) {

      await deleteDoc(
        doc(
          db,
          "logs",
          d.id
        )
      );

      deletedLogs += 1;

    }

    const playersSnap =
      await getDocs(
        playersRef
      );


    for (
      const d
      of
      playersSnap.docs
    ) {

      await deleteDoc(
        doc(
          db,
          "players",
          d.id
        )
      );

      deletedPlayers += 1;

    }

    notify(t("resetDone"));


  } catch (e) {

    console.error(e);


    notify(
      deletedLogs || deletedPlayers
        ? t("resetPartial", { logs: deletedLogs, players: deletedPlayers })
        : t("resetFailed"),
      "error"
    );

  }

}
