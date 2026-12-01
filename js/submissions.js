window.SubmissionManager = class SubmissionManager {
  // Hero class is NOT a played lane. Only explicit catalog lanes may suggest one.
  static roleSuggestion(hero, player) {
    const aliases = { exp: 'EXP Laner', 'exp lane': 'EXP Laner', 'exp laner': 'EXP Laner', jungle: 'Jungler', jungler: 'Jungler', jungling: 'Jungler', mid: 'Mid Laner', 'mid lane': 'Mid Laner', 'mid laner': 'Mid Laner', gold: 'Gold Laner', 'gold lane': 'Gold Laner', 'gold laner': 'Gold Laner', roam: 'Roamer', roamer: 'Roamer', roaming: 'Roamer', 'roam lane': 'Roamer' };
    const normalize = value => aliases[String(value || '').trim().toLowerCase().replace(/\s+/g, ' ')] || '';
    const lanes = [...new Set((Array.isArray(hero?.lanes) ? hero.lanes : []).map(normalize).filter(Boolean))];
    const allowed = [...new Set([player?.primaryRole, player?.secondaryRole].map(normalize).filter(Boolean))];
    // Roster order is intentional: prefer primary, then secondary, but only
    // when supported by this hero's actual lane metadata. Never map class to lane.
    const candidates = allowed.filter(role => lanes.includes(role));
    const role = candidates[0] || (lanes.length === 1 ? lanes[0] : '');
    return { role, lanes, allowed,
      reason: !lanes.length ? 'catalog_missing' : candidates.length ? 'inferred' : role ? 'hero_only' : allowed.length ? 'conflict' : 'ambiguous' };
  }
  constructor(authManager, dataStore, heroDb, cloudSync) {
    this.auth = authManager;
    this.db = dataStore;
    this.heroDb = heroDb;
    this.cloudSync = cloudSync;
    this.endpoint = '/api/submissions';
    this.container = null;
    this.linkedSubmissionId = null;
    this.linkedRoster = null;
    this.data = { counts: { pending: 0, approved: 0, rejected: 0, total: 0 }, submissions: [] };
    this.images = [null, null];
    this.imageNames = ['', ''];
    this._imageLoading = [false, false];
    this._imageReadFailed = [false, false];
    this._imageReads = (this._imageReads || [0, 0]).map(version => version + 1);
    this.ocrSource = 'manual';
    this.ocrReviewIssues = [];
    this.filter = 'pending';
    this.rowCounter = 0;
    this.pasteHandler = null;
  }

  escape(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  }

  static scanSnapshot(raw) {
    // Private, in-memory comparison only. These values never leave the device.
    const normalize = value => value === '' || value === undefined || value === null ? null
      : Array.isArray(value) ? value.map(normalize) : typeof value === 'string' && /^\d+(\.\d+)?$/.test(value.trim()) ? Number(value) : value;
    const result = { Natija: normalize(raw.result), Davomiylik: normalize(raw.fields?.practiceDuration), Qatnashchilar: [raw.playerStats?.length || 0, raw.guestStats?.length || 0] };
    const categories = { 'O‘yinchi': ['playerId'], Hero: ['heroUsed'], Layn: ['rolePlayed'], 'K/D/A': ['kills', 'deaths', 'assists'], Medal: ['medal'], Rating: ['inGameScore'], Damage: ['damageDealt', 'damageReceived', 'turretDamage'], Gold: ['goldEarned'], Teamfight: ['teamfightParticipation'], Highlights: ['savage', 'maniac', 'afk', 'highlightNotes', 'highlightOverflow'] };
    for (const [category, fields] of Object.entries(categories)) result[category] = [raw.playerStats || [], raw.guestStats || []].map(rows => rows.map(row => fields.map(field => normalize(row[field]))));
    result['Team metrics'] = Object.fromEntries(Object.entries(raw.team || {}).filter(([key]) => key !== 'sessionLabel').sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => [key, normalize(value)]));
    return result;
  }

  scanQualityPayload(raw) {
    const attempt = this._scanQuality;
    if (!attempt?.baseline || attempt.generation !== this._ocrGeneration || this.editingMatch || this.editingSubmission) return null;
    const snapshot = window.SubmissionManager.scanSnapshot(raw);
    return { id: attempt.id, outcome: attempt.outcome, elapsedMs: attempt.elapsedMs, baseline: true,
      changedFields: Object.keys(snapshot).filter(key => JSON.stringify(snapshot[key]) !== JSON.stringify(attempt.baseline[key])) };
  }

  reportScanQuality(attempt) {
    // Best effort and bounded. Metrics may never interrupt a scan, open a login
    // dialog, replay a match, or send the private comparison snapshot.
    const token = this.auth.getAccessToken();
    if (!token || !attempt?.id) return;
    const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 5000);
    Promise.resolve().then(() => fetch(this.endpoint, { method: 'POST', cache: 'no-store', signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ action: 'scan_quality', event: { id: attempt.id, outcome: attempt.outcome, elapsedMs: attempt.elapsedMs } })
    })).catch(() => {}).finally(() => clearTimeout(timeout));
  }

  async request(method = 'GET', body = null, submissionId = null, { quiet = false } = {}) {
    const headers = {};
    if (body) headers['Content-Type'] = 'application/json';
    const token = method === 'PATCH' || method === 'DELETE'
      ? this.auth.getToken()
      : this.auth.getAccessToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    const endpoint = submissionId === null ? this.endpoint : `${this.endpoint}?id=${encodeURIComponent(submissionId)}`;
    const response = await fetch(endpoint, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
      signal: AbortSignal.timeout(30000)
    });
    const payload = response.ok ? await response.json() : await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(payload.error || 'Submission bilan bog‘lanishda xatolik');
      error.status = response.status;
      error.code = payload.code;
      if (response.status === 401 && !quiet) {
        const generation = this.renderGeneration;
        this.auth.showViewerLoginModal?.(() => {
          if (generation !== this.renderGeneration || !this.container?.closest('.page-section')?.classList.contains('active')) return;
          return this.render('submissionContainer', null, submissionId ?? this.linkedSubmissionId ?? null);
        }, { mandatory: true });
      }
      throw error;
    }
    return payload;
  }

  async render(containerId, _matchId = null, submissionId = null) {
    this.invalidateOcrWork();
    this.container = document.getElementById(containerId);
    if (!this.container) return;
    this.linkedSubmissionId = submissionId;
    this.linkedRoster = null;
    const generation = this.renderGeneration = (this.renderGeneration || 0) + 1;
    this.container.innerHTML = this.loadingMarkup();
    try {
      const data = await this.request('GET', null, submissionId);
      if (generation !== this.renderGeneration || (submissionId !== null && this.container.closest('.page-section[hidden]'))) return;
      if (submissionId !== null) {
        this.linkedRoster = Array.isArray(data.roster) ? data.roster : null;
        this.renderLinkedSubmission(data.submission);
        return;
      }
      this.data = data;
      this.renderState();
    } catch (error) {
      if (generation !== this.renderGeneration || (submissionId !== null && this.container.closest('.page-section[hidden]'))) return;
      if (submissionId !== null && error.status === 404) this.renderLinkedSubmission(null);
      else this.renderError(error.message, _matchId, submissionId);
    }
  }

  refreshForAuthChange() {
    if (document.getElementById('page-submissions')?.classList.contains('active')) {
      this.render('submissionContainer', null, this.linkedSubmissionId);
    }
  }

  renderQueue() {
    const counts = this.data.counts || {};
    this.filter = 'pending';
    this.container.innerHTML = `<section class="submission-panel submission-inbox">
      <header class="submission-panel__header"><h2>Tekshiruv navbati</h2><span>${Number(counts.pending) || 0} ta kutilmoqda</span></header>
      ${this.filtersMarkup(counts)}
      <div class="submission-list" id="submissionList">${this.listMarkup()}</div>
    </section>`;
    this.bindInbox();
    this.updatePendingBadge();
  }

  loadingMarkup() {
    return `<div class="submission-loading" role="status" aria-live="polite"><span></span><div><strong>Practice Desk ochilmoqda</strong><small>Submission navbati tekshirilmoqda…</small></div></div>`;
  }

  renderError(message, matchId = null, submissionId = this.linkedSubmissionId) {
    if (!this.container) return;
    this.container.innerHTML = `
      <div class="submission-error" role="alert">
        <span><i class="fa-solid fa-satellite-dish"></i></span>
        <div><p class="section-eyebrow">SIGNAL UZILDI</p><h3>Practice Desk ochilmadi</h3><p>${this.escape(message)}</p></div>
        <button type="button" class="btn btn-secondary" data-action="retry"><i class="fa-solid fa-rotate"></i> Qayta urinish</button>
      </div>`;
    this.container.querySelector('[data-action="retry"]')?.addEventListener('click', () => this.render(this.container.id, matchId, submissionId));
  }

  renderLinkedSubmission(item) {
    const editable = item?.status === 'pending' && this.auth.isAdmin();
    const heading = item ? {
      pending: editable ? 'Match qoralamasini tahrirlash' : 'Match qoralamasi',
      approved: 'Match tasdiqlangan',
      rejected: 'Match rad etilgan'
    }[item.status] : 'Qoralama ochilmadi';
    this.container.innerHTML = `
      <section class="submission-panel submission-link-panel" aria-labelledby="linkedSubmissionTitle">
        <header class="submission-panel__header">
          <h2 id="linkedSubmissionTitle" tabindex="-1">${this.escape(heading)}</h2>
          <button type="button" class="btn btn-secondary" data-submission-back>Match yuborishga qaytish</button>
        </header>
        ${item ? '' : '<p>Qoralama topilmadi yoki unga kirish yopiq.</p>'}
        ${!item && !this.auth.isAdmin() ? '<button type="button" class="btn btn-primary" data-submission-login>Kapitan sifatida kirish</button>' : ''}
        ${editable ? this.formMarkup() : item ? this.cardMarkup(item) : ''}
      </section>`;
    this.container.querySelector('[data-submission-back]').onclick = () => window.EclipseApp?.navigate(this.auth.isAdmin() ? 'review-queue' : 'submissions');
    this.container.querySelector('[data-submission-login]')?.addEventListener('click', () => this.auth.showLoginModal());
    if (editable) {
      this.bindForm();
      this.openSubmissionEditor(item, { focus: false });
    } else if (item) {
      this.data = { counts: {}, submissions: [item] };
      this.bindAdminActions();
    }
    this.container.querySelector('#linkedSubmissionTitle')?.focus();
  }

  formatDate(value) {
    if (!value) return 'Sana yo‘q';
    const date = new Date(`${value}T12:00:00`);
    return Number.isNaN(date.getTime())
      ? this.escape(value)
      : new Intl.DateTimeFormat('uz-UZ', { day: '2-digit', month: 'short', year: 'numeric' }).format(date);
  }

  statusMeta(status) {
    return {
      pending: ['Kutilmoqda', 'fa-hourglass-half'],
      approved: ['Captain tasdiqlagan', 'fa-circle-check'],
      rejected: ['Rad etilgan', 'fa-circle-xmark']
    }[status] || ['Noma’lum', 'fa-circle-question'];
  }

  renderState() {
    if (!this.container) return;
    if (this.queueOnly && this.auth.isAdmin()) { this.renderQueue(); return; }
    this._scanQuality = null;
    const counts = this.data.counts || {};
    const isAdmin = this.auth.isAdmin();
    this.container.innerHTML = `
      <section class="submission-hero" aria-labelledby="submissionHeading">
        <div class="submission-hero__signal" aria-hidden="true">
          <span></span><i class="fa-solid fa-satellite-dish"></i>
        </div>
        <div class="submission-hero__copy">
          <p class="section-eyebrow">ECLIPSE // ${isAdmin ? 'CAPTAIN CONSOLE' : 'MATCH SUBMISSION'}</p>
          <h2 id="submissionHeading">Match natijalarini yuborish</h2>
          <p>${isAdmin
            ? 'Faqat jamoa lideri (IGL / Captain) match natijalarini to‘liq kiritadi. Scoreboard skrinshotini yuklang — AI barcha ma’lumotlarni avtomatik to‘ldiradi.'
            : 'MLBB o‘yini tugagach, Scoreboard skrinshotini yuklang. AI ma’lumotlarni o‘zi to‘ldiradi. Yuborilgan arizani kapitan tasdiqlagach, u jamoa statistikasiga qo‘shiladi.'}</p>
        </div>
        <div class="submission-telemetry" aria-label="Submission holati">
          <span><strong>${Number(counts.pending) || 0}</strong><small>Kutilmoqda</small></span>
          <span><strong>${Number(counts.approved) || 0}</strong><small>Tasdiq</small></span>
          <span><strong>${Number(counts.rejected) || 0}</strong><small>Rad</small></span>
        </div>
      </section>

      <div class="submission-mode-switch" role="group" aria-label="Match kiritish usuli">
        <button type="button" class="btn btn-secondary active" data-mode="single"><i class="fa-solid fa-camera"></i> Bitta match (AI Skaner)</button>
        <button type="button" class="btn btn-secondary" data-open-batch><i class="fa-solid fa-layer-group"></i> Multi-match upload (3–10 rasm)</button>
        ${isAdmin ? '<button type="button" class="btn btn-secondary" data-open-manual><i class="fa-solid fa-keyboard"></i> Qo‘lda kiritish</button>' : ''}
      </div>
      <div class="submission-layout">
        <section class="submission-panel submission-compose" aria-labelledby="submissionFormTitle">
          <header class="submission-panel__header">
            <div><p class="section-eyebrow">MATCH DESK</p><h3 id="submissionFormTitle">Natijani kiriting</h3></div>
            <span>1–5 O‘YINCHI</span>
          </header>
          ${this.formMarkup()}
        </section>

        <section class="submission-panel submission-inbox" aria-labelledby="submissionInboxTitle">
          <header class="submission-panel__header">
            <div><p class="section-eyebrow">${isAdmin ? 'CAPTAIN QUEUE' : 'MY SIGNALS'}</p><h3 id="submissionInboxTitle">${isAdmin ? 'Submission Inbox' : 'Mening yuborganlarim'}</h3></div>
            <span>${Number(counts.total) || 0} TOTAL</span>
          </header>
          ${this.filtersMarkup(counts)}
          <div class="submission-list" id="submissionList">${this.listMarkup()}</div>
        </section>
      </div>`;

    this.bindForm();
    this.container.querySelector('[data-open-batch]')?.addEventListener('click', () => window.EclipseApp.navigate('batch'));
    this.container.querySelector('[data-open-manual]')?.addEventListener('click', () => window.EclipseApp.navigate('add-match'));
    this.bindInbox();
    this.updatePendingBadge();
    window.EclipseApp?.refreshMotion?.(this.container);
  }

  isCaptainEntry() {
    return Boolean(this.auth.isAdmin?.() && !this.editingSubmission);
  }

  formMarkup() {
    const today = window.EclipseDateUtils?.today?.() || new Date().toLocaleDateString('en-CA');
    const captainEntry = this.isCaptainEntry();
    const playerOptions = captainEntry ? '' : (this.availablePlayers?.() || this.db.getActivePlayers?.() || this.db.getPlayers())
      .map(player => `<option value="${this.escape(player.id)}">${this.escape(player.name)}${player.realName ? ` (${this.escape(player.realName)})` : ''}</option>`).join('');
    return `
      <form id="practiceSubmissionForm" class="submission-form" novalidate>
        <div class="submission-upload-grid">
          ${this.dropzoneMarkup(0, '1-Skrinshot: Scoreboard', 'K/D/A, oltin va medallar oynasi · Majburiy', true)}
          ${this.dropzoneMarkup(1, '2-Skrinshot: Data / Damage', 'Zarar va minora zarari · Ixtiyoriy', false)}
        </div>
        ${this.auth.isAdmin() ? '<div class="submission-igl-notice"><i class="fa-solid fa-crown"></i> <span><strong>Admin konsoli:</strong> Match natijasini faqat jamoa lideri (IGL / Captain) yuklaydi va saqlaydi.</span></div>' : ''}
        <p class="submission-privacy"><i class="fa-solid fa-shield-halved"></i> <strong>Xavfsiz va tezkor:</strong> Skrinshotlar serverda saqlanmaydi. AI barcha raqamlarni avtomatik to‘ldiradi, siz faqat tekshirib tasdiqlaysiz.</p>
        <button type="button" class="btn btn-secondary submission-scan-btn" id="practiceScanBtn" disabled>
          <i class="fa-solid fa-wand-magic-sparkles"></i> Qayta o‘qish
        </button>
        <ol class="submission-scan-steps" aria-label="Skrinshotni o‘qish bosqichlari" hidden></ol>
        <div id="practiceScanStatus" class="submission-status-line" role="status" aria-live="polite"></div>

        <div class="submission-form-grid">
          <label><span>Kim kiritmoqda?</span><select class="form-select" id="practiceSubmitter" required${captainEntry ? ' disabled' : ''}>${captainEntry ? '<option value="admin">Kapitan</option>' : '<option value="">Rosterdan tanlang…</option>'}${playerOptions}</select></label>
          <label><span>Sana</span><input class="form-input" id="practiceDate" type="date" value="${today}" required></label>
          <label><span>Match turi</span><select class="form-select" id="practiceMatchType" required><option value="ranked">Ranked</option><option value="scrim">Scrim</option><option value="tournament">Turnir</option><option value="casual">Oddiy</option></select></label>
          <label><span>Davomiylik <em>ixtiyoriy</em></span><input class="form-input" id="practiceDuration" inputmode="numeric" placeholder="15:30" pattern="\\d{1,3}:[0-5]\\d"></label>
        </div>

        <fieldset class="submission-result-fieldset">
          <legend>Natija</legend>
          <div class="match-result-options">
          <label><input type="radio" name="practice-result" value="win" required><span><strong aria-hidden="true">W</strong> Win</span></label>
          <label><input type="radio" name="practice-result" value="loss"><span><strong aria-hidden="true">L</strong> Loss</span></label>
          </div>
        </fieldset>

        <div class="submission-participants-head">
          <div><p class="section-eyebrow">TRACKED PLAYERS</p><h4>Qatnashchilar</h4></div>
          <button type="button" class="btn btn-sm btn-secondary" id="addPracticePlayer"><i class="fa-solid fa-plus"></i> O‘yinchi</button>
        </div>
        <div id="practicePlayerRows" class="submission-player-rows"></div>
        <label class="submission-note"><span>Qisqa izoh <em>ixtiyoriy</em></span><textarea class="form-input" id="practiceNotes" rows="3" maxlength="500" placeholder="Nimani mashq qildingiz yoki nimani tekshirish kerak?"></textarea></label>
        <div id="practiceFormError" class="submission-form-error" role="alert" tabindex="-1" hidden></div>
        <button type="submit" class="btn btn-primary submission-submit-btn" id="practiceSubmitBtn"><i class="fa-solid fa-paper-plane"></i> Captain navbatiga yuborish</button>
      </form>`;
  }

  dropzoneMarkup(index, title, subtitle, required) {
    return `
      <div class="submission-dropzone" data-drop-index="${index}">
        <input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif" data-file-index="${index}" ${index === 0 ? 'multiple' : ''} hidden>
        <button type="button" class="submission-dropzone__empty" data-select-index="${index}" aria-label="${title} skrinshotini tanlash">
          <i class="fa-solid ${index === 0 ? 'fa-image' : 'fa-chart-pie'}"></i>
          <strong>${title}${required ? ' <small>TAVSIYA</small>' : ''}</strong>
          <span>${subtitle}</span>
          <span class="submission-dropzone__hint">Rasm tanlash <span aria-hidden="true">·</span> <kbd>Ctrl+V</kbd></span>
        </button>
        <div class="submission-dropzone__preview" hidden>
          <button type="button" class="submission-dropzone__replace" data-select-index="${index}" aria-label="${title} skrinshotini almashtirish"><img alt=""></button>
          <button type="button" data-remove-index="${index}" aria-label="${title} skrinshotini olib tashlash"><i class="fa-solid fa-xmark"></i></button>
          <small></small>
        </div>
      </div>`;
  }

  filtersMarkup(counts) {
    return `
      <div class="submission-filters" role="group" aria-label="Submission filtri">
        ${['pending', 'approved', 'rejected', 'all'].map(status => {
          const labels = { pending: 'Kutilmoqda', approved: 'Tasdiq', rejected: 'Rad', all: 'Barchasi' };
          const count = status === 'all' ? counts.total : counts[status];
          return `<button type="button" class="filter-chip ${this.filter === status ? 'active' : ''}" data-submission-filter="${status}" aria-pressed="${this.filter === status}">${labels[status]} <span>${Number(count) || 0}</span></button>`;
        }).join('')}
      </div>`;
  }

  listMarkup() {
    const all = Array.isArray(this.data.submissions) ? this.data.submissions : [];
    const visible = this.filter === 'all' ? all : all.filter(item => item.status === this.filter);
    if (!visible.length) {
      return `<div class="submission-empty"><i class="fa-solid fa-inbox"></i><div><strong>Bu holatda submission yo‘q</strong><p>Yangi practice match yuborilganda shu yerda ko‘rinadi.</p></div></div>`;
    }
    return visible.map(item => this.cardMarkup(item)).join('');
  }

  cardMarkup(item) {
    const isAdmin = this.auth.isAdmin();
    const [statusLabel, statusIcon] = this.statusMeta(item.status);
    const draft = item.draft || {};
    const players = Array.isArray(draft.playerStats) ? draft.playerStats : [];
    const resultLabel = draft.result === 'win' ? 'W' : draft.result === 'loss' ? 'L' : '—';
    const resultState = draft.result === 'win' ? 'win' : draft.result === 'loss' ? 'loss' : 'unknown';
    const practiceDetail = players.length === 1 ? '1 O‘YINCHI' : `${players.length} O‘YINCHI`;
    const metric = value => value === null || value === undefined || value === '' || !Number.isFinite(Number(value))
      ? '—'
      : String(Number(value));
    const reviewReason = item.review?.reason
      ? `<div class="submission-review-note"><span>CAPTAIN NOTE</span><p>${this.escape(item.review.reason)}</p></div>`
      : '';
    const adminControls = isAdmin ? `
      <div class="submission-admin-controls" data-submission-id="${this.escape(item.id)}">
        ${item.status === 'pending' ? `
          <label><span>Rad etish sababi</span><input class="form-input" data-reject-reason maxlength="400" placeholder="Faqat rad etishda kerak"></label>
          <div>
            <button type="button" class="btn btn-sm btn-primary" data-action="approve"><i class="fa-solid fa-check"></i> Tasdiqlash</button>
            <button type="button" class="btn btn-sm btn-secondary" data-action="reject"><i class="fa-solid fa-ban"></i> Rad etish</button>
          </div>` : ''}
        <button type="button" class="submission-delete" data-action="delete" aria-label="Submission yozuvini o‘chirish"><i class="fa-solid fa-trash"></i></button>
      </div>` : '';
    return `
      <article class="submission-card is-${this.escape(item.status)}" data-submission-card="${this.escape(item.id)}">
        <header>
          <div class="submission-result is-${resultState}" aria-label="${draft.result === 'win' ? 'Win' : draft.result === 'loss' ? 'Loss' : 'Natija ko‘rsatilmagan'}">${resultLabel}</div>
          <div><small>${this.formatDate(draft.date)} · ${this.escape(String(draft.matchType || '').toUpperCase())}</small><h4>${item.submitter?.role === 'admin' ? 'Kapitan kiritdi' : `${this.escape(item.submitter?.telegram?.displayName || item.submitter?.claimedPlayerName || 'Roster a’zosi')} yubordi`}</h4></div>
          <span class="submission-status is-${this.escape(item.status)}"><i class="fa-solid ${statusIcon}"></i> ${statusLabel}</span>
        </header>
        <div class="submission-card__meta"><span class="submission-scope-badge"><i class="fa-solid fa-bolt"></i> ${players.length === 5 ? 'Team 5' : 'Practice'} <em>${practiceDetail}</em></span><span><i class="fa-regular fa-clock"></i> ${this.escape(draft.durationFormatted || '—')}</span><span><i class="fa-solid fa-wand-magic-sparkles"></i> ${item.source === 'ocr' ? 'AI OCR' : 'Manual'}</span></div>
        <div class="submission-mini-roster">
          ${players.map(player => `<div><strong>${this.escape(player.playerName)}</strong><span>${this.escape(player.heroUsed)} · ${this.escape(player.rolePlayed)}</span><em>${metric(player.kills)}/${metric(player.deaths)}/${metric(player.assists)}${player.inGameScore !== null && player.inGameScore !== undefined && Number.isFinite(Number(player.inGameScore)) ? ` · ${Number(player.inGameScore).toFixed(1)}` : ''}</em></div>`).join('')}
        </div>
        ${draft.notes ? `<p class="submission-card__notes">${this.escape(draft.notes)}</p>` : ''}
        ${reviewReason}
        ${isAdmin && item.status === 'pending' ? `<button type="button" class="btn btn-secondary" data-open-submission="${this.escape(item.id)}">Qoralamani ochish</button>` : ''}
        ${!isAdmin && item.status === 'rejected' ? `<button type="button" class="btn btn-sm btn-secondary" data-resubmit="${this.escape(item.id)}">Tuzatib qayta yuborish</button>` : ''}
        ${adminControls}
      </article>`;
  }

  bindForm() {
    const form = this.container?.querySelector('#practiceSubmissionForm');
    if (!form) return;
    this.invalidateOcrWork();
    this._imageConversions?.forEach(controller => controller?.abort());
    this.images = [null, null];
    this.imageNames = ['', ''];
    this._imageLoading = [false, false];
    this._imageReadFailed = [false, false];
    this._imageReads = (this._imageReads || [0, 0]).map(version => version + 1);
    this.ocrSource = 'manual';
    this.ocrReviewIssues = [];
    this._detectedBattleId = null;
    this._detectedTeamKills = null;
    this._detectedEnemyKills = null;
    this._mathReport = null;
    this.rowCounter = 0;
    this.addParticipantRow();
    this.formDirty = false;
    this._manualFormEdits = false;
    const markEdit = event => {
      if (event.target.matches('input[type="file"]')) return;
      this.formDirty = true; this._manualFormEdits = true;
      this._formEditVersion = (this._formEditVersion || 0) + 1;
      this.cancelScheduledImageScan();
    };
    form.addEventListener('input', markEdit);
    form.addEventListener('change', markEdit);

    form.querySelector('#addPracticePlayer')?.addEventListener('click', () => {
      const rowCount = form.querySelectorAll('.submission-player-row, .match-guest').length;
      if (rowCount >= 5) return window.showToast?.('Bitta matchga ko‘pi bilan 5 a’zo qo‘shiladi.', 'warning');
      this.formDirty = true;
      this.addParticipantRow();
    });
    form.querySelectorAll('[data-drop-index]').forEach(zone => {
      const index = Number(zone.dataset.dropIndex);
      const input = form.querySelector(`[data-file-index="${index}"]`);
      zone.querySelectorAll('[data-select-index]').forEach(button => {
        button.addEventListener('click', () => input?.click());
      });
      zone.addEventListener('dragover', event => { event.preventDefault(); zone.classList.add('is-dragging'); });
      zone.addEventListener('dragleave', () => zone.classList.remove('is-dragging'));
      zone.addEventListener('drop', event => {
        event.preventDefault();
        zone.classList.remove('is-dragging');
        this.readImages(event.dataTransfer?.files, index);
      });
      input?.addEventListener('change', event => this.readImages(event.target.files, index));
    });
    form.querySelectorAll('[data-remove-index]').forEach(button => {
      button.addEventListener('click', event => {
        event.stopPropagation();
        this.invalidateOcrWork();
        this._imageReads ||= [0, 0];
        this._imageReads[Number(button.dataset.removeIndex)]++;
        this._imageConversions?.[Number(button.dataset.removeIndex)]?.abort();
        if (this._imageLoading) this._imageLoading[Number(button.dataset.removeIndex)] = false;
        if (this._imageReadFailed) this._imageReadFailed[Number(button.dataset.removeIndex)] = false;
        this.images[Number(button.dataset.removeIndex)] = null;
        this.imageNames[Number(button.dataset.removeIndex)] = '';
        this.updateImageSlots();
      });
    });
    form.querySelector('#practiceScanBtn')?.addEventListener('click', () => this.scanImages());
    form.addEventListener('submit', event => this.submitForm(event));

    if (this.pasteHandler) document.removeEventListener('paste', this.pasteHandler);
    this.pasteHandler = event => {
      if (!this.container?.closest('.page-section')?.classList.contains('active')) return;
      const imageItem = [...(event.clipboardData?.items || [])].find(item => item.type.startsWith('image/'));
      const file = imageItem?.getAsFile?.();
      if (!file) return;
      event.preventDefault();
      this.readImage(file, 0);
    };
    document.addEventListener('paste', this.pasteHandler);
  }

  addParticipantRow(values = {}) {
    const rows = this.container?.querySelector('#practicePlayerRows');
    if (!rows) return;
    const index = ++this.rowCounter;
    const players = this.availablePlayers?.() || this.db.getActivePlayers?.() || this.db.getPlayers();
    const heroes = this.heroDb?.getAll?.() || [];
    const roles = ['EXP Laner', 'Jungler', 'Mid Laner', 'Gold Laner', 'Roamer'];
    const row = document.createElement('div');
    row.className = 'submission-player-row';
    row.dataset.rowId = String(index);
    if (values.detectedName) row.dataset.detectedName = values.detectedName;
    row.innerHTML = `
      <div class="submission-player-toolbar">
        <span class="submission-player-row__index">Qatnashchi ${index}</span>
        <button type="button" class="submission-row-remove" aria-label="${index}-qatnashchini olib tashlash"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
      </div>
      <div class="submission-player-fields">
        <label><span>O‘yinchi</span><select class="form-select" data-field="playerId" required><option value="">Tanlang…</option>${players.map(player => `<option value="${this.escape(player.id)}" ${player.id === values.playerId ? 'selected' : ''}>${this.escape(player.name)}${player.realName ? ` (${this.escape(player.realName)})` : ''}</option>`).join('')}</select>${row.dataset.detectedName ? `<small>Rasmda o‘qilgan IGN · ${this.escape(row.dataset.detectedName)}</small>` : ''}</label>
        <label><span>Qahramon</span><input class="form-input" data-field="heroUsed" list="practiceHeroes${index}" value="${this.escape(values.heroUsed || '')}" required><datalist id="practiceHeroes${index}">${heroes.map(hero => `<option value="${this.escape(hero.name)}">${this.escape(hero.role || '')}</option>`).join('')}</datalist></label>
        <label class="submission-player-role"><span>Matchdagi rol <em>ixtiyoriy</em></span><select class="form-select" data-field="rolePlayed"><option value="">Noma’lum</option>${roles.map(role => `<option value="${role}" ${role === values.rolePlayed ? 'selected' : ''}>${role}</option>`).join('')}</select></label>
        <fieldset class="submission-kda">
          <legend>K / D / A</legend>
          <div class="submission-kda__inputs">
            <input class="form-input" data-field="kills" aria-label="Kill" type="number" min="0" max="200" value="${this.escape(values.kills ?? '')}" required>
            <input class="form-input" data-field="deaths" aria-label="Death" type="number" min="0" max="200" value="${this.escape(values.deaths ?? '')}" required>
            <input class="form-input" data-field="assists" aria-label="Assist" type="number" min="0" max="500" value="${this.escape(values.assists ?? '')}" required>
          </div>
        </fieldset>
        <label><span>Baho <em>ixtiyoriy</em></span><input class="form-input" data-field="inGameScore" type="number" min="0" max="20" step="0.1" value="${this.escape(values.inGameScore ?? '')}"></label>
        <label><span>Medal <em>ixtiyoriy</em></span><select class="form-select" data-field="medal"><option value="">Noma’lum</option>${['supreme_mvp', 'mvp', 'supreme', 'gold', 'silver', 'bronze'].map(medal => `<option value="${medal}" ${String(values.medal || '').toLowerCase() === medal ? 'selected' : ''}>${medal.replace('_', ' ').toUpperCase()}</option>`).join('')}</select></label>
      </div>`;
    row.querySelector('.submission-row-remove')?.addEventListener('click', () => {
      if (rows.querySelectorAll('.submission-player-row').length <= 1) {
        return window.showToast?.('Kamida bitta o‘yinchi kerak.', 'warning');
      }
      row.remove();
      this.formDirty = true;
    });
    rows.appendChild(row);
  }

  readImage(file, index) {
    if (!file) return;
    try { window.EclipseImageUpload.validate(file, 16 * 1024 * 1024); }
    catch (error) { return window.showToast?.(error.message, 'warning'); }
    const heic = window.EclipseImageUpload.isHeic(file);
    const replacingPrimary = index === 0 && Boolean(this.images[0] || this._imageLoading?.[0]);
    this._imageConversions ||= [];
    this._imageConversions[index]?.abort();
    this.invalidateOcrWork();
    this._imageReads ||= [0, 0];
    this._imageLoading ||= [false, false];
    this._imageReadFailed ||= [false, false];
    if (replacingPrimary) {
      // A new scoreboard starts a new match. A batch will install its new
      // secondary image next; a pending read from the old match must stay stale.
      this._imageReads[1]++; this._imageLoading[1] = false; this._imageReadFailed[1] = false;
      this._imageConversions[1]?.abort();
      this.images[1] = null; this.imageNames[1] = '';
    }
    this.images[index] = null; this.imageNames[index] = '';
    this._imageLoading[index] = true;
    this._imageReadFailed[index] = false;
    const readId = ++this._imageReads[index];
    const form = this.container?.querySelector('#practiceSubmissionForm');
    this.updateImageSlots();
    this.setScanStage('image');
    if (form) form.querySelector('#practiceScanStatus').textContent = heic ? 'HEIC qurilmangizda JPEG’ga aylantirilmoqda…' : 'Rasm yuklanmoqda…';
    const editVersion = this._formEditVersion || 0;
    const reader = new FileReader();
    reader.onload = event => {
      if (readId !== this._imageReads[index] || !form?.isConnected || this.container?.querySelector('#practiceSubmissionForm') !== form) return;
      let rawData = event.target.result;
      const finish = data => {
        if (readId !== this._imageReads[index] || !form?.isConnected || this.container?.querySelector('#practiceSubmissionForm') !== form) return;
        this._imageLoading[index] = false;
        this.formDirty = true;
        this.images[index] = data;
        this.imageNames[index] = file.name || `${index + 1}-skrinshot`;
        this.updateImageSlots();
        if (!this._manualFormEdits && (this._formEditVersion || 0) === editVersion) this.scheduleImageScan();
        else form.querySelector('#practiceScanStatus').textContent = 'Rasm yuklandi. Kiritgan tuzatishlaringiz saqlandi; yangi rasmni o‘qish uchun “Qayta o‘qish”ni bosing.';
      };
      if (typeof rawData === 'string' && rawData.length > 350000 && window.EclipseImageUpload?.compressScreenshot) {
        window.EclipseImageUpload.compressScreenshot(rawData, { maxWidth: 1920, maxHeight: 1080, quality: 0.85 })
          .then(finish)
          .catch(() => finish(rawData));
      } else {
        finish(rawData);
      }
    };
    reader.onerror = error => {
      if (readId !== this._imageReads[index] || !form?.isConnected || this.container?.querySelector('#practiceSubmissionForm') !== form) return;
      this._imageLoading[index] = false;
      this._imageReadFailed[index] = true;
      this.cancelScheduledImageScan();
      this.setScanStage('image', 'error');
      const message = error?.message || 'Rasm ochilmadi. Qayta tanlang; formadagi ma’lumotlar saqlandi.';
      form.querySelector('#practiceScanStatus').textContent = message;
      window.showToast?.(message, 'warning');
    };
    if (!heic) reader.readAsDataURL(file);
    else {
      const controller = new AbortController(); this._imageConversions[index] = controller;
      window.EclipseImageUpload.toJpeg(file, { signal: controller.signal }).then(jpeg => {
        if (readId === this._imageReads[index] && form?.isConnected && this.container?.querySelector('#practiceSubmissionForm') === form) reader.readAsDataURL(jpeg);
      }).catch(reader.onerror).finally(() => { if (this._imageConversions[index] === controller) this._imageConversions[index] = null; });
    }
  }

  readImages(files, index = 0) {
    const list = [...(files || [])];
    if (list.length > 2) {
      window.showToast?.(`${list.length} ta skrinshot aniqlandi. Multi-match yuklash oynasiga yo‘naltirilmoqda…`, 'info');
      window.EclipseApp?.navigate?.('batch');
      const transferToBatch = () => {
        window.EclipseApp?.batchManager?.loadFiles?.(list);
      };
      if (window.EclipseApp?.batchManager) {
        transferToBatch();
      } else {
        setTimeout(transferToBatch, 60);
      }
      return;
    }
    list.slice(0, 2 - index).forEach((file, offset) => this.readImage(file, index + offset));
  }

  cancelScheduledImageScan() {
    clearTimeout(this._autoScanTimer); this._autoScanTimer = null; this._pendingImageScan = null;
  }

  scheduleImageScan() {
    this.cancelScheduledImageScan();
    if (this._imageLoading?.some(Boolean) || this._imageReadFailed?.some(Boolean) || this._manualFormEdits || !this.images.some(Boolean)) return;
    const form = this.container?.querySelector('#practiceSubmissionForm');
    const pending = { generation: this._ocrGeneration, form, editVersion: this._formEditVersion || 0 };
    this._autoScanTimer = setTimeout(() => {
      this._autoScanTimer = null; this._pendingImageScan = pending; this.runPendingImageScan();
    }, 300);
  }

  runPendingImageScan() {
    if (this.scanning) return;
    const pending = this._pendingImageScan; this._pendingImageScan = null;
    if (!pending || pending.generation !== this._ocrGeneration || this._manualFormEdits || this._imageLoading?.some(Boolean) || this._imageReadFailed?.some(Boolean)
      || pending.editVersion !== (this._formEditVersion || 0) || !pending.form?.isConnected
      || this.container?.querySelector('#practiceSubmissionForm') !== pending.form
      || (pending.form.closest('.page-section') && !pending.form.closest('.page-section').classList.contains('active'))) return;
    this.scanImages({ automatic: true });
  }

  updateImageSlots() {
    this.container?.querySelectorAll('[data-drop-index]').forEach(zone => {
      const index = Number(zone.dataset.dropIndex);
      const preview = zone.querySelector('.submission-dropzone__preview');
      const empty = zone.querySelector('.submission-dropzone__empty');
      const img = preview?.querySelector('img');
      const label = preview?.querySelector('small');
      const input = zone.querySelector('input[type="file"]');
      const hasImage = Boolean(this.images[index]);
      zone.classList.toggle('has-image', hasImage);
      if (preview) preview.hidden = !hasImage;
      if (empty) empty.hidden = hasImage;
      if (img) {
        img.src = hasImage ? this.images[index] : '';
        img.alt = '';
      }
      if (label) label.textContent = this.imageNames[index];
      if (!hasImage && input) input.value = '';
    });
    const button = this.container?.querySelector('#practiceScanBtn');
    if (button) button.disabled = !this.images.some(Boolean);
  }

  invalidateOcrWork() {
    this._scanQuality = null;
    this.cancelScheduledImageScan();
    this.setScanStage('');
    this.setScanDetailsOpen?.(true);
    this.container?.querySelector('[data-scan-summary]')?.remove();
    const status = this.container?.querySelector('#practiceScanStatus');
    if (status) status.textContent = '';
    this._ocrGeneration = (this._ocrGeneration || 0) + 1;
    this._ocrController?.abort();
    this._ocrController = null;
    this.ocrMeta = null;
    this.container?.querySelector('[data-ocr-meta]')?.remove();
    this.container?.querySelectorAll('[data-row-evidence]').forEach(panel => { panel.hidden = true; panel.replaceChildren(); });
    this.container?.querySelectorAll('.submission-player-row').forEach(row => {
      row._cropGeneration = (row._cropGeneration || 0) + 1;
      row._matchGeneration = (row._matchGeneration || 0) + 1;
      row._portraitCrop = null;
      row.querySelector('[data-portrait-tools] > canvas')?.remove();
      row.querySelector('[data-hero-candidates]')?.remove();
      row.querySelector('[data-crop-editor]')?.remove();
      const rescan = row.querySelector('[data-rescan-hero]');
      if (rescan) { rescan.hidden = true; rescan.disabled = false; }
    });
  }

  isOcrContextCurrent(context) {
    return context.generation === this._ocrGeneration && !context.signal.aborted && context.form.isConnected
      && this.container === context.container && this.container.querySelector('#practiceSubmissionForm') === context.form
      && context.slots.every((source, index) => this.images[index] === source)
      && (!context.page || context.page.classList.contains('active'));
  }

  renderOcrMeta(status, meta) {
    status?.querySelector('[data-ocr-meta]')?.remove();
    if (!status || !meta || typeof meta !== 'object') return;
    const text = value => typeof value === 'string' ? value.slice(0, 120) : Number.isFinite(value) ? String(value) : '—';
    const elapsed = value => Number.isFinite(value) && value >= 0 ? `${(value / 1000).toFixed(1)}s` : '—';
    const attempts = (Array.isArray(meta.attempts) ? meta.attempts.slice(0, 3) : []).map(attempt => `${text(attempt.model)}: ${text(attempt.status)} (${elapsed(attempt.durationMs)})`).join(' → ');
    const line = document.createElement('details'); line.dataset.ocrMeta = '';
    const summary = document.createElement('summary'); summary.textContent = 'AI texnik tafsilotlari';
    const info = document.createElement('small');
    info.textContent = `Model: ${text(meta.model)} · Versiya: ${text(meta.modelVersion)} · ${elapsed(meta.durationMs)}${attempts ? ` · Urinishlar: ${attempts}` : ''}`;
    line.append(summary, info);
    status.append(line);
  }

  setScanStage(stage, state = 'working') {
    this._scanStage = stage;
    const list = this.container?.querySelector('.submission-scan-steps'); if (!list) return;
    const steps = [['image', 'Rasm tayyorlash'], ['read', 'AI o‘qishi'], ['heroes', 'Hero tekshiruvi'], ['ready', state === 'review' ? 'Tekshirish kerak' : 'Natija tayyor']];
    const active = steps.findIndex(([key]) => key === stage);
    list.hidden = active < 0; list.dataset.state = state;
    list.innerHTML = steps.map(([key, label], index) => `<li ${index === active ? 'aria-current="step"' : ''} class="${index < active || state === 'done' ? 'is-complete' : ''}">${index + 1}. ${label}${index === active && state === 'error' ? ' · to‘xtadi' : ''}</li>`).join('');
  }

  async scanImages() {
    const button = this.container?.querySelector('#practiceScanBtn');
    const status = this.container?.querySelector('#practiceScanStatus');
    const images = this.images.filter(Boolean);
    if (!images.length) return;
    this.invalidateOcrWork();
    const controller = this._ocrController = new AbortController();
    const form = this.container?.querySelector('#practiceSubmissionForm');
    if (!form) return;
    const quality = typeof this.rawDraft === 'function' && globalThis.crypto?.randomUUID
      ? { id: crypto.randomUUID(), generation: this._ocrGeneration, started: performance.now(), outcome: 'cancelled' } : null;
    const page = form.closest('.page-section');
    const context = { generation: this._ocrGeneration, form, container: this.container, slots: [...this.images], images, signal: controller.signal, page: page?.classList.contains('active') ? page : null };
    const current = () => this.isOcrContextCurrent(context);
    // Reference preparation is cached by the matcher and can run alongside OCR.
    try {
      if (!this.portraitMatcher && window.HeroPortraitMatcher) this.portraitMatcher = new window.HeroPortraitMatcher(this.auth);
      Promise.resolve(this.portraitMatcher?.prepare()).catch(() => {});
    } catch (_) { /* A missing catalog must not stop numeric extraction. */ }
    let awaitingProvider = true;
    const preserveEdit = () => {
      if (quality && !awaitingProvider && current()) quality.hadMidScanEdit = true;
      if (!awaitingProvider || !current()) return;
      controller.abort();
      this.setScanStage('read', 'error');
      if (status) status.textContent = 'Forma o‘zgartirildi. AI javobi qo‘llanmadi; kiritgan ma’lumotlaringiz saqlandi.';
    };
    form.addEventListener('input', preserveEdit);
    form.addEventListener('change', preserveEdit);
    // Abort on navigation even if the user returns before the provider finishes.
    const navigation = context.page && typeof MutationObserver !== 'undefined' ? new MutationObserver(() => {
      if (!context.page.classList.contains('active')) controller.abort();
    }) : null;
    navigation?.observe(context.page, { attributes: true, attributeFilter: ['class'] });
    if (button) {
      button.disabled = true;
      button.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> AI o‘qimoqda…';
    }
    this.setScanStage('image');
    if (status) status.textContent = 'Rasm AI uchun tayyorlanmoqda…';
    try {
      const token = this.auth.getAccessToken();
      let detailImage;
      try { if (window.EclipseScanDetails?.create) detailImage = await window.EclipseScanDetails.create(images, { signal: controller.signal }); }
      catch (error) { if (error?.name === 'AbortError') throw error; }
      if (!current()) return;
      this.setScanStage('read');
      if (status) status.textContent = 'AI raqamlarni o‘qimoqda. Bu bir daqiqagacha davom etishi mumkin.';
      // Har safar skan qilishdan oldin live websitedagi eng so'nggi rosterni yangilab olamiz
      if (this.cloudSync && typeof this.cloudSync.syncDown === 'function') {
        try { await this.cloudSync.syncDown(); } catch (_) {}
      }
      const response = await fetch('/api/ocr', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          mode: 'smart',
          purpose: 'practice_submission',
          images,
          ...(detailImage ? { detailImage } : {}),
          rosterPlayers: (this.availablePlayers?.() || this.db.getActivePlayers?.() || this.db.getPlayers()).filter(player => player.active !== false).map(player => ({
            id: player.id,
            name: player.name,
            aliases: player.aliases || [],
            role: player.primaryRole || ''
          })),
          heroList: (this.heroDb?.getAll?.() || []).map(hero => ({ id: hero.id, name: hero.name, role: hero.role }))
        })
      });
      const payload = await response.json().catch(() => ({}));
      awaitingProvider = false;
      if (!current()) return;
      this.ocrMeta = payload.ocrMeta || null;
      if (!response.ok || !payload.data) {
        const error = new Error(payload.error || 'AI skan bajarilmadi');
        error.retryable = payload.retryable !== false;
        throw error;
      }
      this.ocrSource = 'ocr';
      this.ocrReviewIssues = Array.isArray(payload.data.reviewIssues) ? payload.data.reviewIssues : [];
      this.setScanStage('heroes');
      if (status) status.textContent = 'Raqamlar o‘qildi. Original hero ikonkalari shu qurilmada tekshirilmoqda…';
      this.renderOcrMeta(status, this.ocrMeta);
      await this.applyOcrData(payload.data, context);
      if (!current()) return;
      const ready = this.refreshScanSummary?.({ collapse: true });
      if (quality) {
        quality.outcome = ready ? 'ready' : 'review';
        quality.baseline = quality.hadMidScanEdit ? null : window.SubmissionManager.scanSnapshot(this.rawDraft());
        this._scanQuality = quality;
      }
      this.setScanStage('ready', ready ? 'done' : 'review');
      if (status) {
        let mathBadge = '';
        if (this._mathReport?.teamKills !== null && this._mathReport?.teamKills !== undefined && this._mathReport?.allKillsSum !== null && this._mathReport?.allKillsSum !== undefined) {
          if (this._mathReport.valid) {
            mathBadge = ` <span class="badge" style="background:rgba(16,185,129,0.15);color:#10b981;font-weight:600;padding:2px 8px;border-radius:6px;display:inline-flex;align-items:center;gap:4px;margin-left:6px;"><i class="fa-solid fa-check-double"></i> Matematik tasdiqlangan: ${this._mathReport.allKillsSum}/${this._mathReport.teamKills} kill</span>`;
          } else {
            mathBadge = ` <span class="badge" style="background:rgba(245,158,11,0.15);color:#f59e0b;font-weight:600;padding:2px 8px;border-radius:6px;display:inline-flex;align-items:center;gap:4px;margin-left:6px;"><i class="fa-solid fa-triangle-exclamation"></i> Killlar yig‘indisi (${this._mathReport.allKillsSum}) match hisobiga (${this._mathReport.teamKills}) mos kelmadi</span>`;
          }
        }
        status.innerHTML = ready
          ? `<span class="is-success"><i class="fa-solid fa-circle-check"></i> Yuborishga tayyor. Faqat kerak bo‘lsa tahrirlang.${this.ocrExcludedRows ? ` ${this.ocrExcludedRows} ta guest yoki aniqlanmagan qator olinmadi.` : ''}${mathBadge}</span>`
          : `<span class="is-error"><i class="fa-solid fa-triangle-exclamation"></i> O‘qish tugadi. Aniqlanmagan majburiy maydonlar ochiq: tiniqroq skrinshot yuklang yoki yetishmagan ma’lumotni kiriting.${mathBadge}</span>`;
      }
      this.renderOcrMeta(status, this.ocrMeta);
    } catch (error) {
      if (!current()) return;
      if (quality) quality.outcome = 'error';
      this.setScanStage(this._scanStage || 'read', 'error');
      if (status) {
        status.innerHTML = `<span class="is-error"><i class="fa-solid fa-triangle-exclamation"></i> ${this.escape(error.message)}</span><p>Rasmlar va kiritgan ma’lumotlaringiz shu sahifada saqlandi.</p>${error.retryable === false ? '' : '<button type="button" class="btn btn-secondary" data-scan-retry>Qayta urinish</button>'}`;
        const retry = status.querySelector('[data-scan-retry]');
        if (retry) retry.onclick = () => this.scanImages();
      }
      this.renderOcrMeta(status, this.ocrMeta);
      window.showToast?.(error.message, 'error');
    } finally {
      if (quality) { quality.elapsedMs = Math.min(600000, Math.max(0, Math.round(performance.now() - quality.started))); this.reportScanQuality(quality); }
      awaitingProvider = false;
      form.removeEventListener('input', preserveEdit);
      form.removeEventListener('change', preserveEdit);
      navigation?.disconnect();
      if (this._ocrController === controller) this._ocrController = null;
      if (context.generation === this._ocrGeneration && button?.isConnected && this.container?.querySelector('#practiceSubmissionForm') === form) {
        button.disabled = !this.images.some(Boolean);
        button.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i> Qayta o‘qish';
      }
    }
  }

  applyOcrData(data, corrections = new Map()) {
    const form = this.container?.querySelector('#practiceSubmissionForm');
    const rows = form?.querySelector('#practicePlayerRows');
    if (!form || !rows) return;
    const roster = (this.availablePlayers?.() || this.db.getActivePlayers?.() || this.db.getPlayers()).filter(player => player.active !== false);
    const roles = ['EXP Laner', 'Jungler', 'Mid Laner', 'Gold Laner', 'Roamer'];
    // Only the server decides which rows have a reliable roster identity.
    const detected = (Array.isArray(data.players) ? data.players.slice(0, 5) : [])
      .filter(player => corrections.has(player.sourceRow) || player.identityReviewRequired === true || roster.some(item => item.id === player.matchedPlayerId));
    if (!detected.length) throw new Error('Eclipse a’zosi ishonchli aniqlanmadi. O‘yinchini tanlab, ma’lumotni qo‘lda kiriting.');
    this.formDirty = true;
    this._manualFormEdits = false;
    this.ocrExcludedRows = (data.players?.length || 0) - detected.length;
    rows.innerHTML = '';
    this.rowCounter = 0;
    const used = new Set();
    const correctedIds = new Set([...corrections.values()].filter(row => row.identityManual).map(row => row.playerId).filter(Boolean));
    (detected.length ? detected : [{}]).forEach(player => {
      const correction = corrections.get(player.sourceRow);
      if (correction?.guestId) return;
      let playerId = roster.some(item => item.id === player.matchedPlayerId) ? player.matchedPlayerId : '';
      if (correction?.identityManual) playerId = correction.playerId;
      else if (correctedIds.has(playerId)) playerId = '';
      if (playerId && used.has(playerId)) return;
      if (playerId) used.add(playerId);
      const detectedRole = roles.includes(player.rolePlayed) ? player.rolePlayed : '';
      const resolvedHero = this.heroDb?.resolve?.(player.heroUsed);
      this.addParticipantRow({
        ...player,
        playerId,
        heroUsed: correction?.heroSource === 'manual' ? correction.heroUsed : player.heroSource === 'portrait' && resolvedHero ? resolvedHero.name : '',
        heroSource: correction?.heroSource === 'manual' ? 'manual' : player.heroSource === 'portrait' && resolvedHero ? 'portrait' : 'ocr',
        identityManual: correction?.identityManual,
        portraitBox: null,
        reviewRow: true,
        rolePlayed: detectedRole,
        roleSource: detectedRole ? 'ocr' : 'unknown',
        medalSource: 'ocr',
        kills: player.kills,
        deaths: player.deaths,
        assists: player.assists,
        inGameScore: player.inGameScore,
        medal: player.medal
      });
    });
    form.querySelectorAll('input[name="practice-result"]').forEach(input => { input.checked = input.value === data.result; });
    if (data.matchType) form.querySelector('#practiceMatchType').value = data.matchType;
    form.querySelector('#practiceDuration').value = data.durationFormatted || data.duration || '';
    if (data.battleId) {
      this._detectedBattleId = data.battleId;
      const existing = (this.db.getMatches?.() || []).find(m => m.sourceBattleId && m.sourceBattleId === data.battleId);
      if (existing) {
        window.showToast?.(`Diqqat: Ushbu match (Battle ID: ${data.battleId}) bazada mavjud!`, 'warning');
      }
    }
    this._detectedTeamKills = Number.isInteger(data.teamKills) ? data.teamKills : null;
    this._detectedEnemyKills = Number.isInteger(data.enemyKills) ? data.enemyKills : null;
    const allParsedKills = Array.isArray(data.players)
      ? data.players.filter(p => Number.isInteger(p.kills)).map(p => p.kills)
      : [];
    const allKillsSum = allParsedKills.length === 5 ? allParsedKills.reduce((s, k) => s + k, 0) : null;
    const eclipseKillsSum = detected.reduce((sum, player) => sum + (used.has(player.matchedPlayerId) && Number.isInteger(player.kills) ? player.kills : 0), 0);
    this._mathReport = {
      teamKills: this._detectedTeamKills,
      enemyKills: this._detectedEnemyKills,
      allKillsSum,
      eclipseKillsSum,
      valid: this._detectedTeamKills !== null && allKillsSum === this._detectedTeamKills
    };
    const firstMapped = detected.find(player => used.has(player.matchedPlayerId))?.matchedPlayerId;
    if (this.isCaptainEntry()) form.querySelector('#practiceSubmitter').value = 'admin';
    else if (firstMapped) form.querySelector('#practiceSubmitter').value = firstMapped;
  }

  formValue(row, field) {
    return row.querySelector(`[data-field="${field}"]`)?.value?.trim?.() ?? '';
  }

  collectDraft() {
    const form = this.container?.querySelector('#practiceSubmissionForm');
    if (!form) throw new Error('Forma topilmadi');
    const rows = [...form.querySelectorAll('.submission-player-row')];
    const playerStats = rows.map(row => {
      const enteredHero = this.formValue(row, 'heroUsed');
      const canonicalHero = this.heroDb?.resolve?.(enteredHero) || null;
      return {
        playerId: this.formValue(row, 'playerId'),
        heroId: canonicalHero?.id || null,
        heroNameSnapshot: canonicalHero?.name || enteredHero,
        heroUsed: canonicalHero?.name || enteredHero,
        heroResolution: canonicalHero?.id ? 'canonical' : enteredHero ? 'legacy_name' : 'unresolved',
        rolePlayed: this.formValue(row, 'rolePlayed'),
        roleSource: row.dataset.roleSource || 'unknown',
        kills: this.formValue(row, 'kills'),
        deaths: this.formValue(row, 'deaths'),
        assists: this.formValue(row, 'assists'),
        inGameScore: this.formValue(row, 'inGameScore') || null,
        medal: this.formValue(row, 'medal') || null
      };
    });
    const claimedPlayerId = this.isCaptainEntry() ? 'admin' : form.querySelector('#practiceSubmitter')?.value || '';
    const result = form.querySelector('input[name="practice-result"]:checked')?.value || '';
    if (!claimedPlayerId) throw new Error('Kim yuborayotganini tanlang.');
    if (!result) throw new Error('Match natijasini W yoki L qilib tanlang.');
    if (playerStats.some(stat => !stat.playerId || !stat.heroUsed || stat.kills === '' || stat.deaths === '' || stat.assists === '')) {
      throw new Error('Har bir o‘yinchi uchun roster, qahramon va K/D/A ni to‘ldiring.');
    }
    if (!(this.auth.isAdmin() && (claimedPlayerId === 'admin' || claimedPlayerId === 'telegram' && this.editingSubmission?.telegram)) && !playerStats.some(stat => stat.playerId === claimedPlayerId)) {
      throw new Error('Yuboruvchi qatnashchilar ichida bo‘lishi kerak.');
    }
    if (new Set(playerStats.map(stat => stat.playerId)).size !== playerStats.length) {
      throw new Error('Bir roster o‘yinchisini ikki marta tanlab bo‘lmaydi.');
    }
    return {
      claimedPlayerId,
      source: this.ocrSource,
      reviewIssues: this.ocrReviewIssues,
      draft: {
        claimedPlayerId,
        date: form.querySelector('#practiceDate')?.value || '',
        matchType: form.querySelector('#practiceMatchType')?.value || '',
        result,
        durationFormatted: form.querySelector('#practiceDuration')?.value.trim() || null,
        notes: form.querySelector('#practiceNotes')?.value.trim() || '',
        sourceBattleId: this._detectedBattleId || null,
        teamKills: this._detectedTeamKills ?? null,
        enemyKills: this._detectedEnemyKills ?? null,
        mathVerified: this._mathReport?.valid || false,
        playerStats
      }
    };
  }

  async saveRequest(method, body) {
    const signature = JSON.stringify([method, body]);
    const key = this.draftKey && !this.container?.classList.contains('batch-worker')
      ? `eclipse_pending_save_${this.draftKey()}` : null;
    let pending = this.pendingSave;
    try { if (key) pending ||= JSON.parse(sessionStorage.getItem(key) || 'null'); } catch { /* Keep the in-memory receipt. */ }
    if (pending?.signature !== signature) {
      pending = { signature, id: window.crypto?.randomUUID?.() || `submit_${Date.now()}_${Math.random().toString(36).slice(2)}` };
    }
    this.pendingSave = pending;
    this.persistPendingSave?.();
    try { if (key) sessionStorage.setItem(key, JSON.stringify(pending)); } catch { /* Keep the in-memory receipt. */ }
    let result;
    try {
      result = await this.request(method, { ...body, idempotencyKey: pending.id });
      if (!result?.match && !result?.submission) throw new SyntaxError('Save response contained no record');
    }
    catch (error) {
      if (['TimeoutError', 'TypeError', 'SyntaxError'].includes(error.name)) {
        throw new Error('Saqlash tasdig‘i kelmadi. Qoralama saqlandi. Shu yozuvni qayta yuborib holatini tekshiring.', { cause: error });
      }
      throw error;
    }
    if (this.pendingSave === pending) {
      this.pendingSave = null;
      try { if (key) sessionStorage.removeItem(key); } catch { /* The server can still replay the receipt. */ }
    }
    return result;
  }

  refreshSavedMatches() {
    if (!this.cloudSync?.getStatus?.().pending) void this.cloudSync?.syncDown?.();
  }

  async submitForm(event) {
    event.preventDefault();
    const button = this.container?.querySelector('#practiceSubmitBtn');
    const errorBox = this.container?.querySelector('#practiceFormError');
    try {
      if (errorBox) errorBox.hidden = true;
      const submission = this.collectDraft();
      if (button) {
        button.disabled = true;
        button.innerHTML = this.auth.isAdmin()
          ? '<i class="fa-solid fa-spinner fa-spin"></i> Jamoa lideri (IGL) nomidan saqlanmoqda…'
          : '<i class="fa-solid fa-spinner fa-spin"></i> Yuborilmoqda…';
      }
      const payload = await this.saveRequest(this.editingMatch || this.editingSubmission ? 'PATCH' : 'POST', {
        ...submission,
        ...(this.editingMatch ? { action: 'edit_match', id: this.editingMatch.id, expectedUpdatedAt: this.editingMatch.updatedAt,
          resolveReview: this.container.querySelector('#resolveMatchReview')?.checked === true }
          : this.editingSubmission ? { action: this.editingSubmission.saveForMerge ? 'correct_draft' : 'correct_approve', id: this.editingSubmission.id, expectedUpdatedAt: this.editingSubmission.updatedAt }
          : this.auth.isAdmin() ? { action: 'save' } : {})
      });
      if (payload.match) this.upsertApprovedMatch(payload.match);
      this.clearSavedDraft?.();
      this.editingSubmission = null;
      this.editingMatch = null;
      const held = payload.match && (payload.match.needsReview === true || payload.match.validForAnalytics === false
        || payload.match.verificationStatus === 'needs_review' || payload.match.dataIssues?.length || payload.match.status === 'draft');
      window.showToast?.(payload.match ? held ? 'Match saqlandi. Hali statistikaga kiritilmadi.' : 'Match saqlandi va statistikaga qo‘shildi.' : payload.submission?.quality?.possibleMatchIds?.length ? 'Qoralama saqlandi. Mavjud match bilan solishtiring.' : 'Qoralama kapitan navbatiga saqlandi.', 'success');
      if (payload.match) this.refreshSavedMatches();
      if (button?.isConnected) button.disabled = false;
      this.filter = 'pending';
      await this.render(this.container.id, null, this.linkedSubmissionId);
    } catch (error) {
      if (errorBox) {
        errorBox.textContent = error.message;
        errorBox.hidden = false;
        errorBox.focus?.();
      }
      window.showToast?.(error.message, 'error');
    } finally {
      if (button?.isConnected) {
        button.disabled = false;
        button.innerHTML = this.auth.isAdmin()
          ? 'Matchni saqlash'
          : '<i class="fa-solid fa-paper-plane"></i> Captain navbatiga yuborish';
      }
    }
  }

  bindInbox() {
    this.container?.querySelectorAll('[data-submission-filter]').forEach(button => {
      button.addEventListener('click', () => {
        this.filter = button.dataset.submissionFilter;
        this.container.querySelectorAll('[data-submission-filter]').forEach(item => {
          const active = item === button;
          item.classList.toggle('active', active);
          item.setAttribute('aria-pressed', String(active));
        });
        const list = this.container.querySelector('#submissionList');
        if (list) list.innerHTML = this.listMarkup();
        this.bindAdminActions();
      });
    });
    this.bindAdminActions();
  }

  bindAdminActions() {
    this.container?.querySelectorAll('[data-open-submission]').forEach(button => {
      button.onclick = () => window.EclipseApp.navigate('submissions', { submissionId: button.dataset.openSubmission });
    });
    this.container?.querySelectorAll('[data-resubmit]').forEach(button => {
      button.addEventListener('click', () => this.prefillRejected(button.dataset.resubmit));
    });
    if (!this.auth.isAdmin()) return;
    this.container?.querySelectorAll('.submission-admin-controls').forEach(controls => {
      const id = controls.dataset.submissionId;
      controls.querySelector('[data-action="approve"]')?.addEventListener('click', event => this.reviewSubmission(event.currentTarget, id, 'approve'));
      controls.querySelector('[data-action="reject"]')?.addEventListener('click', event => {
        const reason = controls.querySelector('[data-reject-reason]')?.value.trim() || '';
        if (!reason) {
          const field = controls.querySelector('[data-reject-reason]');
          field?.focus();
          return window.showToast?.('Rad etish sababini yozing.', 'warning');
        }
        this.reviewSubmission(event.currentTarget, id, 'reject', reason);
      });
      controls.querySelector('[data-action="delete"]')?.addEventListener('click', event => {
        const button = event.currentTarget;
        if (button.dataset.confirming !== 'true') {
          button.dataset.confirming = 'true';
          button.innerHTML = '<i class="fa-solid fa-check"></i>';
          button.setAttribute('aria-label', 'O‘chirishni tasdiqlash');
          setTimeout(() => {
            if (!button.isConnected) return;
            delete button.dataset.confirming;
            button.innerHTML = '<i class="fa-solid fa-trash"></i>';
            button.setAttribute('aria-label', 'Submission yozuvini o‘chirish');
          }, 4000);
          return;
        }
        this.deleteSubmission(button, id);
      });
    });
  }

  prefillRejected(id) {
    if (this.auth.isAdmin()) return;
    const item = this.data.submissions.find(record => record.id === id && record.status === 'rejected');
    const form = this.container?.querySelector('#practiceSubmissionForm');
    if (!item || !form) return;
    if (this.formDirty && !window.confirm('Yozayotgan formangiz o‘rniga rad etilgan matchni yuklaysizmi?')) return;
    const draft = item.draft;
    form.querySelector('#practicePlayerRows').innerHTML = '';
    this.rowCounter = 0;
    draft.playerStats.forEach(row => this.addParticipantRow(row));
    for (const [selector, value] of Object.entries({ '#practiceSubmitter': draft.claimedPlayerId || item.submitter?.claimedPlayerId,
      '#practiceDate': draft.date, '#practiceMatchType': draft.matchType, '#practiceDuration': draft.durationFormatted, '#practiceNotes': draft.notes })) {
      form.querySelector(selector).value = value || '';
    }
    form.querySelectorAll('input[name="practice-result"]').forEach(input => { input.checked = input.value === draft.result; });
    this.images = [null, null];
    this.imageNames = ['', ''];
    this.updateImageSlots();
    this.ocrSource = 'manual';
    this.ocrReviewIssues = [];
    this.formDirty = true;
    const status = form.querySelector('#practiceScanStatus');
    if (status) status.textContent = '';
    const error = form.querySelector('#practiceFormError');
    if (error) error.hidden = true;
    form.scrollIntoView({ block: 'start' });
    form.querySelector('#practiceNotes').focus({ preventScroll: true });
    window.showToast?.('Match formaga olindi. Tuzatib, qayta yuboring; tasdiqsiz statistikaga kirmaydi.', 'info');
  }

  async reviewSubmission(button, id, action, reason = '', extra = {}) {
    button.disabled = true;
    const old = button.innerHTML;
    button.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Kuting';
    try {
      const payload = await this.request('PATCH', { id, action, reason, ...extra });
      if (action === 'approve' || action === 'link_existing') {
        this.upsertApprovedMatch(payload.match);
        this.refreshSavedMatches();
      }
      window.showToast?.(action === 'link_existing' ? 'Mavjud matchga bog‘landi. Raqamlar almashtirilmadi.' : action === 'approve' ? 'Match tasdiqlandi va statistikaga qo‘shildi.' : 'Submission rad etildi.', action === 'reject' ? 'info' : 'success');
      await this.render(this.container.id);
    } catch (error) {
      window.showToast?.(error.message, 'error');
      if (button.isConnected) {
        button.disabled = false;
        button.innerHTML = old;
      }
    }
  }

  upsertApprovedMatch(match) {
    if (!match?.id || !this.db?.getMatches || !this.db?.saveMatches) return false;
    // An API acknowledgement must not replace a locally pending version.
    // The next cloud merge reconciles the full remote snapshot explicitly.
    if (this.cloudSync?.getStatus?.().pending) return false;
    const matches = this.db.getMatches();
    const index = matches.findIndex(item => item.id === match.id);
    if (index >= 0) {
      matches[index] = { ...matches[index], ...match, id: match.id };
    } else {
      matches.push(match);
    }
    try {
      this.db.saveMatches(matches);
      return true;
    } catch {
      window.showToast?.('Jonli yozuv saqlandi. Brauzerdagi nusxani yangilab bo‘lmadi.', 'warning');
      return false;
    }
  }

  async deleteSubmission(button, id) {
    button.disabled = true;
    try {
      await this.request('DELETE', { id });
      window.showToast?.('Submission yozuvi o‘chirildi. Tasdiqlangan match bo‘lsa, u Matchlar ichida qoladi.', 'info');
      await this.render(this.container.id);
    } catch (error) {
      window.showToast?.(error.message, 'error');
      if (button.isConnected) button.disabled = false;
    }
  }

  updatePendingBadge(counts = this.data.counts) {
    const badge = document.getElementById('submissionPendingBadge');
    if (!badge) return;
    const pending = Number(counts?.pending) || 0;
    badge.textContent = String(pending);
    badge.hidden = pending === 0;
    badge.setAttribute('aria-label', `${pending} ta kutilayotgan qoralama`);
  }
};
