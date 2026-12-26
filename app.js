/* ==========================================================================
   THE RIDE LIST — interactive checklist
   All data comes from window.RIDE_DATA (data.js), generated from final/data.py.
   Progress is stored locally in localStorage; nothing leaves this browser.
   ========================================================================== */
(function () {
  'use strict';

  const DATA = window.RIDE_DATA;
  if (!DATA) {
    console.error('RIDE_DATA missing');
    return;
  }

  const RIDERS = DATA.riders;
  const RIDER_KEYS = RIDERS.map((r) => r.key);
  const RIDER_BY_KEY = Object.fromEntries(RIDERS.map((r) => [r.key, r]));
  const RIDER_BY_NAME = Object.fromEntries(RIDERS.map((r) => [r.name, r]));
  const STORAGE_KEY = 'ride-list-2026-v1';
  const TOTAL = DATA.parks.reduce((n, p) => n + p.lands.reduce((m, l) => m + l.rides.length, 0), 0);
  const TOTAL_TOGGLES = TOTAL * RIDERS.length;

  const CHECK_SVG = '<svg viewBox="0 0 16 16" aria-hidden="true"><use href="#i-check"></use></svg>';

  const ALL_RIDES = [];
  const RIDE_BY_ID = new Map();
  const LAND_BY_KEY = new Map();
  const PARK_BY_KEY = new Map();
  const SEARCH_INDEX = new Map();
  const LAND_RIDES = new Map();

  DATA.parks.forEach((park) => {
    PARK_BY_KEY.set(park.key, park);
    park.lands.forEach((land) => {
      LAND_BY_KEY.set(land.key, land);
      LAND_RIDES.set(land.key, land.rides);
      land.rides.forEach((ride) => {
        ALL_RIDES.push(ride);
        RIDE_BY_ID.set(ride.id, ride);
      });
    });
  });

  function normalize(str) {
    return String(str)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[’'"“”]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  ALL_RIDES.forEach((ride) => {
    const park = PARK_BY_KEY.get(ride.parkKey);
    const land = LAND_BY_KEY.get(ride.landKey);
    SEARCH_INDEX.set(
      ride.id,
      normalize(
        [
          ride.name,
          ride.desc,
          ride.type,
          ride.height,
          ride.llLabel || '',
          land ? land.name : '',
          park ? park.name : '',
          ride.parkShort,
        ].join(' ')
      )
    );
  });

  function esc(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // ---------------------------------------------------------------------
  // DOM references
  // ---------------------------------------------------------------------
  const $ = (sel, scope) => (scope || document).querySelector(sel);
  const $$ = (sel, scope) => Array.from((scope || document).querySelectorAll(sel));

  const root = $('#checklist-root');
  const crewList = $('#crew-list');
  const resultsCount = $('#results-count');
  const searchInput = $('#ride-search');
  const searchClear = $('#search-clear');
  const parkFilter = $('#park-filter');
  const landFilter = $('#land-filter');
  const filterToggle = $('#filter-toggle');
  const controlDock = $('#control-dock');
  const filterCount = $('#filter-count');
  const clearFilters = $('#clear-filters');
  const savedPill = $('#saved-pill');
  const savedText = $('#saved-text');
  const resetDialog = $('#reset-dialog');
  const resetConfirm = $('#reset-confirm');
  const resetCancel = $('#reset-cancel');
  const toast = $('#toast');
  const printBtn = $('#print-btn');
  const printBtn2 = $('#print-btn-2');
  const resetBtn = $('#reset-btn');

  // ---------------------------------------------------------------------
  // State (persisted) + filters (ephemeral)
  // ---------------------------------------------------------------------
  let state = readState();
  const filters = {
    query: '',
    park: 'all',
    land: 'all',
    anyHeight: false,
    ll: false,
    hideDone: false,
  };
  let visibleRideIds = new Set(ALL_RIDES.map((r) => r.id));
  let savedTimer = null;
  let savedResetTimer = null;
  let toastTimer = null;
  let searchTimer = null;

  function readState() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      const clean = {};
      Object.keys(parsed).forEach((id) => {
        if (!RIDE_BY_ID.has(id)) return;
        const entry = parsed[id];
        if (!entry || typeof entry !== 'object') return;
        const flags = {};
        let any = false;
        RIDER_KEYS.forEach((key) => {
          const val = entry[key] === true;
          flags[key] = val;
          if (val) any = true;
        });
        if (any) clean[id] = flags;
      });
      return clean;
    } catch (err) {
      return {};
    }
  }

  function persist(showFeedback) {
    try {
      const compact = {};
      Object.keys(state).forEach((id) => {
        if (RIDER_KEYS.some((key) => state[id] && state[id][key])) compact[id] = state[id];
      });
      state = compact;
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(compact));
      if (showFeedback !== false) flashSaved();
      return true;
    } catch (err) {
      if (showFeedback !== false) showToast('Browser storage is blocked — progress won’t persist');
      return false;
    }
  }

  function isChecked(rideId, riderKey) {
    return !!(state[rideId] && state[rideId][riderKey]);
  }

  function setChecked(rideId, riderKey, value) {
    if (!RIDE_BY_ID.has(rideId) || !RIDER_BY_KEY[riderKey]) return;
    if (!state[rideId]) state[rideId] = {};
    if (value) state[rideId][riderKey] = true;
    else delete state[rideId][riderKey];
    if (!RIDER_KEYS.some((key) => state[rideId][key])) delete state[rideId];
  }

  function checksForRide(rideId) {
    if (!state[rideId]) return 0;
    return RIDER_KEYS.reduce((n, key) => n + (state[rideId][key] ? 1 : 0), 0);
  }

  function riderTotal(riderKey) {
    let count = 0;
    ALL_RIDES.forEach((ride) => {
      if (isChecked(ride.id, riderKey)) count += 1;
    });
    return count;
  }

  function riderParkTotal(parkKey, riderKey) {
    const park = PARK_BY_KEY.get(parkKey);
    if (!park) return { count: 0, total: 0 };
    let count = 0;
    let total = 0;
    park.lands.forEach((land) => {
      land.rides.forEach((ride) => {
        total += 1;
        if (isChecked(ride.id, riderKey)) count += 1;
      });
    });
    return { count, total };
  }

  function landChecks(landKey, riderKey) {
    const rides = LAND_RIDES.get(landKey) || [];
    let checks = 0;
    rides.forEach((ride) => {
      if (riderKey) {
        if (isChecked(ride.id, riderKey)) checks += 1;
      } else {
        checks += checksForRide(ride.id);
      }
    });
    return checks;
  }

  function totalChecks() {
    return RIDER_KEYS.reduce((n, key) => n + riderTotal(key), 0);
  }

  function countExtraFilters() {
    return (
      (filters.land !== 'all' ? 1 : 0) +
      (filters.anyHeight ? 1 : 0) +
      (filters.ll ? 1 : 0) +
      (filters.hideDone ? 1 : 0)
    );
  }

  function hasActiveFilters() {
    return (
      filters.query.trim() !== '' ||
      filters.park !== 'all' ||
      filters.land !== 'all' ||
      filters.anyHeight ||
      filters.ll ||
      filters.hideDone
    );
  }

  // ---------------------------------------------------------------------
  // Feedback helpers
  // ---------------------------------------------------------------------
  function flashSaved() {
    if (!savedPill || !savedText) return;
    window.clearTimeout(savedTimer);
    window.clearTimeout(savedResetTimer);
    savedPill.classList.add('is-saving');
    savedText.textContent = 'Saving…';
    savedTimer = window.setTimeout(() => {
      savedPill.classList.remove('is-saving');
      savedText.textContent = 'Saved';
      savedResetTimer = window.setTimeout(() => {
        savedText.textContent = 'Saved locally';
      }, 1500);
    }, 320);
  }

  function showToast(message) {
    if (!toast) return;
    window.clearTimeout(toastTimer);
    toast.textContent = message;
    toast.classList.add('is-visible');
    toastTimer = window.setTimeout(() => toast.classList.remove('is-visible'), 2800);
  }

  function prefersReducedMotion() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  // ---------------------------------------------------------------------
  // Filtering
  // ---------------------------------------------------------------------
  function rideMatches(ride) {
    if (filters.park !== 'all' && ride.parkKey !== filters.park) return false;
    if (filters.land !== 'all' && ride.landKey !== filters.land) return false;
    if (filters.anyHeight && !ride.anyHeight) return false;
    if (filters.ll && !ride.ll) return false;
    if (filters.hideDone && checksForRide(ride.id) === RIDERS.length) return false;

    const q = filters.query.trim();
    if (q) {
      const tokens = normalize(q).split(' ').filter(Boolean);
      if (tokens.length) {
        const hay = SEARCH_INDEX.get(ride.id) || '';
        if (!tokens.every((token) => hay.includes(token))) return false;
      }
    }
    return true;
  }

  function showZeroAreas() {
    return (
      filters.land === 'all' &&
      filters.query.trim() === '' &&
      !filters.anyHeight &&
      !filters.ll
    );
  }

  // ---------------------------------------------------------------------
  // Render: static crew card
  // ---------------------------------------------------------------------
  function initCrewCard() {
    if (!crewList) return;
    crewList.innerHTML = RIDERS.map(
      (r) => `
      <div class="crew-row" data-rider="${r.key}" style="--rc:${r.color}">
        <span class="crew-avatar" aria-hidden="true">${esc(r.initial)}</span>
        <div class="crew-info">
          <div class="crew-top">
            <strong>${esc(r.name)}</strong>
            <span><b data-crew-count="${r.key}">0</b> / ${TOTAL} rides</span>
          </div>
          <div class="crew-bar" role="progressbar" aria-label="${esc(r.name)}’s rides ridden" aria-valuemin="0" aria-valuemax="${TOTAL}" aria-valuenow="0" data-crew-progress="${r.key}">
            <i data-crew-bar="${r.key}"></i>
          </div>
        </div>
        <span class="crew-pct" data-crew-pct="${r.key}">0%</span>
      </div>`
    ).join('');
  }

  // ---------------------------------------------------------------------
  // Render: options, park blocks, land cards, rides
  // ---------------------------------------------------------------------
  function rebuildLandOptions() {
    if (!landFilter) return;
    const parks = filters.park === 'all' ? DATA.parks : DATA.parks.filter((p) => p.key === filters.park);
    const allLabel =
      filters.park === 'all'
        ? 'All parks & lands'
        : filters.park === 'dl'
        ? 'All 9 Disneyland lands'
        : 'All 6 California Adventure ride lands';

    let html = `<option value="all">${esc(allLabel)}</option>`;
    parks.forEach((park) => {
      const options = park.lands
        .map(
          (land) =>
            `<option value="${esc(land.key)}">${esc(land.name)} · ${land.rides.length} ride${
              land.rides.length === 1 ? '' : 's'
            }</option>`
        )
        .join('');
      html += `<optgroup label="${esc(park.name)}">${options}</optgroup>`;
    });
    landFilter.innerHTML = html;

    const valid = filters.land === 'all' || parks.some((p) => p.lands.some((l) => l.key === filters.land));
    if (!valid) filters.land = 'all';
    landFilter.value = filters.land;
  }

  function rideRowHtml(ride) {
    const done = checksForRide(ride.id) === RIDERS.length;
    const ll =
      ride.llLabel != null
        ? `<span class="pill ll${ride.ll === 'Single' ? ' single' : ''}">${esc(ride.llLabel)}</span>`
        : '';
    const toggles = RIDERS.map((r) => {
      const on = isChecked(ride.id, r.key);
      return `<div class="rider-cell ${r.key}">
          <button type="button" class="toggle-btn ${r.key}" role="switch" aria-checked="${on}" data-ride="${esc(ride.id)}" data-rider="${esc(r.key)}" aria-label="${esc(r.name)}: ${esc(ride.name)}" title="${on ? 'Clear' : 'Mark'} ${esc(r.name)} as ridden">
            <span class="toggle-box">${CHECK_SVG}</span><span class="toggle-text">${esc(r.name)}</span>
          </button>
        </div>`;
    }).join('');

    return `<article class="ride-row${done ? ' is-complete' : ''}" data-ride-row="${esc(ride.id)}">
        <div class="ride-main">
          <h5 class="ride-name">${esc(ride.name)}<span class="done-flag" aria-hidden="true"${done ? '' : ' hidden'}>3/3</span></h5>
          <p class="ride-desc">${esc(ride.desc)}</p>
        </div>
        <div class="ride-meta">
          <div class="meta-line">
            <span class="pill height${ride.anyHeight ? ' any' : ''}">${esc(ride.height)}</span>${ll}
          </div>
          <div class="meta-type"><i></i>${esc(ride.type)}</div>
        </div>
        ${toggles}
      </article>`;
  }

  function landCardHtml(land, shownCount) {
    const totalChecks = land.rides.length * RIDERS.length;
    const shownNote =
      shownCount < land.rides.length
        ? `${shownCount} of ${land.rides.length} rides shown`
        : `${land.rides.length} ride${land.rides.length === 1 ? '' : 's'}`;
    const rows = land.rides.filter(rideMatches).map(rideRowHtml).join('');
    return `<article class="land-card" data-land-key="${esc(land.key)}" style="--land:${land.color}">
        <header class="land-head">
          <span class="land-num" aria-hidden="true">${String(land.number).padStart(2, '0')}</span>
          <h4 class="land-name">${esc(land.name)}</h4>
          <span class="land-count">${esc(shownNote)}</span>
          <div class="land-progress-wrap">
            <div class="land-bar" aria-hidden="true"><i data-land-bar></i></div>
            <span class="land-checks" data-land-count>0 / ${totalChecks} checks</span>
          </div>
        </header>
        <div class="land-rides">${rows}</div>
      </article>`;
  }

  function zeroAreasHtml() {
    if (!DATA.noRideAreas || !DATA.noRideAreas.length) return '';
    const cards = DATA.noRideAreas
      .map(
        (area) => `<article class="zero-card">
            <div class="zero-top"><i class="zero-dot" style="--nc:${area.color}"></i><span class="zero-name">${esc(area.name)}</span><span class="zero-tag">0 rides</span></div>
            <p>${esc(area.text)}</p>
          </article>`
      )
      .join('');
    return `<aside class="zero-block" aria-label="California Adventure areas without rides">
        <div class="zero-head">
          <h4>No rides? <em>No problem.</em></h4>
          <span>Three more California Adventure areas to eat, meet &amp; wander</span>
        </div>
        <div class="zero-grid">${cards}</div>
      </aside>`;
  }

  function parkBlockHtml(park, landsHtml, includeZero) {
    const meters = RIDERS.map(
      (r) => `<div class="park-meter ${r.key}" style="--rc:${r.color}">
          <div class="pm-top"><span><i></i>${esc(r.name)}</span><b><span data-park-rider-count="${park.key}-${r.key}">0</span> / ${park.total}</b></div>
          <div class="pm-bar"><i data-park-rider-bar="${park.key}-${r.key}"></i></div>
        </div>`
    ).join('');
    const sub =
      park.key === 'dl'
        ? 'The original park · opened July 17, 1955'
        : 'Boardwalk thrills & movie magic · opened February 8, 2001';
    const kicker =
      park.key === 'dl'
        ? '9 lands · 36 rides · 26 with no height minimum'
        : '6 ride lands + 3 ride-free areas · 18 rides';
    return `<section class="park-block" data-park-block="${park.key}" aria-labelledby="park-${park.key}-title">
        <header class="park-head">
          <div>
            <div class="park-kicker"><span class="park-tag" style="--pc:${park.color}">${esc(park.label)}</span><span>${esc(kicker)}</span></div>
            <h3 id="park-${park.key}-title">${esc(park.name)}</h3>
            <p class="park-sub">${esc(sub)}</p>
          </div>
          <div class="park-meters" aria-label="Rides ridden by rider at ${esc(park.name)}">${meters}</div>
        </header>
        <div class="rider-head" aria-hidden="true">
          <span>Ride &amp; vibe</span><span>Height · Type · LL</span>
          <span class="rider-pill chan">Chan</span><span class="rider-pill clements">Clements</span><span class="rider-pill shinsato">Shinsato</span>
        </div>
        ${landsHtml.join('')}
        ${includeZero ? zeroAreasHtml() : ''}
      </section>`;
  }

  function emptyStateHtml() {
    return `<div class="empty-state">
        <span class="empty-sun" aria-hidden="true"></span>
        <h3>No rides match that mix.</h3>
        <p>Try a broader search, switch parks, or clear a filter or two — the whole list is only a click away.</p>
        <button type="button" class="btn" data-action="clear-filters">Clear all filters</button>
      </div>`;
  }

  function renderChecklist() {
    if (!root) return;

    const blocks = [];
    const nextVisible = new Set();

    DATA.parks.forEach((park) => {
      const landHtml = [];
      let parkShown = 0;

      park.lands.forEach((land) => {
        const shown = land.rides.filter(rideMatches);
        if (!shown.length) return;
        parkShown += shown.length;
        shown.forEach((ride) => nextVisible.add(ride.id));
        landHtml.push(landCardHtml(land, shown.length));
      });

      const includeZero = park.key === 'dca' && parkShown > 0 && showZeroAreas();
      if (!landHtml.length) return;
      blocks.push(parkBlockHtml(park, landHtml, includeZero));
    });

    visibleRideIds = nextVisible;

    if (!blocks.length) {
      root.innerHTML = emptyStateHtml();
    } else {
      root.innerHTML = blocks.join('');
      // Stagger the entrance of freshly rendered land cards within each park.
      $$('.park-block', root).forEach((parkEl) => {
        $$('.land-card', parkEl).forEach((card, idx) => {
          if (!prefersReducedMotion()) {
            card.style.animationDelay = `${Math.min(idx * 45, 315)}ms`;
          }
        });
      });
    }

    syncControls(true);
    updateProgressUI();
  }

  // ---------------------------------------------------------------------
  // Progress + control state updates
  // ---------------------------------------------------------------------
  function updateCrewUI() {
    RIDERS.forEach((r) => {
      const count = riderTotal(r.key);
      const pct = Math.round((count / TOTAL) * 100);
      const countEl = $(`[data-crew-count="${r.key}"]`);
      const barEl = $(`[data-crew-bar="${r.key}"]`);
      const pctEl = $(`[data-crew-pct="${r.key}"]`);
      const progressEl = $(`[data-crew-progress="${r.key}"]`);
      if (countEl) countEl.textContent = String(count);
      if (barEl) barEl.style.width = `${(count / TOTAL) * 100}%`;
      if (pctEl) pctEl.textContent = `${pct}%`;
      if (progressEl) progressEl.setAttribute('aria-valuenow', String(count));
    });

    const totalEl = $('#crew-total-count');
    if (totalEl) {
      totalEl.innerHTML = `${totalChecks()} <small>/ ${TOTAL_TOGGLES}</small>`;
    }
  }

  function updateParkMetersUI() {
    DATA.parks.forEach((park) => {
      RIDERS.forEach((r) => {
        const { count, total } = riderParkTotal(park.key, r.key);
        const countEl = $(`[data-park-rider-count="${park.key}-${r.key}"]`);
        const barEl = $(`[data-park-rider-bar="${park.key}-${r.key}"]`);
        if (countEl) countEl.textContent = String(count);
        if (barEl) barEl.style.width = `${total ? (count / total) * 100 : 0}%`;
      });
    });
  }

  function updateLandProgressUI() {
    $$('.land-card', root).forEach((card) => {
      const landKey = card.dataset.landKey;
      const rides = LAND_RIDES.get(landKey) || [];
      const total = rides.length * RIDERS.length;
      const checks = landChecks(landKey);
      const bar = $('[data-land-bar]', card);
      const count = $('[data-land-count]', card);
      if (bar) bar.style.width = `${total ? (checks / total) * 100 : 0}%`;
      if (count) count.textContent = `${checks} / ${total} checks`;
    });
  }

  function updateRideRowUI(rideId) {
    const row = root.querySelector(`.ride-row[data-ride-row="${CSS.escape(rideId)}"]`);
    if (!row) return;
    const done = checksForRide(rideId) === RIDERS.length;
    row.classList.toggle('is-complete', done);
    const flag = row.querySelector('.done-flag');
    if (flag) flag.hidden = !done;
    $$('.toggle-btn', row).forEach((btn) => {
      const riderKey = btn.dataset.rider;
      const on = isChecked(rideId, riderKey);
      const rider = RIDER_BY_KEY[riderKey];
      const ride = RIDE_BY_ID.get(rideId);
      btn.setAttribute('aria-checked', on ? 'true' : 'false');
      if (rider && ride) {
        btn.title = `${on ? 'Clear' : 'Mark'} ${rider.name} as ridden`;
      }
    });
  }

  function updateResultsUI() {
    if (!resultsCount) return;
    let shown = 0;
    let checks = 0;
    visibleRideIds.forEach((id) => {
      shown += 1;
      checks += checksForRide(id);
    });
    const active = hasActiveFilters();
    const dot = '<span class="rc-dot">·</span>';
    resultsCount.innerHTML = `Showing <b>${shown}</b> of ${TOTAL} rides${
      active ? ` ${dot} filtered` : ''
    } ${dot} <b>${checks}</b> check${checks === 1 ? '' : 's'} on these`;
  }

  function updateControlStates() {
    // Park segmented buttons
    $$('.seg-btn', parkFilter).forEach((btn) => {
      const active = btn.dataset.park === filters.park;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    // Land select
    if (landFilter && landFilter.value !== filters.land) landFilter.value = filters.land;

    // Filter chips
    $$('.chip-filter').forEach((chip) => {
      const key = chip.dataset.filter;
      chip.setAttribute('aria-pressed', filters[key] ? 'true' : 'false');
    });

    const extras = countExtraFilters();
    if (filterCount) {
      filterCount.textContent = String(extras);
      filterCount.hidden = extras === 0;
    }
    if (clearFilters) clearFilters.hidden = !hasActiveFilters();
    if (searchClear) searchClear.hidden = !filters.query;
  }

  function syncControls(skipSearchValue) {
    if (!skipSearchValue && searchInput && searchInput.value !== filters.query) {
      searchInput.value = filters.query;
    }
    updateControlStates();
  }

  function updateProgressUI() {
    updateCrewUI();
    updateParkMetersUI();
    updateLandProgressUI();
    updateResultsUI();
    updateControlStates();
  }

  // ---------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------
  const POP_SELECTOR = '.toggle-btn';

  function onRootClick(event) {
    const toggle = event.target.closest(POP_SELECTOR);
    if (toggle && root.contains(toggle)) {
      const rideId = toggle.dataset.ride;
      const riderKey = toggle.dataset.rider;
      if (!RIDE_BY_ID.has(rideId) || !RIDER_BY_KEY[riderKey]) return;
      const next = !isChecked(rideId, riderKey);
      setChecked(rideId, riderKey, next);
      toggle.classList.remove('pop');
      // restart the little check-pop animation
      void toggle.offsetWidth;
      toggle.classList.add('pop');
      updateRideRowUI(rideId);
      updateProgressUI();
      persist(true);
      return;
    }

    const clear = event.target.closest('[data-action="clear-filters"]');
    if (clear) {
      resetAllFilters();
      rebuildLandOptions();
      renderChecklist();
      scrollToPlanner();
    }
  }

  function resetAllFilters() {
    filters.query = '';
    filters.park = 'all';
    filters.land = 'all';
    filters.anyHeight = false;
    filters.ll = false;
    filters.hideDone = false;
    if (searchInput) searchInput.value = '';
    closeMobileFilters();
  }

  function scrollToPlanner() {
    const target = $('#checklist');
    if (!target) return;
    target.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
  }

  function closeMobileFilters() {
    if (!controlDock || !filterToggle) return;
    controlDock.classList.remove('is-open');
    filterToggle.setAttribute('aria-expanded', 'false');
  }

  function onParkButtonClick(event) {
    const btn = event.target.closest('.seg-btn');
    if (!btn || !parkFilter.contains(btn)) return;
    const nextPark = btn.dataset.park;
    if (nextPark === filters.park) return;
    filters.park = nextPark;
    filters.land = 'all';
    rebuildLandOptions();
    renderChecklist();
  }

  function onLandChange() {
    filters.land = landFilter.value;
    renderChecklist();
  }

  function onChipClick(event) {
    const chip = event.target.closest('.chip-filter');
    if (!chip) return;
    const key = chip.dataset.filter;
    if (!(key in filters) || key === 'query' || key === 'park' || key === 'land') return;
    filters[key] = !filters[key];
    chip.setAttribute('aria-pressed', filters[key] ? 'true' : 'false');
    renderChecklist();
  }

  function onSearchInput() {
    filters.query = searchInput.value;
    if (searchClear) searchClear.hidden = !filters.query;
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => {
      renderChecklist();
    }, 110);
  }

  function clearSearch() {
    window.clearTimeout(searchTimer);
    filters.query = '';
    searchInput.value = '';
    if (searchClear) searchClear.hidden = true;
    renderChecklist();
    searchInput.focus();
  }

  function clearAllFilters() {
    window.clearTimeout(searchTimer);
    resetAllFilters();
    rebuildLandOptions();
    renderChecklist();
    if (searchInput) searchInput.focus({ preventScroll: true });
  }

  function onFilterToggle() {
    if (!controlDock || !filterToggle) return;
    const isOpen = controlDock.classList.toggle('is-open');
    filterToggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
  }

  function jumpToPark(parkKey) {
    if (!PARK_BY_KEY.has(parkKey)) return;
    window.clearTimeout(searchTimer);
    filters.query = '';
    filters.park = parkKey;
    filters.land = 'all';
    filters.anyHeight = false;
    filters.ll = false;
    filters.hideDone = false;
    if (searchInput) searchInput.value = '';
    closeMobileFilters();
    rebuildLandOptions();
    renderChecklist();
    scrollToPlanner();
  }

  function openResetDialog() {
    if (!resetDialog) return;
    if (typeof resetDialog.showModal === 'function') {
      resetDialog.showModal();
      document.body.classList.add('modal-open');
    } else if (window.confirm('Clear all rider checks? This can’t be undone.')) {
      performReset();
    }
  }

  function closeResetDialog() {
    if (!resetDialog) return;
    if (typeof resetDialog.close === 'function') resetDialog.close('cancel');
    document.body.classList.remove('modal-open');
  }

  function performReset() {
    state = {};
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch (err) {
      /* ignore: storage may be unavailable */
    }
    flashSaved();
    renderChecklist();
    showToast('All rider checks cleared');
  }

  // ---------------------------------------------------------------------
  // Event wiring
  // ---------------------------------------------------------------------
  root.addEventListener('click', onRootClick);
  parkFilter.addEventListener('click', onParkButtonClick);
  landFilter.addEventListener('change', onLandChange);
  $$('.chip-filter').forEach((chip) => chip.addEventListener('click', onChipClick));
  searchInput.addEventListener('input', onSearchInput);
  searchClear.addEventListener('click', clearSearch);
  clearFilters.addEventListener('click', clearAllFilters);
  filterToggle.addEventListener('click', onFilterToggle);

  resetBtn.addEventListener('click', openResetDialog);
  resetCancel.addEventListener('click', closeResetDialog);
  resetConfirm.addEventListener('click', function () {
    performReset();
    if (resetDialog && typeof resetDialog.close === 'function') resetDialog.close('confirm');
    document.body.classList.remove('modal-open');
  });
  resetDialog.addEventListener('click', function (event) {
    // click on backdrop closes
    if (event.target === resetDialog) closeResetDialog();
  });
  resetDialog.addEventListener('close', function () {
    document.body.classList.remove('modal-open');
  });

  printBtn.addEventListener('click', () => window.print());
  if (printBtn2) printBtn2.addEventListener('click', () => window.print());

  $$('[data-jump-park]').forEach((btn) => {
    btn.addEventListener('click', () => jumpToPark(btn.dataset.jumpPark));
  });

  // Close the mobile filters panel when the viewport grows past the breakpoint.
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      if (window.innerWidth > 880) closeMobileFilters();
    }, 120);
  });

  // Close mobile filter panel on Escape.
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && controlDock.classList.contains('is-open')) {
      closeMobileFilters();
      filterToggle.focus();
    }
  });

  // Keep progress in sync if another tab toggles something.
  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY) return;
    state = readState();
    renderChecklist();
    showToast('Progress synced from another tab');
  });

  // ---------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------
  initCrewCard();
  rebuildLandOptions();
  syncControls(false);
  renderChecklist();
})();
