(() => {
  "use strict";

  const SESSIONS_KEY = "northpole_party_sessions_v1";
  const PREFS_KEY = "northpole_ui_prefs_v1";
  const PROFILE_KEY = "northpole_user_profile_v1";
  const PENDING_PARTY_CODE_KEY = "northpole_pending_party_code_v1";
  const POLL_INTERVAL_MS = 8000;

  const state = {
    supabase: null,
    configured: false,
    soundOn: true,
    userProfile: null, // { username, email, pin }
    activeSession: null, // { partyCode, participantToken, hostToken, isHost, name, partyName }
    partyData: null, // response from get_party_state
    matchRevealed: false,
    pollTimer: null,
    orbit: null,
  };

  const els = {
    configWarning: document.getElementById("config-warning"),
    loginView: document.getElementById("login-view"),
    landingView: document.getElementById("landing-view"),
    partyView: document.getElementById("party-view"),

    loginError: document.getElementById("login-error"),
    googleSignInBtn: document.getElementById("google-signin-btn"),
    signedInName: document.getElementById("signed-in-name"),
    logoutBtn: document.getElementById("logout-btn"),

    soundToggle: document.getElementById("sound-toggle"),
    soundLabel: document.getElementById("sound-label"),

    joinForm: document.getElementById("join-form"),
    joinCode: document.getElementById("join-code"),
    joinName: document.getElementById("join-name"),
    joinLegacyPin: document.getElementById("join-legacy-pin"),
    joinHint: document.getElementById("join-hint"),
    joinError: document.getElementById("join-error"),
    joinSubmitBtn: document.getElementById("join-submit-btn"),

    createForm: document.getElementById("create-form"),
    createPartyName: document.getElementById("create-party-name"),
    createBudget: document.getElementById("create-budget"),
    createMaxMembers: document.getElementById("create-max-members"),
    createDateNote: document.getElementById("create-date-note"),
    createHostHint: document.getElementById("create-host-hint"),
    createError: document.getElementById("create-error"),
    createSubmitBtn: document.getElementById("create-submit-btn"),

    recentPartiesPanel: document.getElementById("recent-parties-panel"),
    recentPartiesList: document.getElementById("recent-parties-list"),

    partyStatusBadge: document.getElementById("party-status-badge"),
    partyBudgetBadge: document.getElementById("party-budget-badge"),
    partyTitle: document.getElementById("party-title"),
    partyMeta: document.getElementById("party-meta"),
    refreshPartyBtn: document.getElementById("refresh-party-btn"),
    leaveViewBtn: document.getElementById("leave-view-btn"),

    partyCodeDisplay: document.getElementById("party-code-display"),
    copyCodeBtn: document.getElementById("copy-code-btn"),
    copyInviteLinkBtn: document.getElementById("copy-invite-link-btn"),

    hostControlsBar: document.getElementById("host-controls-bar"),
    hostStatusHint: document.getElementById("host-status-hint"),
    startPartyBtn: document.getElementById("start-party-btn"),
    deletePartyBtn: document.getElementById("delete-party-btn"),
    assignmentReview: document.getElementById("assignment-review"),
    assignmentReviewList: document.getElementById("assignment-review-list"),
    publishAssignmentsBtn: document.getElementById("publish-assignments-btn"),
    assignmentPendingNote: document.getElementById("assignment-pending-note"),

    matchSection: document.getElementById("match-section"),
    matchLocked: document.getElementById("match-locked"),
    matchRevealed: document.getElementById("match-revealed"),
    unwrapMatchBtn: document.getElementById("unwrap-match-btn"),
    hideMatchBtn: document.getElementById("hide-match-btn"),
    matchRecipientName: document.getElementById("match-recipient-name"),
    matchRecipientHint: document.getElementById("match-recipient-hint"),
    matchBudgetReminder: document.getElementById("match-budget-reminder"),

    myHintForm: document.getElementById("my-hint-form"),
    myHintInput: document.getElementById("my-hint-input"),
    saveHintBtn: document.getElementById("save-hint-btn"),

    rosterCount: document.getElementById("roster-count"),
    rosterSubtext: document.getElementById("roster-subtext"),
    orbitRoster: document.getElementById("orbit-roster"),

    toast: document.getElementById("toast"),
  };

  /* ---------- Audio Chimes (Web Audio API) ---------- */
  let audioCtx = null;
  function playFestiveChime(notes = [523.25, 659.25, 783.99, 1046.5]) {
    if (!state.soundOn) return;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;

    try {
      if (!audioCtx) audioCtx = new AudioContextClass();
      if (audioCtx.state === "suspended") audioCtx.resume();

      const now = audioCtx.currentTime;
      notes.forEach((freq, idx) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(freq, now + idx * 0.075);

        gain.gain.setValueAtTime(0.0001, now + idx * 0.075);
        gain.gain.exponentialRampToValueAtTime(0.11, now + idx * 0.075 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.075 + 0.55);

        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now + idx * 0.075);
        osc.stop(now + idx * 0.075 + 0.6);
      });
    } catch {
      // Ignore autoplay blocks
    }
  }

  function burstConfetti() {
    // Visual celebration handled by Heatwave clickWave & chimes
  }

  /* ---------- Local Storage Helpers ---------- */
  function loadPrefs() {
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        if (p.snowMode) state.snowMode = p.snowMode;
        if (typeof p.soundOn === "boolean") state.soundOn = p.soundOn;
      }
    } catch {
      // Ignore
    }
  }

  function savePrefs() {
    try {
      localStorage.setItem(
        PREFS_KEY,
        JSON.stringify({ snowMode: state.snowMode, soundOn: state.soundOn })
      );
    } catch {
      // Ignore
    }
  }

  function getSavedSessions() {
    try {
      const raw = localStorage.getItem(SESSIONS_KEY);
      const list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  function saveSession(session) {
    const list = getSavedSessions().filter((s) => s.partyCode !== session.partyCode);
    list.unshift(session);
    try {
      localStorage.setItem(SESSIONS_KEY, JSON.stringify(list.slice(0, 12)));
    } catch {
      // Ignore
    }
  }

  function removeSession(partyCode) {
    const list = getSavedSessions().filter((s) => s.partyCode !== partyCode);
    try {
      localStorage.setItem(SESSIONS_KEY, JSON.stringify(list));
    } catch {
      // Ignore
    }
  }

  /* ---------- UI Helpers ---------- */
  let toastTimer = null;
  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.hidden = true;
    }, 2600);
  }

  function setError(el, msg) {
    if (!msg) {
      el.hidden = true;
      el.textContent = "";
    } else {
      el.hidden = false;
      el.textContent = msg;
    }
  }

  function updateHeaderControls() {
    els.soundLabel.textContent = state.soundOn ? "Chimes: On" : "Chimes: Muted";
  }

  async function copyText(text, toastMsg) {
    let copied = false;
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        copied = true;
      } catch {
        copied = false;
      }
    }
    if (!copied) {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        copied = document.execCommand("copy");
      } catch {
        copied = false;
      }
      ta.remove();
    }
    if (copied) {
      showToast(toastMsg);
    } else {
      window.prompt("Copy this:", text);
    }
  }

  /* ---------- Supabase Initialization ---------- */
  function initSupabase() {
    const cfg = window.SECRET_SANTA_CONFIG || {};
    const url = (cfg.SUPABASE_URL || "").trim();
    const key = (cfg.SUPABASE_ANON_KEY || "").trim();

    if (!url || !key || !window.supabase) {
      state.configured = false;
      els.configWarning.hidden = false;
      return;
    }

    state.supabase = window.supabase.createClient(url, key, {
      auth: { flowType: "pkce", detectSessionInUrl: true },
    });
    state.configured = true;
    els.configWarning.hidden = true;
  }

  function requireConfigured(errorEl) {
    if (!state.configured) {
      setError(
        errorEl,
        "Supabase is not configured yet. Add your SUPABASE_URL and SUPABASE_ANON_KEY to config.js."
      );
      return false;
    }
    return true;
  }

  function loadUserProfile() {
    try {
      const raw = localStorage.getItem(PROFILE_KEY);
      if (!raw) return null;
      const p = JSON.parse(raw);
      if (p && typeof p.username === "string" && typeof p.pin === "string") {
        return p;
      }
    } catch {
      // Ignore
    }
    return null;
  }

  function saveUserProfile(profile) {
    state.userProfile = profile;
    try {
      if (profile) {
        localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
      } else {
        localStorage.removeItem(PROFILE_KEY);
      }
    } catch {
      // Ignore
    }
  }

  /* ---------- Views & Rendering ---------- */
  function showLoginView() {
    stopPolling();
    state.activeSession = null;
    state.partyData = null;
    state.partySig = "";
    state.matchRevealed = false;
    if (state.orbit) state.orbit.pause();
    els.loginView.hidden = false;
    els.landingView.hidden = true;
    els.partyView.hidden = true;
  }

  function showLandingView() {
    if (!state.userProfile) {
      showLoginView();
      return;
    }
    stopPolling();
    state.activeSession = null;
    state.partyData = null;
    state.partySig = "";
    state.matchRevealed = false;
    if (state.orbit) state.orbit.pause();
    els.signedInName.textContent = state.userProfile.username;
    els.loginView.hidden = true;
    els.landingView.hidden = false;
    els.partyView.hidden = true;
    renderRecentParties();
  }

  function showPartyView() {
    els.loginView.hidden = true;
    els.landingView.hidden = true;
    els.partyView.hidden = false;
    if (state.orbit) {
      state.orbit.resume();
      requestAnimationFrame(() => state.orbit.measure());
    }
    startPolling();
  }

  function renderRecentParties() {
    const sessions = getSavedSessions();
    if (sessions.length === 0) {
      els.recentPartiesPanel.hidden = true;
      els.recentPartiesList.innerHTML = "";
      return;
    }

    els.recentPartiesPanel.hidden = false;
    els.recentPartiesList.innerHTML = "";

    sessions.forEach((s) => {
      const card = document.createElement("div");
      card.className = "recent-party-card";

      const meta = document.createElement("div");
      meta.className = "recent-party-meta";

      const title = document.createElement("strong");
      title.textContent = s.partyName || `Party ${s.partyCode}`;

      const sub = document.createElement("span");
      sub.textContent = `${s.partyCode} • ${s.name}${s.isHost ? " (Host)" : ""}`;

      meta.append(title, sub);

      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "secondary-btn";
      openBtn.textContent = "Open";
      openBtn.addEventListener("click", () => {
        openSession(s);
      });

      card.append(meta, openBtn);
      els.recentPartiesList.appendChild(card);
    });
  }

  function renderPartyData() {
    const data = state.partyData;
    if (!data) return;

    const { party, me, members, my_assignment: myAssignment } = data;
    const isStarted = party.status === "started";
    const isReview = party.status === "review";

    els.partyTitle.textContent = party.name;
    els.partyCodeDisplay.textContent = party.code;
    els.partyBudgetBadge.textContent = `Budget: ${party.budget}`;

    if (isStarted) {
      els.partyStatusBadge.textContent = "Locked & Drawn";
      els.partyStatusBadge.className = "badge badge-gold";
    } else if (isReview) {
      els.partyStatusBadge.textContent = "Finalizing Draw";
      els.partyStatusBadge.className = "badge badge-gold";
    } else {
      els.partyStatusBadge.textContent = "Lobby Open";
      els.partyStatusBadge.className = "badge";
    }

    const metaParts = [`Signed in as ${me.name}`];
    if (party.date_note) metaParts.push(party.date_note);
    els.partyMeta.textContent = metaParts.join("  •  ");

    // Host controls
    if (me.is_host && state.activeSession?.hostToken) {
      els.hostControlsBar.hidden = false;
      if (isStarted || isReview) {
        els.startPartyBtn.hidden = true;
        els.hostStatusHint.textContent = isStarted
          ? "Assignments are published. Everyone can unwrap their own match below."
          : "Participants are locked in. Matches will appear when the draw is finalized.";
      } else {
        els.startPartyBtn.hidden = false;
        els.startPartyBtn.disabled = members.length < 3;
        els.hostStatusHint.textContent =
          members.length < 3
            ? `Waiting for at least 3 members (${members.length} / ${party.max_members} joined).`
            : `${members.length} / ${party.max_members} members joined. Ready to lock in and draw!`;
      }
    } else {
      els.hostControlsBar.hidden = true;
    }

    els.assignmentReview.hidden = !data.can_review_assignments;
    els.assignmentPendingNote.hidden = !isReview || Boolean(data.can_review_assignments);
    if (data.can_review_assignments) {
      els.assignmentReviewList.innerHTML = "";
      const assignments = data.review_assignments || [];
      assignments.forEach((assignment) => {
        const row = document.createElement("label");
        row.className = "assignment-review-row";
        const giver = document.createElement("strong");
        giver.textContent = assignment.giver_name;
        const arrow = document.createElement("span");
        arrow.textContent = "gives to";
        const select = document.createElement("select");
        select.dataset.giverId = assignment.giver_id;
        select.dataset.lastValid = assignment.recipient_id;
        select.setAttribute("aria-label", `Recipient for ${assignment.giver_name}`);
        members.forEach((member) => {
          const option = document.createElement("option");
          option.value = member.id;
          option.textContent = member.name;
          option.selected = member.id === assignment.recipient_id;
          option.disabled = member.id === assignment.giver_id;
          select.appendChild(option);
        });
        row.append(giver, arrow, select);
        els.assignmentReviewList.appendChild(row);
      });
      const selects = [...els.assignmentReviewList.querySelectorAll("select[data-giver-id]")];
      const refreshRecipientOptions = () => selects.forEach((select) => {
        [...select.options].forEach((option) => {
          option.disabled = option.value === select.dataset.giverId || selects.some(
            (other) => other !== select && other.value === option.value
          );
        });
      });
      selects.forEach((select) => select.addEventListener("change", () => {
        if (selects.some((other) => other !== select && other.value === select.value)) {
          select.value = select.dataset.lastValid;
          showToast("Each member needs a different recipient.");
        } else {
          select.dataset.lastValid = select.value;
        }
        refreshRecipientOptions();
      }));
      refreshRecipientOptions();
    }

    // Match section
    if (isStarted && myAssignment) {
      els.matchSection.hidden = false;
      els.matchRecipientName.textContent = myAssignment.recipient_name;

      if (myAssignment.recipient_hint && myAssignment.recipient_hint.trim()) {
        els.matchRecipientHint.hidden = false;
        els.matchRecipientHint.textContent = `Wish / Hint: "${myAssignment.recipient_hint.trim()}"`;
      } else {
        els.matchRecipientHint.hidden = true;
      }

      const reminderParts = [`Budget: ${party.budget}`];
      if (party.date_note) reminderParts.push(party.date_note);
      els.matchBudgetReminder.textContent = reminderParts.join("  •  ");

      els.matchLocked.hidden = state.matchRevealed;
      els.matchRevealed.hidden = !state.matchRevealed;
    } else {
      els.matchSection.hidden = true;
    }

    // My hint input (don't clobber if user is actively typing)
    if (document.activeElement !== els.myHintInput) {
      els.myHintInput.value = me.hint || "";
    }

    // Orbit Members Carousel
    els.rosterCount.textContent = `${members.length} / ${party.max_members}`;
    els.rosterSubtext.textContent = isReview
      ? "Participants are locked in. Matches will appear here when the draw is finalized."
      : isStarted
      ? "Participants are locked in. Drag or click any member card to inspect."
      : `Share code ${party.code} with friends (${party.max_members - members.length} spots left).`;

    if (!state.orbit && window.SecretSantaEffects?.OrbitMembers) {
      state.orbit = new window.SecretSantaEffects.OrbitMembers(els.orbitRoster, {
        radiusX: 340,
        radiusY: 80,
        rotation: -8,
        duration: 30,
        itemSize: 90,
        depth: 0.6,
        showPath: true,
        hoverScale: 1.08,
        hoverSpeed: 0.3,
        draggable: true,
        clickToFront: true,
      });
    }

    if (state.orbit) {
      state.orbit.setCenterContent(party.name, `${members.length} / ${party.max_members} joined`);
      state.orbit.setMembers(members, me.id);
    }
  }

  /* ---------- Supabase Actions ---------- */
  async function fetchPartyState(silent = false) {
    if (!state.activeSession || !state.configured) return;

    const { data, error } = await state.supabase.rpc("get_party_state", {
      p_code: state.activeSession.partyCode,
      p_participant_token: state.activeSession.participantToken,
    });

    if (error) {
      if (!silent) showToast(error.message || "Could not load party.");
      if (
        error.message &&
        (error.message.includes("not found") || error.message.includes("Session expired"))
      ) {
        removeSession(state.activeSession.partyCode);
        showLandingView();
      }
      return;
    }

    const prevStatus = state.partyData?.party?.status;
    const nextSig = JSON.stringify(data);
    if (nextSig === state.partySig) return;
    state.partySig = nextSig;
    state.partyData = data;

    if (data?.party?.name && state.activeSession && state.activeSession.partyName !== data.party.name) {
      state.activeSession.partyName = data.party.name;
      saveSession(state.activeSession);
    }

    renderPartyData();

    if (prevStatus && prevStatus !== "started" && data?.party?.status === "started") {
      playFestiveChime([587.33, 739.99, 880, 1174.66]);
      burstConfetti();
      showToast("Matches are ready! Unwrap your Secret Santa match!");
    }
  }

  async function openSession(session) {
    state.activeSession = session;
    state.matchRevealed = false;
    showPartyView();
    await fetchPartyState(false);
  }

  function startPolling() {
    stopPolling();
    state.pollTimer = setInterval(() => {
      fetchPartyState(true);
    }, POLL_INTERVAL_MS);
  }

  function stopPolling() {
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
  }

  function profileFromGoogleUser(user) {
    const metadata = user.user_metadata || {};
    return {
      username: (metadata.full_name || metadata.name || user.email?.split("@")[0] || "Guest").slice(0, 40),
      email: user.email || "",
      pin: "",
    };
  }

  async function handleGoogleSignIn() {
    setError(els.loginError, "");
    if (!requireConfigured(els.loginError)) return;
    els.googleSignInBtn.disabled = true;
    try {
      const inviteCode = (new URLSearchParams(window.location.search).get("code") || "").trim().toUpperCase();
      if (/^[A-Z0-9]{6}$/.test(inviteCode)) {
        localStorage.setItem(PENDING_PARTY_CODE_KEY, inviteCode);
      }
      const { error } = await state.supabase.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: `${window.location.origin}${window.location.pathname}` },
      });
      if (error) setError(els.loginError, error.message);
    } finally {
      els.googleSignInBtn.disabled = false;
    }
  }

  async function handleJoinSubmit(e) {
    e.preventDefault();
    setError(els.joinError, "");
    if (!requireConfigured(els.joinError)) return;
    if (!state.userProfile) return showLoginView();

    const code = els.joinCode.value.trim().toUpperCase();
    const name = els.joinName.value.trim();
    const pin = els.joinLegacyPin.value.trim();
    const hint = els.joinHint.value.trim();

    if (!code) return setError(els.joinError, "Please enter the party code.");
    if (!name) return setError(els.joinError, "Please enter the name you use in this party.");
    if (pin && !/^\d{4}$/.test(pin)) return setError(els.joinError, "The old party PIN must be 4 digits.");

    els.joinSubmitBtn.disabled = true;
    try {
      const { data, error } = await state.supabase.rpc("join_or_rejoin_party", {
        p_code: code,
        p_name: name,
        p_pin: pin,
        p_hint: hint,
      });

      if (error) {
        setError(els.joinError, error.message);
        return;
      }

      const session = {
        partyCode: data.party_code,
        participantId: data.participant_id,
        participantToken: data.participant_token,
        hostToken: data.host_token || null,
        isHost: Boolean(data.is_host),
        name,
        partyName: "",
      };
      saveSession(session);
      await openSession(session);
      playFestiveChime([523.25, 659.25]);
    } finally {
      els.joinSubmitBtn.disabled = false;
    }
  }

  async function handleCreateSubmit(e) {
    e.preventDefault();
    setError(els.createError, "");
    if (!requireConfigured(els.createError)) return;
    if (!state.userProfile) return showLoginView();

    const hostName = state.userProfile.username;
    const hostPin = "";
    const partyName = els.createPartyName.value.trim();
    const budget = els.createBudget.value.trim();
    const maxMembers = parseInt(els.createMaxMembers.value, 10);
    const dateNote = els.createDateNote.value.trim();
    const hostHint = els.createHostHint.value.trim();

    if (!partyName) return setError(els.createError, "Please enter a party name.");
    if (!budget) return setError(els.createError, "Please enter a gift budget.");
    if (Number.isNaN(maxMembers) || maxMembers < 3 || maxMembers > 30) {
      return setError(els.createError, "Number of members must be between 3 and 30.");
    }

    els.createSubmitBtn.disabled = true;
    try {
      const { data, error } = await state.supabase.rpc("create_party", {
        p_name: partyName,
        p_budget: budget,
        p_date_note: dateNote,
        p_max_members: maxMembers,
        p_host_name: hostName,
        p_host_pin: hostPin,
        p_host_hint: hostHint,
      });

      if (error) {
        setError(els.createError, error.message);
        return;
      }

      const session = {
        partyCode: data.party_code,
        participantId: data.participant_id,
        participantToken: data.participant_token,
        hostToken: data.host_token,
        isHost: true,
        name: hostName,
        partyName,
      };
      saveSession(session);
      await openSession(session);
      playFestiveChime([523.25, 659.25, 783.99]);
      showToast(`Party created! Share code ${data.party_code} with your friends.`);
    } finally {
      els.createSubmitBtn.disabled = false;
    }
  }

  async function handleSaveHint(e) {
    e.preventDefault();
    if (!state.activeSession || !state.configured) return;

    els.saveHintBtn.disabled = true;
    try {
      const { error } = await state.supabase.rpc("update_my_hint", {
        p_code: state.activeSession.partyCode,
        p_participant_token: state.activeSession.participantToken,
        p_hint: els.myHintInput.value.trim(),
      });
      if (error) {
        showToast(error.message);
        return;
      }
      showToast("Gift hint saved!");
      await fetchPartyState(true);
    } finally {
      els.saveHintBtn.disabled = false;
    }
  }

  async function handleStartParty() {
    if (!state.activeSession?.hostToken || !state.partyData) return;

    const count = state.partyData.members.length;
    const max = state.partyData.party.max_members;
    const needsPrivateReview = state.userProfile?.email?.toLowerCase() === "sugesharshan2020@gmail.com";
    const drawDescription = needsPrivateReview
      ? "create a private random draw for your review"
      : "draw random matches and publish them for everyone";
    const confirmMsg =
      count < max
        ? `Only ${count} of ${max} friends have joined so far. Lock in these ${count} participants, then ${drawDescription}?`
        : `Lock in all ${count} participants, then ${drawDescription}?`;

    if (!window.confirm(confirmMsg)) return;

    els.startPartyBtn.disabled = true;
    try {
      const { error } = await state.supabase.rpc("start_party", {
        p_code: state.activeSession.partyCode,
        p_host_token: state.activeSession.hostToken,
      });
      if (error) {
        showToast(error.message);
        return;
      }
      await fetchPartyState(false);
      playFestiveChime([587.33, 739.99, 880, 1174.66]);
      burstConfetti();
      showToast(state.partyData?.party?.status === "review"
        ? "Random draw is ready for your private review."
        : "Random matches published! Everyone can now view their own match.");
    } finally {
      els.startPartyBtn.disabled = false;
    }
  }

  async function handlePublishAssignments() {
    if (!state.activeSession || !state.partyData?.can_review_assignments) return;
    const assignments = [...els.assignmentReviewList.querySelectorAll("select[data-giver-id]")].map((select) => ({
      giver_id: select.dataset.giverId,
      recipient_id: select.value,
    }));
    if (!window.confirm("Are these assignments okay? Approve and publish each member’s match now?")) return;

    els.publishAssignmentsBtn.disabled = true;
    try {
      const { error } = await state.supabase.rpc("review_party_assignments", {
        p_code: state.activeSession.partyCode,
        p_assignments: assignments,
        p_approve: true,
      });
      if (error) {
        showToast(error.message);
        return;
      }
      await fetchPartyState(false);
      playFestiveChime([587.33, 739.99, 880, 1174.66]);
      burstConfetti();
      showToast("Matches published! Everyone can now view their own match.");
    } finally {
      els.publishAssignmentsBtn.disabled = false;
    }
  }

  async function handleDeleteParty() {
    if (!state.activeSession?.hostToken) return;
    const code = state.activeSession.partyCode;
    if (!window.confirm(`Permanently delete party ${code} for everyone? This cannot be undone.`)) {
      return;
    }

    els.deletePartyBtn.disabled = true;
    try {
      const { error } = await state.supabase.rpc("delete_party", {
        p_code: code,
        p_host_token: state.activeSession.hostToken,
      });
      if (error) {
        showToast(error.message);
        return;
      }
      removeSession(code);
      showLandingView();
      showToast(`Party ${code} deleted.`);
    } finally {
      els.deletePartyBtn.disabled = false;
    }
  }

  /* ---------- Event Binding ---------- */
  function bindEvents() {
    els.googleSignInBtn.addEventListener("click", handleGoogleSignIn);
    els.logoutBtn.addEventListener("click", async () => {
      if (state.configured) await state.supabase.auth.signOut();
      saveUserProfile(null);
      showLoginView();
    });
    els.joinForm.addEventListener("submit", handleJoinSubmit);
    els.createForm.addEventListener("submit", handleCreateSubmit);
    els.myHintForm.addEventListener("submit", handleSaveHint);

    els.refreshPartyBtn.addEventListener("click", () => fetchPartyState(false));
    els.leaveViewBtn.addEventListener("click", showLandingView);

    els.copyCodeBtn.addEventListener("click", () => {
      if (!state.activeSession) return;
      copyText(state.activeSession.partyCode, `Party code ${state.activeSession.partyCode} copied!`);
    });

    els.copyInviteLinkBtn.addEventListener("click", () => {
      if (!state.activeSession) return;
      const url = `${window.location.origin}${window.location.pathname}?code=${state.activeSession.partyCode}`;
      copyText(
        `Join our Secret Santa party! 🎅\nOpen: ${url}\nParty Code: ${state.activeSession.partyCode}`,
        "Invite link & code copied!"
      );
    });

    els.startPartyBtn.addEventListener("click", handleStartParty);
    els.publishAssignmentsBtn.addEventListener("click", handlePublishAssignments);
    els.deletePartyBtn.addEventListener("click", handleDeleteParty);

    els.unwrapMatchBtn.addEventListener("click", () => {
      state.matchRevealed = true;
      els.matchLocked.hidden = true;
      els.matchRevealed.hidden = false;
      playFestiveChime();
      burstConfetti();
    });

    els.hideMatchBtn.addEventListener("click", () => {
      state.matchRevealed = false;
      els.matchRevealed.hidden = true;
      els.matchLocked.hidden = false;
    });

    els.soundToggle.addEventListener("click", () => {
      state.soundOn = !state.soundOn;
      updateHeaderControls();
      savePrefs();
      if (state.soundOn) playFestiveChime([659.25, 783.99]);
    });
  }

  /* ---------- Init ---------- */
  async function init() {
    loadPrefs();
    updateHeaderControls();
    initSupabase();
    bindEvents();

    if (window.SecretSantaEffects) {
      const hwCanvas = document.getElementById("heatwave-canvas");
      if (hwCanvas) {
        window.SecretSantaEffects.initHeatwave(hwCanvas, {
          colors: ["#4a3a9c", "#8eb2ea", "#6e8c3c", "#d6f2ef", "#f2d48c"],
          speed: 1,
          heat: 1,
          fill: 0.3,
          haze: 0.18,
          grain: 0.1,
          mouseInteraction: true,
          mouseStrength: 0.7,
          clickWave: true,
          intro: true,
        });
      }

      const chCanvas = document.getElementById("crosshair-canvas");
      if (chCanvas) {
        window.SecretSantaEffects.initSnowTrail(chCanvas);
      }
    }

    if (state.configured) {
      const { data, error } = await state.supabase.auth.getSession();
      state.userProfile = !error && data.session?.user
        ? profileFromGoogleUser(data.session.user)
        : null;
      if (error) setError(els.loginError, `Google sign-in could not be restored: ${error.message}`);
    }
    saveUserProfile(state.userProfile);
    if (state.userProfile) els.joinName.value = state.userProfile.username;

    // Pre-fill ?code=XXXXXX from invite links
    const params = new URLSearchParams(window.location.search);
    const queryCode = (params.get("code") || "").trim().toUpperCase();
    const pendingCode = localStorage.getItem(PENDING_PARTY_CODE_KEY) || "";
    const codeParam = pendingCode || (/^[A-Z0-9]{6}$/.test(queryCode) ? queryCode : "");
    if (state.userProfile && pendingCode) localStorage.removeItem(PENDING_PARTY_CODE_KEY);
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const callbackError = params.get("error_description") || params.get("error") ||
      hashParams.get("error_description") || hashParams.get("error");
    if (callbackError && !state.userProfile) {
      setError(els.loginError, `Google sign-in failed: ${callbackError}`);
    } else if (queryCode && !/^[A-Z0-9]{6}$/.test(queryCode) && !state.userProfile && !error) {
      setError(els.loginError, "Google returned to the app, but Supabase did not finish sign-in. Check the Google provider and callback URLs in Supabase.");
    }
    if (state.userProfile && queryCode && !/^[A-Z0-9]{6}$/.test(queryCode)) {
      window.history.replaceState({}, document.title, `${window.location.origin}${window.location.pathname}`);
    }
    if (codeParam) {
      els.joinCode.value = codeParam;
      const saved = getSavedSessions().find((s) => s.partyCode === codeParam);
      if (saved && state.configured && state.userProfile) {
        openSession(saved);
        return;
      }
    }

    if (state.userProfile) {
      showLandingView();
    } else {
      showLoginView();
    }
  }

  init();
})();
