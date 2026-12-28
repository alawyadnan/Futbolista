import { collection, doc, getDoc, getDocsFromServer, onSnapshot, query, where, orderBy, limit, runTransaction, setDoc, updateDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, sendPasswordResetEmail, sendEmailVerification, reload } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { ballotChoices, moveVoteChoiceUp, planEntryVoting, selectVotingSession, sessionDocumentId, tallyBallots, timestampMillis, validateBallot, validateProfile, votingState } from './community-engine.js?v=500436';
import { renderWithFormDraft } from './ux-utils.js?v=500436';
import { accountJourney, authFeedbackKey, setAccountButtonLabel } from './account-ux.js?v=500436';
import { awardPodium, motmWinners } from './highlights-engine.js?v=500436';

export function createCommunity({ db, auth, getModel, getPlayers, isDataReady, t, esc, notify, openProfile, onProfilesChanged, showAccount, onLinkChanged = () => {}, onResultsChanged = () => {} }) {
  const $ = id => document.getElementById(id);
  let user = null, admin = false, link = null, linkRequest = null, accountReady = false;
  let accounts = [], links = new Map(), accountsReady = false, lastLinkPlayerId = '__unset__', accountsStop = null, linksStop = null;
  let profiles = new Map(), sessions = [], requests = [], ownBallot = null, ballotKey = '', accountError = false;
  let ownStops = [], adminStop = null, ballotStop = null, busy = false, authMode = 'signin';
  let generation = 0, lastPhase = '', timer = null, expiryTimer = null, ballotDirty = false;
  let accountView = '';
  let deletionRequest = null, deletionReady = false, deletionError = false, deletionRequests = [], deletionStop = null;
  let editingRequest = false, passwordVisible = false, accountFeedback = null;
  let selectedSessionId = '';
  const results = new Map(), resultLoads = new Map();
  const publicStops = [];
  let sessionsReady = false, sessionsError = false, loadingArchive = false, disposed = false;
  let stopSessions = null, sessionsDeadline = null;
  let archiveCheckedAt = Date.now();
  const ARCHIVE_FRESHNESS_MS = 5 * 60 * 1000;
  const VOTE_READ_TIMEOUT_MS = 12_000;
  let receiptStops = [], receiptKey = '';
  const resultErrors = new Set(), receiptCounts = new Map();
  let adminVoteSessionId = '', adminVoteStatus = 'idle', adminVoteRead = 0;
  let adminVoteBallots = [];
  const playerName = id => getPlayers().find(player => String(player.id) === id)?.name || t('unknown');
  const errorMessage = error => t(authFeedbackKey(error) || (error?.code === 'permission-denied' ? 'communityDenied' : error?.message && ['playerAlreadyLinked','accountAlreadyLinked','invalidProfile','invalidDisplayName','invalidNumber','linkedRequired','votingClosed','chooseThree','uniqueChoices','noSelfVote','invalidCandidate','participantRequired','sessionTooLarge','sessionTooSmall','deletionActionsPaused'].includes(error.message) ? error.message : 'communityFailed'));
  const button = (action, label, extra = '') => `<button type="button" class="btn btn-quiet" data-community-action="${action}" ${extra}>${esc(t(label))}</button>`;
  const field = (id, label, type = 'text', value = '', extra = '') => `<label class="field" for="${id}"><span>${esc(t(label))}</span><input id="${id}" name="${id}" class="input" type="${type}" value="${esc(value)}" ${extra}></label>`;
  const option = (id, label, selected = '') => `<option value="${esc(id)}" ${id === selected ? 'selected' : ''}>${esc(label)}</option>`;

  function activeSession() { return selectVotingSession(sessions,selectedSessionId,link?.playerId); }
  const sessionDate = session => {
    const date = new Date(`${session.date}T12:00:00`);
    return Number.isNaN(date.getTime()) ? session.date : new Intl.DateTimeFormat(document.documentElement.lang === 'ar' ? 'ar-SA-u-ca-gregory' : 'en-GB',{day:'numeric',month:'long',year:'numeric'}).format(date);
  };
  function render() { renderAccount(); renderRequests(); renderAdminAccounts(); renderAdminVoting(); renderVoting(); }
  function renderAccount() {
    const view = `${generation}:${authMode}:${editingRequest}:${accountReady}:${accountError}:${deletionReady}:${deletionError}:${!!deletionRequest}:${link?.playerId || ''}:${linkRequest?.status || ''}`;
    renderWithFormDraft($('accountContent'), renderAccountContent, accountView === view);
    accountView = view;
    const card = $('accountContent')?.querySelector('.account-card');
    if (card) card.insertAdjacentHTML('beforeend', `<p id="accountFeedback" class="account-feedback ${accountFeedback?.tone || ''}" role="${accountFeedback?.tone === 'error' ? 'alert' : 'status'}" ${accountFeedback ? '' : 'hidden'}>${esc(accountFeedback?.message || '')}</p>`);
    if (busy) $('accountContent')?.querySelectorAll('button').forEach(button => { button.disabled = true; });
    renderDeletion();
  }
  function renderDeletion() {
    const box = $('accountDeletion');
    if (!box) return;
    box.classList.toggle('hidden', !user);
    if (!user) { box.replaceChildren(); return; }
    const content = deletionError ? `<p role="alert">${esc(t('deletionLoadFailed'))}</p>${button('refresh-account','retryData')}`
      : !deletionReady ? `<p role="status">${esc(t('loadingAccount'))}</p>`
      : deletionRequest ? `<p role="status">${esc(t('deletionPending'))}</p>`
      : `<form id="accountDeletionForm"><p>${esc(t('deletionLead'))}</p><label class="deletion-confirm"><input type="checkbox" name="confirmDeletion" required><span>${esc(t('deletionConfirm'))}</span></label><button type="submit" class="btn dangerBtn" ${busy ? 'disabled' : ''}>${esc(t('requestDeletion'))}</button></form>`;
    renderWithFormDraft(box, () => { box.innerHTML = `<h2>${esc(t('deleteAccount'))}</h2>${content}`; }, deletionReady && !deletionRequest && !deletionError);
  }
  function renderDeletionRequests() {
    const box = $('adminDeletionRequests');
    if (!box) return;
    box.classList.toggle('hidden', !admin);
    if (!admin) { box.replaceChildren(); return; }
    box.innerHTML = `<h2>${esc(t('deletionRequests'))}</h2><p class="note">${esc(t('deletionAdminLead'))}</p>${deletionRequests.length ? deletionRequests.map(item => `<div class="account-request-row"><div><strong><bdi>${esc(item.email)}</bdi></strong><small><bdi>${esc(item.uid)}</bdi></small><small>${esc(item.createdAt?.toDate ? new Intl.DateTimeFormat(document.documentElement.lang,{dateStyle:'medium'}).format(item.createdAt.toDate()) : '—')}</small></div></div>`).join('') : `<p>${esc(t('noDeletionRequests'))}</p>`}`;
  }
  function feedback(message, tone = 'success') {
    accountFeedback = { message, tone };
    const box = $('accountFeedback');
    if (!box) return;
    box.className = `account-feedback ${tone}`;
    box.setAttribute('role', tone === 'error' ? 'alert' : 'status');
    box.textContent = message; box.hidden = false;
  }
  function journey() {
    return `<ol class="account-journey" aria-label="${esc(t('accountSetup'))}">${accountJourney({emailVerified:user?.emailVerified,linked:!!link,requestStatus:linkRequest?.status}).map((step,index) => `<li class="${step.complete ? 'complete' : step.current ? 'current' : ''}" ${step.current ? 'aria-current="step"' : ''}><span aria-hidden="true">${step.complete ? '✓' : index + 1}</span><strong>${esc(t(step.label))}</strong></li>`).join('')}</ol>`;
  }
  function renderAccountContent() {
    const box = $('accountContent');
    if (!box) return;
    setAccountButtonLabel($('btnAccount'), t(link ? 'myProfile' : 'account'));
    if (!user) {
      box.innerHTML = `<article class="card account-card"><div class="account-mark" aria-hidden="true">◉</div><h2>${esc(t(authMode === 'signup' ? 'createAccount' : 'signIn'))}</h2>
        <div class="account-modes">${button('signin-mode','signIn',`aria-pressed="${authMode === 'signin'}"`)}${button('signup-mode','createAccount',`aria-pressed="${authMode === 'signup'}"`)}</div>
        <form id="communityAuthForm">${field('accountEmail','email','email','','autocomplete="username" inputmode="email" autocapitalize="none" spellcheck="false" required maxlength="254"')}
          <div class="field"><label for="accountPassword">${esc(t('password'))}</label><div class="password-wrap"><input id="accountPassword" name="accountPassword" class="input" type="${passwordVisible ? 'text' : 'password'}" autocomplete="${authMode === 'signup' ? 'new-password' : 'current-password'}" required ${authMode === 'signup' ? 'minlength="8"' : ''} maxlength="128"><button type="button" class="password-toggle" data-community-action="toggle-password" aria-controls="accountPassword" aria-pressed="${passwordVisible}">${esc(t(passwordVisible ? 'hidePassword' : 'showPassword'))}</button></div></div>
          ${authMode === 'signup' ? `<p class="note">${esc(t('accountLinkLead'))}</p>` : ''}<button class="btn btn-primary full" type="submit">${esc(t(authMode === 'signup' ? 'createAccount' : 'signIn'))}</button></form>
        ${button('reset-password','forgotPassword')}</article>`;
      return;
    }
    const identity = `<div class="account-identity"><bdi dir="auto">${esc(user.email || '')}</bdi>${button('signout','logout')}</div>`;
    if (deletionRequest) {
      box.innerHTML = `<article class="card account-card">${identity}<span class="account-status">${esc(t('deletionRequested'))}</span><h2>${esc(t('accountPaused'))}</h2><p class="note">${esc(t('deletionActionsPaused'))}</p>${link ? button('my-stats','viewMyStats') : ''}</article>`;
      return;
    }
    if (admin) { box.innerHTML = `<article class="card account-card">${identity}<h2>${esc(t('adminWorkspace'))}</h2><p class="note">${esc(t('adminAccountLead'))}</p></article>`; return; }
    if (!user.emailVerified) {
      box.innerHTML = `<article class="card account-card">${identity}${journey()}<h2>${esc(t('verifyEmail'))}</h2><p class="note">${esc(t('verifyEmailLead'))}</p><p class="verification-tip">${esc(t('checkSpam'))}</p><div class="account-actions verification-actions">${button('refresh-account','verifiedContinue')}${button('verify-email','sendVerification')}</div></article>`;
      return;
    }
    if (accountError) { box.innerHTML = `<article class="card account-card">${identity}<h2>${esc(t('noData'))}</h2>${button('refresh-account','retryData')}</article>`; return; }
    if (deletionError) { box.innerHTML = `<article class="card account-card">${identity}<p role="alert">${esc(t('deletionLoadFailed'))}</p>${button('refresh-account','retryData')}</article>`; return; }
    if (!accountReady || !deletionReady) { box.innerHTML = `<article class="card account-card" aria-busy="true">${identity}<p>${esc(t('loadingAccount'))}</p></article>`; return; }
    if (link) {
      const profile = profiles.get(link.playerId);
      box.innerHTML = `<article class="card account-card">${identity}<span class="account-status linked">${esc(t('accountLinked'))}</span><div class="account-linked"><span class="account-shirt" aria-hidden="true">${profile?.preferredNumber ?? '—'}</span><div><div class="eyebrow">${esc(t('myProfile'))}</div><h2><bdi dir="auto">${esc(playerName(link.playerId))}</bdi></h2></div></div>
        ${button('my-stats','viewMyStats')}<form id="profileEditForm">${field('displayName','displayName','text',profile?.displayName || playerName(link.playerId),'required maxlength="40" autocomplete="nickname"')}${field('preferredNumber','preferredNumber','number',profile?.preferredNumber ?? '','min="0" max="99" step="1" inputmode="numeric"')}
        <button class="btn btn-primary full" type="submit">${esc(t('saveProfile'))}</button></form></article>`;
      return;
    }
    const pending = linkRequest?.status === 'pending';
    box.innerHTML = `<article class="card account-card">${identity}${journey()}<h2>${esc(t(pending ? 'pendingApproval' : linkRequest?.status === 'rejected' ? 'requestRejected' : 'linkPlayer'))}</h2><p class="note">${esc(t(pending ? 'pendingApprovalLead' : linkRequest?.status === 'rejected' ? 'rejectedRequestLead' : 'accountLinkLead'))}</p>
      ${pending ? `<div class="account-requested"><bdi>${esc(playerName(linkRequest.requestedPlayerId))}</bdi></div>` : ''}
      ${pending && !editingRequest ? `<div class="account-actions">${button('edit-request','updateRequest')}</div>` : `<form id="linkPlayerForm"><label class="field" for="requestedPlayer"><span>${esc(t('player'))}</span><select class="select" id="requestedPlayer" name="requestedPlayer" required>${option('',t('selectPlayer'))}${getPlayers().map(player => option(String(player.id), player.name, linkRequest?.requestedPlayerId)).join('')}</select></label><button class="btn btn-primary full" type="submit">${esc(t(pending ? 'updateRequest' : 'requestLink'))}</button>${pending ? button('cancel-request-edit','cancel') : ''}</form>`}</article>`;
  }

  function renderRequests() {
    renderDeletionRequests();
    const box = $('accountRequests');
    if (!box) return;
    box.classList.toggle('hidden', !admin);
    if (!admin) { box.replaceChildren(); return; }
    box.innerHTML = `<div class="card-heading"><h2>${esc(t('accountRequests'))}</h2><span class="status-pill">${requests.length}</span></div>${requests.length ? requests.map(request => `<div class="account-request-row"><div><strong><bdi dir="auto">${esc(playerName(request.requestedPlayerId))}</bdi></strong><small><bdi dir="auto">${esc(request.email)}</bdi></small></div><div class="account-actions">${button('approve','approve',`data-uid="${esc(request.uid)}"`)}${button('reject','reject',`data-uid="${esc(request.uid)}"`)}</div></div>`).join('') : `<p class="note">${esc(t('noAccountRequests'))}</p>`}`;
  }

  function renderAdminAccounts() {
    const box = $('adminAccounts');
    if (!box) return;
    box.classList.toggle('hidden', !admin);
    if (!admin) { box.replaceChildren(); return; }
    if (!accountsReady) { box.innerHTML = `<h2>${esc(t('registeredAccounts'))}</h2><p role="status">${esc(t('loadingAccount'))}</p>`; return; }
    const statusLabel = status => status === 'approved' ? t('accountStatusApproved')
      : status === 'rejected' ? t('accountStatusRejected') : t('accountStatusPending');
    const rows = accounts.slice().sort((a, b) => (timestampMillis(b.createdAt) || 0) - (timestampMillis(a.createdAt) || 0));
    box.innerHTML = `<h2>${esc(t('registeredAccounts'))}</h2><p class="note">${esc(t('accountsLead'))}</p>` + (rows.length ? `<div class="account-list">${rows.map(account => {
      const linkedPlayer = links.get(account.uid);
      const playerId = String(linkedPlayer?.playerId || '');
      const status = String(account.status || 'pending');
      const created = timestampMillis(account.createdAt);
      return `<div class="account-row" data-status="${esc(status)}">
        <div class="account-row-main">
          <strong><bdi dir="auto">${esc(account.email || '')}</bdi></strong>
          <small>${esc(t('linkStatus'))}: <bdi dir="auto">${playerId ? esc(playerName(playerId)) : esc(t('noLink'))}</bdi></small>
          <small>${esc(statusLabel(status))}${created ? ` · ${esc(new Intl.DateTimeFormat(document.documentElement.lang, { dateStyle: 'medium' }).format(new Date(created)))}` : ''}</small>
        </div>
        <div class="account-actions">
          ${status === 'pending' ? `${button('approve','approve',`data-uid="${esc(account.uid)}"`)}${button('reject','reject',`data-uid="${esc(account.uid)}"`)}` : ''}
          ${playerId ? `<button type="button" class="btn btn-quiet" data-community-action="unlink" data-uid="${esc(account.uid)}" data-player-id="${esc(playerId)}">${esc(t('unlinkAccount'))}</button>` : ''}
        </div>
      </div>`;
    }).join('')}</div>` : `<p class="note">${esc(t('noAccounts'))}</p>`);
  }

  function publishLink() {
    const playerId = link?.playerId || null;
    if (playerId === lastLinkPlayerId) return;
    lastLinkPlayerId = playerId;
    onLinkChanged(playerId);
  }

  function renderAdminVoting() {
    renderAdminVoteDetails();
    const box = $('adminVoting');
    if (!box) return;
    box.classList.toggle('hidden', !admin);
    if (!admin) { box.replaceChildren(); return; }
    box.innerHTML = `<h2>${esc(t('automaticVoting'))}</h2><p class="note">${esc(t('automaticVotingLead'))}</p>${sessions.filter(session => votingState(session).state === 'open').map(session => `<div class="vote-participation"><strong>${esc(sessionDate(session))}</strong><span>${esc(receiptCounts.has(session.id) ? t('confirmedVoters',{count:receiptCounts.get(session.id)}) : t('voterCountUnavailable'))}</span></div>`).join('')}<p class="note">${esc(t('receiptCountLead'))}</p>`;
  }

  // Website-only, read-only audit view. Open ballots are never queried here;
  // Firestore independently enforces the same 24-hour closing boundary.
  function canViewAdminVotes() {
    return admin && !disposed;
  }
  function closedAdminSessions() {
    return sessions.filter(session => votingState(session).state === 'closed')
      .sort((a, b) => String(b.date).localeCompare(String(a.date))
        || (timestampMillis(b.openedAt) || 0) - (timestampMillis(a.openedAt) || 0));
  }
  function clearAdminVotes() {
    adminVoteRead++;
    adminVoteSessionId = ''; adminVoteStatus = 'idle'; adminVoteBallots = [];
  }
  function renderAdminVoteDetails() {
    const box = $('adminVoteDetails');
    if (!box) return;
    const allowed = canViewAdminVotes();
    box.classList.toggle('hidden', !allowed);
    if (!allowed) { clearAdminVotes(); box.replaceChildren(); return; }
    const focusedControl = box.contains?.(document.activeElement) ? document.activeElement : null;
    const focusedSession = focusedControl?.id === 'adminVoteSession';
    const focusedRefresh = focusedControl?.dataset?.communityAction === 'refresh-admin-votes';
    const closed = closedAdminSessions();
    if (adminVoteSessionId && !closed.some(session => session.id === adminVoteSessionId)) clearAdminVotes();
    const loading = adminVoteStatus === 'loading';
    let content = `<p class="note">${esc(t('chooseClosedTraining'))}</p>`;
    if (sessionsError) content = `<p role="alert">${esc(t('adminVotesLoadFailed'))}</p>${button('retry-results','retryData')}`;
    else if (!sessionsReady || loading) content = `<p role="status">${esc(t('adminVotesLoading'))}</p>`;
    else if (!closed.length) content = `<p class="note">${esc(t('noClosedVotes'))}</p>`;
    else if (adminVoteStatus === 'error') content = `<p role="alert">${esc(t('adminVotesLoadFailed'))}</p>`;
    else if (adminVoteStatus === 'ready') {
      const rows = adminVoteBallots.slice().sort((a, b) => playerName(String(a.voterPlayerId || '')).localeCompare(playerName(String(b.voterPlayerId || '')), document.documentElement.lang)
        || a.uid.localeCompare(b.uid));
      content = rows.length ? `<p class="admin-vote-total" role="status">${esc(t('ballotCount', {count:rows.length}))}</p><div class="admin-ballot-list">${rows.map(ballot => `<article class="admin-ballot"><h3><span>${esc(t('voter'))}</span><bdi dir="auto">${esc(playerName(String(ballot.voterPlayerId || '')))}</bdi></h3><ol class="admin-ballot-choices">${ballotChoices(ballot).map((id, rank) => `<li><span class="admin-choice-label">${esc(t(['firstChoice','secondChoice','thirdChoice'][rank]))}</span><bdi dir="auto">${id ? esc(playerName(String(id))) : '—'}</bdi></li>`).join('')}</ol></article>`).join('')}</div>` : `<p class="note">${esc(t('noBallots'))}</p>`;
    }
    box.innerHTML = `<div class="card-heading"><h2 id="adminVoteDetailsTitle">${esc(t('adminVoteDetails'))}</h2><span class="admin-badge">${esc(t('adminOnly'))}</span></div>
      ${closed.length ? `<div class="admin-vote-toolbar"><label class="field grow" for="adminVoteSession"><span>${esc(t('trainingDate'))}</span><select id="adminVoteSession" class="select" aria-controls="adminVoteDetailsBody">${option('',t('chooseTraining'),adminVoteSessionId)}${closed.map(session => option(session.id,sessionDate(session),adminVoteSessionId)).join('')}</select></label><button type="button" class="btn btn-quiet" data-community-action="refresh-admin-votes" aria-controls="adminVoteDetailsBody" ${!adminVoteSessionId || loading || sessionsError ? 'disabled' : ''}>${esc(t('refreshVotes'))}</button></div>` : ''}
      <div id="adminVoteDetailsBody" aria-busy="${!sessionsReady || loading}">${content}</div>`;
    if (focusedSession) $('adminVoteSession')?.focus?.();
    else if (focusedRefresh) box.querySelector('[data-community-action="refresh-admin-votes"]')?.focus?.();
  }
  async function loadAdminVoteDetails() {
    const session = sessions.find(item => item.id === adminVoteSessionId);
    if (!canViewAdminVotes() || !session || votingState(session).state !== 'closed') {
      clearAdminVotes(); renderAdminVoteDetails(); return;
    }
    const read = ++adminVoteRead, authGeneration = generation;
    adminVoteStatus = 'loading'; adminVoteBallots = []; renderAdminVoteDetails();
    const current = () => read === adminVoteRead && authGeneration === generation && canViewAdminVotes()
      && adminVoteSessionId === session.id && votingState(session).state === 'closed';
    try {
      const snapshot = await readClosedBallots(session.id);
      if (!current()) { if (read === adminVoteRead) renderAdminVoteDetails(); return; }
      adminVoteBallots = snapshot.docs.map(ballot => ({...ballot.data(),uid:ballot.id}));
      adminVoteStatus = 'ready';
    } catch {
      if (!current()) { if (read === adminVoteRead) renderAdminVoteDetails(); return; }
      adminVoteStatus = 'error'; adminVoteBallots = [];
    }
    renderAdminVoteDetails();
  }

  function bindReceiptCounts() {
    const open = sessions.filter(session => votingState(session).state === 'open');
    const key = admin ? `${user?.uid}:${open.map(session => session.id).join('|')}` : '';
    if (key === receiptKey) return;
    receiptKey = key; receiptStops.forEach(stop => stop()); receiptStops = []; receiptCounts.clear();
    if (!admin) return;
    for (const session of open) receiptStops.push(onSnapshot(collection(db,'sessionVotes',session.id,'receipts'),snap => {
      if (receiptKey !== key) return;
      receiptCounts.set(session.id,snap.docs.length); renderAdminVoting();
    },() => { if (receiptKey === key) { receiptCounts.delete(session.id); renderAdminVoting(); } }));
  }

  function readClosedBallots(sessionId) {
    let deadline;
    const timeout = new Promise((_, reject) => {
      deadline = setTimeout(() => reject(new Error('voteReadTimedOut')), VOTE_READ_TIMEOUT_MS);
    });
    const query = collection(db, 'sessionVotes', sessionId, 'ballots');
    // An offline cache can be empty or incomplete. Only a server response
    // proves that a closed vote had no ballots.
    return Promise.race([getDocsFromServer(query), timeout]).finally(() => clearTimeout(deadline));
  }

  function publishResults() {
    if (disposed) return;
    try {
      onResultsChanged({ sessions, results: new Map(results), ready: sessionsReady,
        error: sessionsError || resultErrors.size > 0, sessionsError, resultErrors: new Set(resultErrors) });
    } catch (error) {
      console.error('Could not render voting results', error);
    }
  }

  async function loadResult(session) {
    if (votingState(session).state !== 'closed') return null;
    if (results.has(session.id)) return results.get(session.id);
    if (!resultLoads.has(session.id)) resultLoads.set(session.id, readClosedBallots(session.id).then(snap => {
      const result = tallyBallots(session, snap.docs.map(ballot => ({...ballot.data(), uid: ballot.id})));
      // A clock correction can reopen the UI while a request is in flight.
      if (!result) throw new Error('voteClosedStateChanged');
      results.set(session.id, result);
      resultErrors.delete(session.id);
      return result;
    }).catch(error => { resultErrors.add(session.id); throw error; }).finally(() => resultLoads.delete(session.id)));
    return resultLoads.get(session.id);
  }

  async function refreshArchive() {
    if (loadingArchive || disposed) return;
    loadingArchive = true;
    try {
      // All-time awards cannot use the former last-ten-session window. Only
      // closed ballots are fetched, once per page lifetime, in bounded batches.
      while (!disposed) {
        const batch = sessions.filter(session => votingState(session).state === 'closed' && !results.has(session.id) && !resultErrors.has(session.id)).slice(0,4);
        if (!batch.length) break;
        await Promise.allSettled(batch.map(loadResult));
        publishResults();
      }
    } finally { loadingArchive = false; archiveCheckedAt = Date.now(); publishResults(); }
  }

  function resume() {
    updateCountdown();
    // Long-lived native sessions must not keep deleted/corrected ballots forever.
    // Refresh only on return to the foreground, never poll in the background.
    if (!disposed && !loadingArchive && !busy && globalThis.navigator?.onLine !== false
      && Date.now() - archiveCheckedAt >= ARCHIVE_FRESHNESS_MS) {
      results.clear(); resultErrors.clear(); archiveCheckedAt = Date.now();
      publishResults();
      if (sessionsError) subscribeSessions();
      else refreshArchive();
    }
    render(); refreshHistory();
  }

  async function saveMatchEntry(entry) {
    if (!admin || !isDataReady()) throw new Error('communityDenied');
    const matchKey = String(entry.matchId || entry.date).trim();
    const sessionRef = doc(db,'sessionVotes',sessionDocumentId(matchKey));
    const entryRef = doc(collection(db,'logs'));
    // Stats and the initial server-timed vote commit together, or neither does.
    await runTransaction(db,async transaction => {
      const existing = await transaction.get(sessionRef);
      const plan = planEntryVoting(getModel(),entry,existing.exists() ? existing.data() : null);
      transaction.set(entryRef,entry);
      if (plan.type === 'create') transaction.set(sessionRef,{...plan.value,firstEntryId:entryRef.id,openedAt:serverTimestamp()});
      else if (plan.type === 'append') transaction.update(sessionRef,plan.value);
    });
  }

  function bindOwnBallot(session) {
    const key = session && user?.emailVerified && session.candidatePlayerIds.includes(link?.playerId) ? `${session.id}/${user.uid}` : '';
    if (key === ballotKey) return;
    ballotStop?.(); ballotStop = null; ballotKey = key; ownBallot = null;
    if (key && link) ballotStop = onSnapshot(doc(db,'sessionVotes',session.id,'ballots',user.uid), snap => { if (ballotKey !== key) return; ownBallot = snap.exists() ? snap.data() : null; renderVoting(); }, error => { if (ballotKey === key) notify(errorMessage(error),'error'); });
  }

  function renderVoting() {
    const box = $('dashboardVoting');
    if (!box) return;
    const session = activeSession();
    bindOwnBallot(session);
    box.classList.toggle('hidden', !session);
    if (!session) { box.replaceChildren(); return; }
    const previousChoices = [...box.querySelectorAll('[data-vote-rank]')].map(select => select.value);
    const choices = ballotDirty && box.dataset.session === session.id && previousChoices.length === 3 ? previousChoices : ballotChoices(ownBallot);
    box.dataset.session = session.id;
    const enoughCandidates = session.candidatePlayerIds.length >= 4;
    const participating = session.candidatePlayerIds.includes(link?.playerId);
    const allowed = !!(user?.emailVerified && link && participating && enoughCandidates && deletionReady && !deletionRequest && !deletionError);
    const candidates = session.candidatePlayerIds.filter(id => id !== link?.playerId);
    const openSessions = sessions.filter(item => votingState(item).state === 'open');
    box.innerHTML = `<div class="card-heading"><div><div class="eyebrow">${esc(t('trainingDate'))} · <time datetime="${esc(session.date)}">${esc(sessionDate(session))}</time></div><h2>${esc(t('sessionMvp'))}</h2></div><span class="status-pill live">${esc(t('votingOpen'))}</span></div>
      ${openSessions.length > 1 ? `<label class="field voting-session" for="votingSession"><span>${esc(t('chooseTraining'))}</span><select class="select" id="votingSession">${openSessions.map(item => option(item.id,sessionDate(item),session.id)).join('')}</select></label>` : ''}
      <div class="voting-clock"><span>${esc(t('votingEndsIn'))}</span><strong data-vote-countdown></strong></div>
      ${allowed ? `<form id="ballotForm" data-session="${esc(session.id)}"><p class="vote-guidance">${esc(t('rankThreeLead'))}</p><fieldset class="vote-ranking"><legend class="sr-only">${esc(t('rankThreeLead'))}</legend>${['firstChoice','secondChoice','thirdChoice'].map((label,index) => `<div class="vote-choice" data-rank="${index}"><span class="vote-rank" aria-hidden="true">${index+1}</span><div class="vote-choice-body"><label class="field" for="voteChoice${index}"><span>${esc(t(label))}<small>${index === 2 ? esc(t('onePoint')) : `${[5,3][index]} ${esc(t('votePoints'))}`}</small></span><select id="voteChoice${index}" class="select" data-vote-rank="${index}" required>${option('',t('selectPlayer'))}${candidates.map(id => option(id,playerName(id),choices[index])).join('')}</select></label>${index ? `<button type="button" class="vote-reorder" data-vote-up="${index}" aria-label="${esc(t('moveVoteUp',{rank:t(index === 1 ? 'firstChoice' : 'secondChoice')}))}">${esc(t('moveUp'))}</button>` : ''}</div></div>`).join('')}</fieldset>
        <p class="note">${esc(t('ballotPrivacy'))}</p><div class="vote-submit"><span class="vote-saved">${ownBallot ? esc(t('youVoted')) : ''}</span><button class="btn btn-primary" type="submit">${esc(t(ownBallot ? 'updateVote' : 'submitVote'))}</button></div></form>` : !enoughCandidates ? `<p class="note">${esc(t('votingCandidatesPending'))}</p>` : `<p class="note">${esc(t('linkedRequired'))}</p>${button('open-account',user ? 'account' : 'signIn')}`}`;
    if (deletionRequest) {
      const note = box.querySelector('.note');
      if (note) note.textContent = t('deletionActionsPaused');
    } else if (!allowed && enoughCandidates && link && !participating) {
      const note = box.querySelector('.note');
      note.textContent = t('participantRequired');
      box.querySelector('[data-community-action="open-account"]')?.remove();
    }
    updateChoiceAvailability(); updateCountdown();
  }

  function updateChoiceAvailability() {
    const selects = [...document.querySelectorAll('[data-vote-rank]')];
    const values = selects.map(select => select.value);
    selects.forEach(select => [...select.options].forEach(option => { option.disabled = !!option.value && option.value !== select.value && values.includes(option.value); }));
    document.querySelectorAll('[data-vote-up]').forEach(button => { button.disabled = busy || !values[Number(button.dataset.voteUp)]; });
  }
  function updateCountdown() {
    const session = activeSession();
    const phase = sessions.map(item => `${item.id}:${votingState(item).state}`).join('|');
    if (lastPhase && phase !== lastPhase) { lastPhase = phase; bindReceiptCounts(); renderAdminVoting(); renderVoting(); refreshHistory(); refreshArchive(); publishResults(); return; }
    lastPhase = phase;
    if (!session) return;
    const minutes = Math.ceil(votingState(session).remaining / 60000);
    const text = t('timeRemaining', { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
    document.querySelectorAll('[data-vote-countdown]').forEach(node => { node.textContent = text; });
  }

  function historyMarkup(matchKey) {
    return `<div class="session-vote-result" data-session-result="${esc(matchKey)}"></div>`;
  }
  async function refreshHistory() {
    for (const box of document.querySelectorAll('.matchCard.expanded [data-session-result]')) {
      const matchKey = box.dataset.sessionResult;
      const id = sessionDocumentId(matchKey);
      let session = sessions.find(item => item.id === id);
      if (!session) {
        if (!resultLoads.has(`session:${id}`)) resultLoads.set(`session:${id}`, getDoc(doc(db,'sessionVotes',id)).then(snap => snap.exists() ? {id,...snap.data()} : null).catch(() => { resultLoads.delete(`session:${id}`); return null; }));
        session = await resultLoads.get(`session:${id}`);
      }
      if (!box.isConnected || !session) continue;
      if (votingState(session).state !== 'closed') { box.innerHTML = `<span class="status-pill">${esc(t('votingOpen'))}</span> ${button('open-voting','viewVoting',`data-session-id="${esc(id)}"`)}`; continue; }
      box.textContent = t('loadingMvp');
      try {
        await loadResult(session);
        if (!box.isConnected) continue;
        const result = results.get(id);
        box.innerHTML = `<h3>${esc(t('finalMvp'))}</h3>${!result?.totalBallots ? `<p class="note">${esc(t('noBallots'))}</p>` : `${motmWinners(result).length > 1 ? `<p class="note">${esc(t('jointMotm'))}</p>` : ''}<ol class="mvp-podium">${awardPodium(result).map(row => `<li value="${row.rank}"><span aria-hidden="true">${['🥇','🥈','🥉'][row.rank-1]}</span><button type="button" class="inline-player-link" data-community-player="${esc(row.playerId)}"><bdi>${esc(playerName(row.playerId))}</bdi></button><strong>${row.points}<small>${esc(t('votePoints'))}</small></strong></li>`).join('')}</ol><p class="note">${esc(t('ballotCount',{count:result.totalBallots}))}</p>`}`;
      } catch { if (box.isConnected) box.innerHTML = `<p class="note">${esc(t('mvpResultsPending'))}</p>${button('retry-results','retryData')}`; }
    }
  }

  function onAuth(nextUser, isAdmin) {
    const currentGeneration = ++generation;
    clearAdminVotes();
    ownStops.forEach(stop => stop()); ownStops = []; adminStop?.(); adminStop = null;
    deletionStop?.(); deletionStop = null;
    deletionRequest = null; deletionReady = false; deletionError = false; deletionRequests = [];
    ballotStop?.(); ballotStop = null; ballotKey = ''; ownBallot = null; ballotDirty = false;
    selectedSessionId = '';
    user = nextUser; admin = isAdmin; link = null; linkRequest = null; requests = []; accountReady = false; accountError = false;
    accounts = []; links = new Map(); accountsReady = false;
    accountsStop?.(); accountsStop = null; linksStop?.(); linksStop = null;
    bindReceiptCounts();
    publishLink();
    editingRequest = false; passwordVisible = false; accountFeedback = null;
    if (user) ownStops.push(onSnapshot(doc(db,'deletionRequests',user.uid),snap => {
      if (generation !== currentGeneration) return;
      deletionRequest = snap.exists() ? snap.data() : null; deletionReady = true; deletionError = false; renderAccount(); renderVoting();
    },() => { if (generation === currentGeneration) { deletionError = true; renderAccount(); renderVoting(); } }));
    if (admin) deletionStop = onSnapshot(collection(db,'deletionRequests'),snap => {
      if (generation !== currentGeneration) return;
      deletionRequests = snap.docs.map(item => ({...item.data(),uid:item.id})); renderDeletionRequests();
    },error => { if (generation === currentGeneration) notify(errorMessage(error),'error'); });
    if (user && !admin) {
      let userReady = false, requestReady = false;
      const loaded = () => { accountReady = userReady && requestReady; render(); };
      const fail = () => { if (generation !== currentGeneration) return; accountError = true; renderAccount(); };
      ownStops.push(onSnapshot(doc(db,'users',user.uid),snap => { if (generation !== currentGeneration) return; link = snap.exists() ? snap.data() : null; userReady = true; ballotKey = ''; publishLink(); loaded(); },fail));
      ownStops.push(onSnapshot(doc(db,'accountRequests',user.uid),snap => { if (generation !== currentGeneration) return; linkRequest = snap.exists() ? snap.data() : null; requestReady = true; loaded(); },fail));
    }
    if (admin) adminStop = onSnapshot(query(collection(db,'accountRequests'),where('status','==','pending')),snap => { if (generation !== currentGeneration) return; requests = snap.docs.map(item => ({...item.data(),uid:item.id})); renderRequests(); },error => notify(errorMessage(error),'error'));
    if (admin) {
      accountsStop = onSnapshot(collection(db,'accountRequests'),snap => { if (generation !== currentGeneration) return; accounts = snap.docs.map(item => ({...item.data(),uid:item.id})); accountsReady = true; renderAdminAccounts(); },error => notify(errorMessage(error),'error'));
      linksStop = onSnapshot(collection(db,'users'),snap => { if (generation !== currentGeneration) return; links = new Map(snap.docs.map(item => [item.id,item.data()])); renderAdminAccounts(); },error => notify(errorMessage(error),'error'));
    }
    render();
  }

  async function unlinkAccount(uid, playerId) {
    if (!admin) throw new Error('communityDenied');
    if (!uid || !playerId) throw new Error('invalidCandidate');
    await runTransaction(db, async transaction => {
      transaction.delete(doc(db,'users',uid));
      transaction.delete(doc(db,'playerClaims',playerId));
      transaction.delete(doc(db,'accountRequests',uid));
    });
    notify(t('accountUnlinked'));
  }

  async function approve(uid) {
    if (!admin) throw new Error('communityDenied');
    await runTransaction(db, async transaction => {
      const requestRef = doc(db,'accountRequests',uid);
      const request = await transaction.get(requestRef);
      if (!request.exists() || request.data().status !== 'pending') throw new Error('accountAlreadyLinked');
      const pid = request.data().requestedPlayerId;
      const userRef = doc(db,'users',uid), claimRef = doc(db,'playerClaims',pid), playerRef = doc(db,'players',pid);
      const existingUser = await transaction.get(userRef), claim = await transaction.get(claimRef), player = await transaction.get(playerRef);
      if (existingUser.exists()) throw new Error('accountAlreadyLinked');
      if (claim.exists()) throw new Error('playerAlreadyLinked');
      if (!player.exists()) throw new Error('invalidCandidate');
      const profile = validateProfile({displayName: String(player.data().name || '').slice(0,40), preferredNumber:null});
      if (profile.error) throw new Error(profile.error);
      transaction.set(userRef,{playerId:pid,createdAt:serverTimestamp()});
      transaction.set(claimRef,{uid,createdAt:serverTimestamp()});
      transaction.set(doc(db,'playerProfiles',pid),{...profile.value,updatedAt:serverTimestamp()});
      transaction.update(requestRef,{status:'approved',updatedAt:serverTimestamp()});
    });
  }

  async function action(fn, success = '') {
    if (busy) return;
    busy = true;
    const accountAction = !$('screen-account')?.classList.contains('hidden');
    const actionGeneration = generation;
    if (accountAction) { accountFeedback = null; if ($('accountFeedback')) $('accountFeedback').hidden = true; }
    document.querySelectorAll('[data-community-action], #accountContent button, #ballotForm button').forEach(button => { button.disabled = true; });
    try { await fn(); if (success) notify(t(success)); }
    catch(error) { const message = errorMessage(error); notify(message,'error'); if (accountAction && actionGeneration === generation) feedback(message,'error'); }
    finally { busy = false; document.querySelectorAll('[data-community-action], #accountContent button, #ballotForm button').forEach(button => { button.disabled = false; }); updateChoiceAvailability(); }
  }

  document.addEventListener('click', event => {
    const reorder = event.target.closest('[data-vote-up]');
    if (reorder && !busy) {
      const selects = [...document.querySelectorAll('[data-vote-rank]')];
      const choices = moveVoteChoiceUp(selects.map(select => select.value),Number(reorder.dataset.voteUp));
      selects.forEach((select,index) => { select.value = choices[index]; });
      ballotDirty = true; updateChoiceAvailability(); return;
    }
    const player = event.target.closest('[data-community-player]');
    if (player) openProfile(player.dataset.communityPlayer);
    const trigger = event.target.closest('[data-community-action]');
    if (!trigger) return;
    const name = trigger.dataset.communityAction;
    if (busy) return;
    if (name === 'toggle-password') {
      passwordVisible = !passwordVisible;
      $('accountPassword').type = passwordVisible ? 'text' : 'password';
      trigger.textContent = t(passwordVisible ? 'hidePassword' : 'showPassword');
      trigger.setAttribute('aria-pressed', String(passwordVisible)); return;
    }
    if (name === 'edit-request' || name === 'cancel-request-edit') { editingRequest = name === 'edit-request'; renderAccount(); if (editingRequest) $('requestedPlayer')?.focus(); return; }
    if (name === 'signin-mode' || name === 'signup-mode') { authMode = name === 'signup-mode' ? 'signup' : 'signin'; passwordVisible = false; accountFeedback = null; renderAccount(); return; }
    if (name === 'open-account') { showAccount(); return; }
    if (name === 'open-voting') { selectedSessionId = trigger.dataset.sessionId; ballotDirty = false; location.hash = 'dashboard'; renderVoting(); $('dashboardVoting')?.scrollIntoView({block:'start'}); return; }
    if (name === 'my-stats' && link) { openProfile(link.playerId); return; }
    if (name === 'retry-results') {
      resultErrors.clear();
      if (sessionsError) subscribeSessions();
      else { publishResults(); refreshArchive(); }
      refreshHistory();
      return;
    }
    if (name === 'refresh-admin-votes') { loadAdminVoteDetails(); return; }
    action(async () => {
      if (name === 'signout') await signOut(auth);
      else if (name === 'verify-email' && user) { await sendEmailVerification(user); notify(t('verificationSent')); feedback(t('verificationSent')); }
      else if (name === 'refresh-account' && user) { await reload(user); await user.getIdToken(true); onAuth(auth.currentUser,admin); if (!auth.currentUser?.emailVerified) feedback(t('verificationNotYet'),'warning'); }
      else if (name === 'reset-password') {
        const email = $('accountEmail'); if (!email?.checkValidity()) { email?.reportValidity(); return; }
        try { await sendPasswordResetEmail(auth,email.value.trim()); } catch(error) { if (error.code !== 'auth/user-not-found') throw error; }
        notify(t('resetEmailSent')); feedback(t('resetEmailSent'));
      }
      else if (name === 'approve') await approve(trigger.dataset.uid);
      else if (name === 'reject' && admin) await updateDoc(doc(db,'accountRequests',trigger.dataset.uid),{status:'rejected',updatedAt:serverTimestamp()});
      else if (name === 'unlink' && admin) await unlinkAccount(trigger.dataset.uid, trigger.dataset.playerId);
    });
  });
  const markAccountDraft = event => {
    const form = event.target.closest('#communityAuthForm, #profileEditForm, #linkPlayerForm');
    if (form) form.dataset.dirty = 'true';
  };
  document.addEventListener('input', markAccountDraft);
  document.addEventListener('change',event => {
    markAccountDraft(event);
    if (event.target.id === 'adminVoteSession') { adminVoteSessionId = event.target.value; loadAdminVoteDetails(); return; }
    if (event.target.id === 'votingSession') { selectedSessionId = event.target.value; ballotDirty = false; renderVoting(); }
    if (event.target.matches('[data-vote-rank]')) { ballotDirty = true; updateChoiceAvailability(); }
  });
  document.addEventListener('submit',event => {
    if (!['communityAuthForm','profileEditForm','linkPlayerForm','ballotForm','accountDeletionForm'].includes(event.target.id)) return;
    event.preventDefault();
    const form = event.target;
    if (!form.reportValidity()) return;
    action(async () => {
      if (form.id === 'accountDeletionForm') {
        if (!user || !deletionReady || deletionError || !form.elements.confirmDeletion.checked) return;
        const ref = doc(db,'deletionRequests',user.uid);
        await runTransaction(db,async transaction => {
          const existing = await transaction.get(ref);
          if (!existing.exists()) transaction.set(ref,{email:user.email || '',status:'pending',createdAt:serverTimestamp()});
        });
        notify(t('deletionPending'));
      } else if (form.id === 'communityAuthForm') {
        const email = $('accountEmail').value.trim(), password = $('accountPassword').value;
        const credential = authMode === 'signup' ? await createUserWithEmailAndPassword(auth,email,password) : await signInWithEmailAndPassword(auth,email,password);
        if (authMode === 'signup') { try { await sendEmailVerification(credential.user); notify(t('verificationSent')); } catch { notify(t('verificationRetry'),'warning'); } }
        if ($('accountPassword')) $('accountPassword').value = '';
      } else if (form.id === 'profileEditForm') {
        if (!link || !user?.emailVerified) throw new Error('linkedRequired');
        if (!deletionReady || deletionRequest || deletionError) throw new Error('deletionActionsPaused');
        const rawNumber = $('preferredNumber').value;
        const profile = validateProfile({displayName:$('displayName').value,preferredNumber:rawNumber === '' ? null : Number(rawNumber)});
        if (profile.error) throw new Error(profile.error);
        await updateDoc(doc(db,'playerProfiles',link.playerId),{...profile.value,updatedAt:serverTimestamp()}); notify(t('profileSaved'));
      } else if (form.id === 'linkPlayerForm') {
        if (!user?.emailVerified || link) throw new Error('linkedRequired');
        if (!deletionReady || deletionRequest || deletionError) throw new Error('deletionActionsPaused');
        await setDoc(doc(db,'accountRequests',user.uid),{requestedPlayerId:$('requestedPlayer').value,email:user.email,status:'pending',createdAt:linkRequest?.createdAt || serverTimestamp(),updatedAt:serverTimestamp()}); editingRequest = false; renderAccount(); notify(t('requestSent'));
      } else if (form.id === 'ballotForm') {
        if (!deletionReady || deletionRequest || deletionError) throw new Error('deletionActionsPaused');
        const session = sessions.find(item => item.id === form.dataset.session), choices = [...form.querySelectorAll('[data-vote-rank]')].map(select => select.value);
        const invalid = validateBallot({session,user:link,choices}); if (invalid) throw new Error(invalid);
        const uid = user.uid, pid = link.playerId;
        const ref = doc(db,'sessionVotes',session.id,'ballots',uid);
        await runTransaction(db,async transaction => { const old = await transaction.get(ref); transaction.set(ref,{voterPlayerId:pid,firstPlayerId:choices[0],secondPlayerId:choices[1],thirdPlayerId:choices[2],submittedAt:old.exists() ? old.data().submittedAt : serverTimestamp(),updatedAt:serverTimestamp()});
          // Choice-free receipt: admins can count acknowledgements without
          // gaining access to private ballots. Existing ballots stay unchanged.
          transaction.set(doc(db,'sessionVotes',session.id,'receipts',uid),{updatedAt:serverTimestamp()});
        }); ballotDirty = false; notify(t('voteSaved'));
      }
    });
  });

  publicStops.push(onSnapshot(collection(db,'playerProfiles'),snap => { profiles = new Map(snap.docs.map(item => [item.id,item.data()])); onProfilesChanged(profiles); if (!$('accountContent')?.contains(document.activeElement)) renderAccount(); },error => notify(errorMessage(error),'error')));
  function subscribeSessions() {
    stopSessions?.();
    clearTimeout(sessionsDeadline);
    sessionsError = false;
    sessionsDeadline = setTimeout(() => {
      sessionsError = true;
      publishResults();
      renderAdminVoting();
    }, VOTE_READ_TIMEOUT_MS);
    stopSessions = onSnapshot(query(collection(db,'sessionVotes'),orderBy('openedAt','desc')),
      { includeMetadataChanges: true }, snap => {
        if (snap.metadata?.fromCache) return;
        clearTimeout(sessionsDeadline);
        sessions = snap.docs.map(item => ({...item.data(), id: item.id}));
        sessionsReady = true;
        sessionsError = false;
        clearTimeout(expiryTimer);
        const active = activeSession();
        if (active) expiryTimer = setTimeout(() => {
          updateCountdown(); renderVoting(); refreshHistory(); refreshArchive();
        }, Math.min(2147483647, votingState(active).remaining + 50));
        publishResults();
        refreshArchive();
        bindReceiptCounts();
        renderVoting();
        renderAdminVoting();
        refreshHistory();
      }, error => {
        clearTimeout(sessionsDeadline);
        sessionsError = true;
        publishResults();
        renderAdminVoting();
        notify(errorMessage(error),'error');
      });
  }
  subscribeSessions();
  timer = setInterval(updateCountdown,15000);
  const onVisibility = () => { if (!document.hidden) resume(); };
  document.addEventListener('visibilitychange',onVisibility);
  return { onAuth, render, resume, saveMatchEntry, historyMarkup, refreshHistory, getProfile: id => profiles.get(String(id)), dispose() { disposed = true; clearAdminVotes(); renderAdminVoteDetails(); document.removeEventListener?.('visibilitychange',onVisibility); stopSessions?.(); publicStops.forEach(stop => stop()); ownStops.forEach(stop => stop()); receiptStops.forEach(stop => stop()); adminStop?.(); accountsStop?.(); linksStop?.(); deletionStop?.(); ballotStop?.(); clearInterval(timer); clearTimeout(expiryTimer); clearTimeout(sessionsDeadline); } };
}
