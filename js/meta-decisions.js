(() => {
  const Base = window.MlbbDataManager, model = window.EclipseMetaDecisions;
  const quality = { stable: 'Barqaror kuzatuv', provisional: 'Dastlabki', borderline: 'Chegarada', stale: 'Eskirgan', unrated: 'Baholanmagan' };
  window.MlbbDataManager = class MetaDecisionsManager extends Base {
    constructor(...args) {
      super(...args);
      this.draftState = { allies: [], enemies: [], bans: [], lane: '', poolOnly: false };
      this.impactId = 0; this.impactWatchOnly = false; this.moverMetric = 'winPp';
    }
    extraViews() { return [...super.extraViews(), ['impact', 'fa-bolt', 'Patch Impact'], ['draft', 'fa-chess', 'Draft yordamchisi'], ['movers', 'fa-arrow-trend-up', 'Meta Movers']]; }
    statsMarkup(row) { return super.statsMarkup(row) + (row?.quality ? `<p class="meta-quality">${this.escape(quality[row.quality.status] || 'Dastlabki')} · match soni noma’lum</p>` : ''); }
    renderState(errors = this.sourceErrors || []) {
      const focused = document.activeElement;
      const navigation = ['data-meta-view', 'data-tier-view', 'data-meta-rank', 'data-compact-lane'].find(name => focused?.hasAttribute(name));
      const navigationValue = navigation && focused.getAttribute(navigation);
      const expanded = ['meta-workspace-info', 'meta-workspace-about', 'meta-health-details'].filter(name => this.container?.querySelector(`.${name}`)?.open);
      const control = ['data-decision-view', 'data-impact-patch', 'data-impact-watch', 'data-mover-metric', 'data-draft-lane', 'data-draft-pool', 'data-draft-add'].find(name => focused?.hasAttribute(name));
      const group = focused?.getAttribute('data-draft-add');
      super.renderState(errors);
      const tabs = [...(this.container?.querySelectorAll('[data-meta-view]') || [])];
      this.container?.querySelector('.meta-lab-commandbar')?.insertAdjacentHTML('afterbegin', `<label class="meta-mobile-navigation">Meta Lab bo‘limi<select data-decision-view>${tabs.map(tab => `<option value="${this.escape(tab.dataset.metaView)}" ${this.currentView === tab.dataset.metaView ? 'selected' : ''}>${this.escape(tab.textContent)}</option>`).join('')}</select></label>`);
      this.container?.querySelector('[data-decision-view]')?.addEventListener('change', event => { this.currentView = event.target.value; this.renderState(); });
      this.compactWorkspace();
      expanded.forEach(name => { const disclosure = this.container?.querySelector(`.${name}`); if (disclosure) disclosure.open = true; });
      if (navigation) {
        const target = [...(this.container?.querySelectorAll(`[${navigation}]`) || [])].find(node => node.getAttribute(navigation) === navigationValue);
        (target?.closest('.meta-tools-menu')?.querySelector('summary') || target)?.focus({ preventScroll: true });
      }
      if (control) this.container?.querySelector(control === 'data-draft-add' && ['allies', 'enemies', 'bans'].includes(group) ? `[data-draft-add="${group}"]` : `[${control}]`)?.focus({ preventScroll: true });
    }
    compactWorkspace() {
      const root = this.container, view = root?.querySelector('.meta-lab-view');
      const bar = root?.querySelector('.meta-lab-commandbar');
      if (!view || !bar) return;
      root.classList.add('meta-qol');
      const element = (tag, className) => { const node = document.createElement(tag); node.className = className; return node; };
      // Move existing nodes, rather than cloning controls or rebinding actions.
      const panel = element('div', 'meta-workspace'); panel.setAttribute('role', 'region'); panel.setAttribute('aria-label', 'Meta Lab boshqaruvi');
      const board = this.currentView === 'tier' && view.querySelector('.solar-tier-board, .meta-tier-console');
      (board || view).prepend(panel); panel.append(bar);
      const tabs = bar.querySelector('.meta-lab-tabs'), extras = [...tabs.querySelectorAll('[data-meta-view]')].slice(3);
      const more = element('details', 'meta-tools-menu'), summary = document.createElement('summary');
      summary.textContent = extras.find(tab => tab.dataset.metaView === this.currentView)?.textContent.trim() || 'Boshqa vositalar';
      const menu = element('div', 'meta-tools-menu__items'); menu.append(...extras); more.append(summary, menu); tabs.append(more);
      more.addEventListener('keydown', event => { if (event.key === 'Escape') { more.open = false; summary.focus(); event.stopPropagation(); } });
      more.addEventListener('focusout', event => { if (event.relatedTarget && !more.contains(event.relatedTarget)) more.open = false; });
      const share = root.querySelector('.meta-share-bar');
      const actions = element('div', 'meta-workspace-actions');
      const shareButton = share?.querySelector('button');
      if (shareButton) { shareButton.innerHTML = '<i class="fa-solid fa-link" aria-hidden="true"></i> Ulashish'; actions.append(shareButton); }
      const shareUrl = share?.querySelector('[data-meta-share-url]');
      share?.remove();
      if (board) {
        const heading = board.querySelector(':scope > header');
        const titleRow = element('div', 'meta-workspace-heading');
        const details = element('details', 'meta-workspace-info'), infoSummary = document.createElement('summary');
        infoSummary.textContent = 'Eclipse tajribaviy bahosi · Qanday hisoblanadi?'; details.append(infoSummary);
        if (board.classList.contains('solar-tier-board')) {
          const paragraphs = [...heading.querySelectorAll(':scope > p:not(.section-eyebrow)')];
          paragraphs.slice(1).forEach(p => details.append(p));
          const note = heading.querySelector(':scope > small'); if (note) details.append(note);
        } else {
          const intro = heading.querySelector('div > p:last-child'); if (intro) details.append(intro);
        }
        const rank = view.querySelector('.meta-rank-picker'), toolbar = view.querySelector('.tier-view-toolbar');
        const filters = view.querySelector('.meta-tier-tools'), legend = view.querySelector('.meta-tier-legend');
        const laneFilter = view.querySelector('.meta-lane-filter');
        const exportButton = toolbar?.querySelector('[data-tier-export]');
        if (exportButton) { exportButton.textContent = 'PNG yuklash'; exportButton.title = 'Tanlangan rankdagi barcha qahramonlar — qidiruv va tier filtri PNGga ta’sir qilmaydi'; actions.prepend(exportButton); }
        const cancel = toolbar?.querySelector('[data-tier-export-cancel]'); if (cancel) actions.append(cancel);
        const highlight = toolbar?.querySelector('[data-tier-highlight-movements]');
        if (heading) { titleRow.append(heading, actions); panel.append(titleRow); }
        const controls = element('div', 'meta-workspace-controls');
        if (rank) controls.append(rank);
        const mode = toolbar?.querySelector('[role="group"]'); if (mode) controls.append(mode);
        toolbar?.remove(); panel.append(controls);
        if (filters) {
          const note = filters.querySelector(':scope > span'); if (note) details.append(note);
          const extra = element('div', 'meta-extra-filters'); extra.id = 'metaExtraFilters';
          const toggle = document.createElement('button'); toggle.type = 'button'; toggle.className = 'btn btn-secondary meta-filter-toggle'; toggle.setAttribute('aria-controls', extra.id);
          toggle.onclick = () => { this.filtersExpanded = !this.filtersExpanded; this.updateCompactFilters(); };
          if (laneFilter) {
            const laneLabel = element('label', 'meta-compact-lane');
            const laneSelect = document.createElement('select');
            laneSelect.dataset.compactLane = '';
            laneSelect.setAttribute('aria-label', 'Layn filtri');
            for (const lane of laneFilter.querySelectorAll('[data-lane-filter]')) {
              const key = lane.dataset.laneFilter;
              laneSelect.add(new Option(key === 'all' ? 'Barcha laynlar' : lane.textContent.trim(), key, false, key === this.laneFilter));
            }
            laneSelect.onchange = () => { this.laneFilter = laneSelect.value; this.applyFilters(); this.syncShareUrl(); };
            laneLabel.append(laneSelect); laneFilter.remove(); filters.append(laneLabel);
          }
          if (legend) extra.append(legend);
          const clear = document.createElement('button'); clear.type = 'button'; clear.className = 'btn btn-sm btn-secondary'; clear.dataset.metaClear = ''; clear.textContent = 'Tozalash';
          clear.onclick = () => {
            this.searchQuery = ''; this.tierFilter = 'all'; this.laneFilter = 'all';
            const input = root.querySelector('#metaTierSearch'); if (input) input.value = '';
            root.querySelectorAll('[data-tier-filter]').forEach(button => button.classList.toggle('active', button.dataset.tierFilter === 'all'));
            const laneSelect = root.querySelector('[data-compact-lane]');
            if (laneSelect) laneSelect.value = 'all';
            this.applyFilters(); this.syncShareUrl(); input?.focus();
          };
          const count = document.createElement('output'); count.dataset.metaResultCount = ''; count.setAttribute('aria-live', 'polite');
          if (highlight) extra.append(highlight);
          extra.append(clear); filters.append(toggle, count, extra); panel.append(filters);
        }
        const reference = element('div', 'meta-workspace-reference'); reference.append(details);
        const glossary = element('details', 'meta-workspace-info meta-glossary');
        glossary.innerHTML = '<summary>Qisqa izohlar: Win, Pick, Ban va tier</summary><dl><dt>Win</dt><dd>Tanlangan rank va davrdagi g‘alabalar foizi.</dd><dt>Pick</dt><dd>Qahramonning tanlanish darajasi — manbadagi foiz.</dd><dt>Ban</dt><dd>Qahramonning taqiqlanish darajasi — manbadagi foiz.</dd><dt>Eclipse balli</dt><dd>Win, Pick va Ban asosidagi tajribaviy baho. G‘alaba ehtimoli yoki Moonton rasmiy reytingi emas.</dd><dt>Dastlabki</dt><dd>Barqarorlikni baholash uchun mos tarix hali yetarli emas. Kuchli tier bo‘lsa ham, natija kafolatlanmaydi.</dd></dl>';
        reference.append(glossary); board.append(reference);
        const status = view.querySelector('.tier-export-status'); if (status) panel.append(status);
        const empty = view.querySelector('[data-board-empty]'); if (empty) panel.append(empty);
      } else panel.append(actions);
      if (shareUrl) panel.append(shareUrl);
      const warning = root.querySelector('.meta-lab-partial');
      if (warning) {
        const status = bar.querySelector('.meta-health-details');
        if (status) (status.querySelector('.meta-health-content') || status).append(warning);
        else panel.prepend(warning);
      }
      const hero = root.querySelector('.meta-lab-hero');
      if (hero) {
        const about = element('details', 'meta-workspace-about'), label = document.createElement('summary');
        label.textContent = `Meta Lab haqida · ${this.state.heroes?.data?.length || 0} hero`;
        about.append(label, hero); root.querySelector('.meta-lab-attribution')?.before(about);
      }
      this.updateCompactFilters();
    }
    applyFilters() { super.applyFilters(); this.updateCompactFilters(); }
    updateCompactFilters() {
      const root = this.container, clear = root?.querySelector('[data-meta-clear]'), count = root?.querySelector('[data-meta-result-count]');
      if (clear) clear.hidden = !this.searchQuery && this.tierFilter === 'all' && (this.laneFilter === 'all' || !this.laneFilter);
      const toggle = root?.querySelector('.meta-filter-toggle'), extra = root?.querySelector('.meta-extra-filters');
      if (toggle && extra) {
        const active = Number(Boolean(this.tierFilter && this.tierFilter !== 'all')) + Number(Boolean(this.laneFilter && this.laneFilter !== 'all'));
        toggle.textContent = `Filtrlar${active ? ` · ${active} faol` : ''}`;
        toggle.setAttribute('aria-expanded', String(Boolean(this.filtersExpanded)));
        extra.classList.toggle('is-expanded', Boolean(this.filtersExpanded));
      }
      if (count) {
        const rows = [...root.querySelectorAll('.solar-tier-hero, .meta-tier-table tbody tr')];
        const visible = rows.filter(row => !row.hidden && !row.closest('.solar-tier-row[hidden]')).length;
        count.textContent = `${visible} / ${rows.length} hero`;
        const empty = root.querySelector('[data-board-empty]');
        if (empty) empty.hidden = visible > 0;
      }
    }
    viewMarkup() {
      if (this.currentView === 'impact') return this.impactMarkup();
      if (this.currentView === 'draft') return this.draftMarkup();
      if (this.currentView === 'movers') return `<section class="meta-decision"><header><p class="section-eyebrow">KAMIDA 7 KUN ORALIQ</p><h3>Meta Movers</h3><p>Win, Pick va Ban qanday o‘zgardi? Har biri alohida ko‘rsatiladi.</p></header>${this.rankMarkup()}<label class="meta-decision-select">Ko‘rsatkich<select data-mover-metric>${[['winPp', 'Win'], ['pickPp', 'Pick'], ['banPp', 'Ban']].map(([value, name]) => `<option value="${value}" ${value === this.moverMetric ? 'selected' : ''}>${name}</option>`).join('')}</select></label><div data-decision-content aria-live="polite">${this.exploreLoading()}</div></section>`;
      return super.viewMarkup();
    }
    safePatchLink(value) {
      try { const url = new URL(value); return url.protocol === 'https:' && ['www.mobilelegends.com', 'mobilelegends.com'].includes(url.hostname) ? url.href : ''; } catch (_) { return ''; }
    }
    impactMarkup() {
      const patches = (this.state.patches?.data || []).filter(p => p.parsedAt);
      const patch = patches.find(p => Number(p.id) === this.impactId) || patches.find(p => p.classification === 'official-release') || patches[0];
      if (patch) this.impactId = Number(patch.id);
      const changes = (patch?.heroAdjustments || []).filter(item => !this.impactWatchOnly || this.watchIds.includes(Number(item.heroId)));
      const source = this.safePatchLink(patch?.officialUrl);
      return `<section class="meta-decision"><header><p class="section-eyebrow">MANBA MATNI / PROGNOZ EMAS</p><h3>Patch Impact</h3><p>Qaysi hero va skill o‘zgarganini rasmiy patch matnidan ko‘ring. Bu Win oshishini bashorat qilmaydi.</p></header><div class="meta-decision-controls"><label>Patch<select data-impact-patch>${patches.map(p => `<option value="${Number(p.id)}" ${p === patch ? 'selected' : ''}>${this.escape(p.title)}${p.classification === 'preview' ? ' · PREVIEW' : ''}</option>`).join('')}</select></label><label class="meta-decision-check"><input type="checkbox" data-impact-watch ${this.impactWatchOnly ? 'checked' : ''}> Faqat kuzatuv ro‘yxatim</label></div>${!patch ? '<p class="meta-explore-empty">Tahlil qilingan patch hali yo‘q. Patch Radar’ni tekshiring.</p>' : `<p class="meta-explore-note">${patch.classification === 'preview' ? 'PREVIEW / Advanced Server — live o‘yinga tatbiq etilgan deb hisoblamang.' : patch.classification === 'official-release' ? 'Rasmiy release patch.' : 'Patch yangilanishi — live versiyasini manbadan tekshiring.'} ${this.escape(this.formatDate(patch.publishedAt))} · ${this.escape(this.freshnessMeta(this.state.patches).label)}. Parser qisman: ro‘yxatda yo‘qligi “o‘zgarmadi” degani emas.</p>${source ? `<a class="btn btn-secondary" href="${this.escape(source)}" target="_blank" rel="noopener noreferrer">Rasmiy patch ↗</a>` : ''}<div class="meta-impact-list">${changes.map(item => `<article class="meta-impact-item"><header><button type="button" class="btn btn-secondary" data-hero-id="${Number(item.heroId)}">${this.escape(item.heroName)}</button><span class="meta-change-label is-${['buff', 'nerf'].includes(item.change) ? item.change : 'adjustment'}">${this.escape(({ buff: 'Buff ↑', nerf: 'Nerf ↓', adjustment: 'O‘zgartirish ↔' })[item.change] || 'O‘zgartirish')}</span></header><p>${this.escape(item.summary || 'Manbada alohida izoh aniqlanmadi.')}</p>${item.changes?.length ? `<details><summary>Skill va raqamli o‘zgarishlar · ${item.changes.length}</summary>${item.changes.map(c => `<blockquote>${c.skill ? `<strong>${this.escape(c.skill)}</strong>` : ''}<p>${this.escape(c.text)}</p></blockquote>`).join('')}</details>` : '<small>Tafsilotlar hali saqlanmagan. Rasmiy patchni oching; keyingi sync parserni yangilaydi.</small>'}</article>`).join('') || '<p class="meta-explore-empty">Bu tanlovda avtomatik aniqlangan hero o‘zgarishi yo‘q. To‘liq patchni tekshiring.</p>'}</div>`}</section>`;
    }
    teamDraftExperience(heroId) {
      const app = window.EclipseApp;
      if (this.publicEntry || !app?.authManager?.getAccessToken() || document.documentElement.dataset.viewerAccess === 'locked') return '';
      const players = this.db?.getActivePlayers?.() || [];
      const matches = app.getAnalyticsMatches(this.db.getMatches());
      const rows = players.flatMap(player => {
        const picked = matches.filter(match => match.playerStats?.some(row => row.playerId === player.id
          && Number(row.heroId || this.heroDb?.resolve?.(row)?.id) === Number(heroId)));
        if (!picked.length) return [];
        const known = picked.filter(match => ['win', 'loss'].includes(match.result));
        const wr = known.length ? Math.round(100 * known.filter(match => match.result === 'win').length / known.length) + '%' : '—';
        return [`<li><button type="button" class="evidence-link" data-draft-player="${this.escape(player.id)}" data-draft-hero="${Number(heroId)}">${this.escape(player.name)} · ${picked.length} match · ${wr} WR</button></li>`];
      });
      return `<details class="draft-team-experience"><summary>Bizda kim o‘ynagan?</summary><small>${app.currentAnalyticsMode === 'team5' ? 'Team 5' : 'Practice Lite'}</small>${rows.length ? `<ul>${rows.join('')}</ul>` : '<p>Bu tarkibda match topilmadi.</p>'}</details>`;
    }
    draftMarkup() {
      const s = this.draftState;
      const group = (key, title, max) => `<fieldset><legend>${title} <small>${s[key].length}/${max}</small></legend>${this.heroSelect(`data-draft-add="${key}"`, 0, `${title}: hero tanlash`)}<div class="meta-draft-chips">${s[key].map(id => `<button type="button" class="btn btn-secondary" data-draft-remove="${key}:${id}" aria-label="${this.escape(this.heroById(id)?.name)} ni olib tashlash">${this.escape(this.heroById(id)?.name || `#${id}`)} ×</button>${key !== 'bans' ? this.teamDraftExperience(id) : ''}`).join('')}</div></fieldset>`;
      return `<section class="meta-decision"><header><p class="section-eyebrow">SHORTLIST / G‘ALABA FOIZI EMAS</p><h3>Draft yordamchisi</h3><p>Avval layn qamrovi, keyin mavjud matchup signallari, so‘ng shu rankdagi Eclipse draft balli (Win + Pick + Ban) bo‘yicha tartiblanadi.</p></header>${this.rankMarkup()}<div class="meta-draft-groups">${group('allies', 'Bizning picklar', 5)}${group('enemies', 'Raqib picklari', 5)}${group('bans', 'Banlar', 10)}</div><div class="meta-decision-controls"><label>Kerakli layn<select data-draft-lane><option value="">Barcha laynlar</option>${model.lanes.map(l => `<option ${s.lane === l ? 'selected' : ''}>${l}</option>`).join('')}</select></label>${!this.publicEntry && this.db?.getActivePlayers ? `<label class="meta-decision-check"><input type="checkbox" data-draft-pool ${s.poolOnly ? 'checked' : ''}> Jamoaning ishonchli/zaxira hero pooli</label>` : ''}<button type="button" class="btn btn-secondary" data-draft-reset>Draftni tozalash</button></div><p data-draft-message role="status"></p><div data-decision-content aria-live="polite">${this.exploreLoading()}</div><p class="meta-explore-note">Matchup — kuzatilgan bog‘liqlik, kafolat emas. Katalog laynlari barcha tarkib xususiyatlarini qamramaydi. Draft sessiyada qoladi; havolaga va serverga saqlanmaydi.</p></section>`;
    }
    async loadExplore() {
      const generation = this.decisionGeneration = (this.decisionGeneration || 0) + 1;
      if (!['draft', 'movers'].includes(this.currentView)) return super.loadExplore();
      const target = this.container?.querySelector('[data-decision-content]'); if (!target) return;
      const rank = this.selectedRank, active = () => generation === this.decisionGeneration && target.isConnected && this.selectedRank === rank;
      try {
        if (this.currentView === 'movers') {
          const payload = await this.cachedRequest(`movers:${rank}:7`, `/api/mlbb-meta?view=movers&rank=${rank}&days=7`);
          if (active()) target.innerHTML = this.moversMarkup(payload.data); return;
        }
        const s = { ...this.draftState, allies: [...this.draftState.allies], enemies: [...this.draftState.enemies], bans: [...this.draftState.bans] };
        if (s.allies.length >= 5) { target.innerHTML = '<p class="meta-explore-empty">Beshta pick tanlandi. Yangi tavsiya uchun bittasini olib tashlang.</p>'; return; }
        const ids = [...s.allies, ...s.enemies];
        const results = await Promise.allSettled(ids.map(id => this.cachedRequest(`detail:${id}:${rank}:7`, `/api/mlbb-heroes?id=${id}&rank=${rank}&days=7`)));
        if (!active()) return;
        const details = Object.fromEntries(ids.map((id, i) => [id, results[i].status === 'fulfilled' ? results[i].value : null]));
        const pool = !this.publicEntry && s.poolOnly ? [...new Set((this.db?.getActivePlayers?.() || []).flatMap(p => (p.heroPool || []).filter(h => ['comfort', 'backup'].includes(h.status)).map(h => Number(h.heroId))))] : null;
        const catalog = (this.state.heroes?.data || []).map(h => {
          const lanes = details[h.id]?.data?.id === h.id && details[h.id].data.lanes?.length
            ? details[h.id].data.lanes
            : (h.lanes?.length ? h.lanes : this.heroLanes(h));
          return { ...h, lanes };
        });
        if (this.rankLoading || this.state.meta?.data?.rank !== rank) { target.innerHTML = '<p role="status">Tanlangan rank ma’lumoti kutilmoqda. Yuklanmasa, qayta urining.</p>'; return; }
        const suggestions = model.draft({ catalog, rows: this.state.meta?.data?.eclipse || [], ...s, pool, details, rank });
        const coverage = model.coverage(s.allies.map(id => catalog.find(h => Number(h.id) === id))), laneCount = catalog.filter(h => model.heroLanes(h).length).length;
        target.innerHTML = `<p class="meta-explore-note">${this.escape(this.rankLabel(rank))} · ${this.escape(this.formatDate(this.state.meta?.updatedAt))} · ${this.escape(this.freshnessMeta(this.state.meta).label)}. Layn qamrovi: ${coverage.covered.length}/5. Layn ma’lumoti ${laneCount}/${catalog.length} hero uchun mavjud; noma’lumlar layn filtrida chiqarilmaydi.</p>${results.some(r => r.status === 'rejected') ? '<p role="status">Ayrim matchup manbalari yuklanmadi. Mavjud ma’lumot bilan davom etildi.</p>' : ''}<div class="meta-draft-results">${suggestions.map(item => `<article><header>${this.imageMarkup(item.hero)}<button type="button" class="btn btn-secondary" data-hero-id="${Number(item.hero.id)}">${this.escape(item.hero.name)}</button><span>${this.escape(item.row?.tier || 'U')}</span></header><p>Win ${this.formatRate(item.row?.winRate)} · Pick ${this.formatRate(item.row?.pickRate, 3)} · Ban ${this.formatRate(item.row?.banRate)}</p><p class="meta-quality">${this.escape(quality[item.row?.quality?.status] || 'Dastlabki')}</p><ul>${item.reasons.map(r => `<li>${this.escape(r)}</li>`).join('')}${item.risks.map(r => `<li class="meta-draft-risk">${this.escape(r)}</li>`).join('')}</ul><small>${item.availableMatchups}/${ids.length} tanlangan hero uchun yangi, mos rankdagi matchup manbasi. Signal yo‘qligi “counter yo‘q” degani emas.</small><button type="button" class="btn btn-sm btn-secondary" data-draft-pick="${Number(item.hero.id)}">Bizning pickka qo‘shish</button>${this.teamDraftExperience(item.hero.id)}</article>`).join('') || '<p class="meta-explore-empty">Mos hero yo‘q. Layn, pool yoki banlarni o‘zgartiring.</p>'}</div>`;
      } catch (_) { if (active()) target.innerHTML = '<p role="alert">Ma’lumot yuklanmadi.</p><button type="button" class="btn btn-secondary" data-explore-action="retry">Qayta urinish</button>'; }
    }
    moversMarkup(data) {
      if (!data?.available) return `<p class="meta-explore-empty">${this.escape(data?.reason || 'Tarix yetarli emas.')}</p>`;
      const metric = ['winPp', 'pickPp', 'banPp'].includes(this.moverMetric) ? this.moverMetric : 'winPp', threshold = { winPp: .5, pickPp: .1, banPp: 1 }[metric];
      const rows = (data.rows || []).filter(r => Number.isFinite(r[metric]) && Math.abs(r[metric]) >= threshold).sort((a, b) => Math.abs(b[metric]) - Math.abs(a[metric]));
      return `<p class="meta-explore-note">${this.escape(this.formatDate(data.previousAt))} → ${this.escape(this.formatDate(data.latestAt))}${data.stale ? ' · ESKIRGAN NUSXA' : ''}. ${this.escape(data.note)}</p><p>Ko‘rsatish chegarasi: ${threshold} pp — statistik ahamiyat chegarasi emas. ${Number(data.excludedCount) || 0} hero to‘liq solishtirilmagan.${!data.comparableTiers ? ' Patch yoki usul mos emas/noma’lum: tier sakrashi ko‘rsatilmaydi.' : ''}</p><div class="meta-movers-list">${rows.map(r => `<article><button type="button" class="btn btn-secondary" data-hero-id="${Number(r.heroId)}">${this.escape(r.name)}</button><strong class="${r[metric] > 0 ? 'is-up' : 'is-down'}">${r[metric] > 0 ? '+' : ''}${r[metric].toFixed(2)} pp</strong><span>${metric.replace('Pp', '')} ${this.formatRate(r.before?.[metric.replace('Pp', 'Rate')])} → ${this.formatRate(r.after?.[metric.replace('Pp', 'Rate')])}</span>${r.previousTier && r.tier ? `<small>${this.escape(r.previousTier)} → ${this.escape(r.tier)}</small>` : ''}</article>`).join('') || '<p class="meta-explore-empty">Chegaradan katta o‘zgarish yo‘q.</p>'}</div>`;
    }
    addDraft(group, value) {
      const id = Number(value), s = this.draftState;
      if (!['allies', 'enemies', 'bans'].includes(group) || !this.heroById(id)) return;
      const message = [...s.allies, ...s.enemies, ...s.bans].includes(id) ? 'Bu hero allaqachon pick yoki ban qilingan.' : s[group].length >= (group === 'bans' ? 10 : 5) ? 'Bu guruh to‘ldi. Avval bittasini olib tashlang.' : '';
      if (message) { const target = this.container.querySelector('[data-draft-message]'); if (target) target.textContent = message; return; }
      s[group].push(id); this.renderState();
    }
    bindEvents() {
      super.bindEvents(); if (!this.container) return;
      const original = this.container.onclick;
      this.container.onclick = event => {
        const button = event.target.closest('button');
        if (button?.hasAttribute('data-draft-reset')) { this.draftState = { allies: [], enemies: [], bans: [], lane: '', poolOnly: false }; return this.renderState(); }
        if (button?.dataset.draftPlayer) {
          const app = window.EclipseApp;
          return app?.openHistoryWith({ participant: button.dataset.draftPlayer, heroId: button.dataset.draftHero,
            scope: app.currentAnalyticsMode, evidence: 'eligible' });
        }
        if (button?.dataset.draftPick) return this.addDraft('allies', button.dataset.draftPick);
        if (button?.dataset.draftRemove) { const [group, id] = button.dataset.draftRemove.split(':'); if (['allies', 'enemies', 'bans'].includes(group)) this.draftState[group] = this.draftState[group].filter(v => v !== Number(id)); return this.renderState(); }
        return original?.(event);
      };
      const on = (selector, fn) => this.container.querySelector(selector)?.addEventListener('change', fn);
      on('[data-impact-patch]', e => { this.impactId = Number(e.target.value); this.renderState(); });
      on('[data-impact-watch]', e => { this.impactWatchOnly = e.target.checked; this.renderState(); });
      on('[data-mover-metric]', e => { this.moverMetric = e.target.value; this.renderState(); });
      on('[data-draft-lane]', e => { this.draftState.lane = e.target.value; this.renderState(); });
      on('[data-draft-pool]', e => { this.draftState.poolOnly = e.target.checked; this.renderState(); });
      this.container.querySelectorAll('[data-draft-add]').forEach(select => select.addEventListener('change', e => this.addDraft(select.dataset.draftAdd, e.target.value)));
    }
  };
})();
