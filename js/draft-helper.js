// Eclipse Esports Stats — Meta Lab Draft Assistant & Pick-Ban Helper
(() => {
  'use strict';

  class DraftAssistant {
    constructor() {
      this.allyPicks = [null, null, null, null, null];
      this.enemyPicks = [null, null, null, null, null];
      this.allyBans = [null, null, null, null, null];
      this.enemyBans = [null, null, null, null, null];
      this.isTournamentMode = false;
      this.selectedBlueprint = null;
      this.defaultBlueprints = [
        {
          id: 'bp-snowball',
          name: '🚀 Snowball Fast Push',
          roleFocus: 'Erta o‘yin, tajovuzkor invayt va 10-daqiqada minoralarni qulatish',
          recommendedBans: ['Diggie', 'Mathilda'],
          recommendedPicks: ['Roger', 'Beatrix', 'Mathilda', 'Chou', 'Valentina'],
          ifThenRules: [
            { trigger: 'Fanny', counter: 'Darhol Khufra yoki Moskov javobini oling (Knockup & Anti-dash)' },
            { trigger: 'Claude', counter: '12-daqiqagacha push qilib o‘yinni yopish (Late scaling oldini olish)' }
          ]
        },
        {
          id: 'bp-fanny-counter',
          name: '🎯 Anti-Fanny / Khufra + Moskov',
          roleFocus: 'Raqib Fanny olganda darhol Moskov va Khufra bilan javob berish (Knockup & Wall stun)',
          recommendedBans: ['Fanny', 'Diggie'],
          recommendedPicks: ['Khufra', 'Moskov', 'Paquito', 'Pharsa', 'Fredrinn'],
          ifThenRules: [
            { trigger: 'Fanny', counter: 'Darhol Moskov va Khufra oling (Havo nazorati, anti-dash va devorga qadash)' },
            { trigger: 'Saber', counter: 'Dreadnought Armor erta sotib oling va Khufra orqasida turing' }
          ]
        },
        {
          id: 'bp-angela-ling',
          name: '🌪️ Anti-Ling + Angela Combo',
          roleFocus: 'Raqib Angela + Ling kombinatsiyasiga qarshi 1-daqiqada Baxia va Ruby bilan ko‘k buffni bosish',
          recommendedBans: ['Ling', 'Mathilda'],
          recommendedPicks: ['Baxia', 'Ruby', 'Claude', 'Valentina', 'Terizla'],
          ifThenRules: [
            { trigger: 'Ling', counter: 'Baxia jungler bilan 1-daqiqadayoq ko‘k buffga invayt uyushtiring' },
            { trigger: 'Angela', counter: 'Ruby yoki Khufra bilan Ling sakragan zahoti ikkalasini birga ushlang' }
          ]
        },
        {
          id: 'bp-antidive',
          name: '🛡️ Anti-Dive CC Wall',
          roleFocus: 'Assasinlar va sakrab kiruvchi gankerlarga qarshi mustahkam devor',
          recommendedBans: ['Fanny', 'Ling'],
          recommendedPicks: ['Khufra', 'Phoveus', 'Ruby', 'Brody', 'Yve'],
          ifThenRules: [
            { trigger: 'Ling', counter: 'Baxia va Ruby bilan javob berish (Anti-heal & suppression)' },
            { trigger: 'Nolan', counter: 'Minsitthar yoki Franco tanlanadi (Silencing & suppression)' },
            { trigger: 'Wanwan', counter: 'Phoveus yoki Khufra bilan javob bering' }
          ]
        },
        {
          id: 'bp-late-hyper',
          name: '🏹 Late Scaling Hyper',
          roleFocus: '15+ daqiqada Lord olish va 1 ta hypercarry atrofida himoyalanib yutish',
          recommendedBans: ['Mathilda', 'Chou'],
          recommendedPicks: ['Claude', 'Angela', 'Tigreal', 'Fredrinn', 'Faramis'],
          ifThenRules: [
            { trigger: 'Fanny', counter: 'Minoralar ostida himoyalanib, 12-daqiqagacha ehtiyotkor o‘ynang' },
            { trigger: 'Martis', counter: 'Erta teamfightga kirmang, uning passivasi tushishini kuting' }
          ]
        },
        {
          id: 'bp-objective',
          name: '⚔️ Objective / Turtle Control',
          roleFocus: 'Barcha Turtle va Lordlarni 100% nazorat qilishga mo‘ljallangan tank-jungler kompo',
          recommendedBans: ['Wanwan', 'Fanny'],
          recommendedPicks: ['Baxia', 'Paquito', 'Novaria', 'Harith', 'Arlott'],
          ifThenRules: [
            { trigger: 'Baxia', counter: 'DHS (Demon Hunter Sword) va Karrie yoki Claude oling' },
            { trigger: 'Barats', counter: 'Valir yoki Karrie bilan kiting qiling' }
          ]
        }
      ];
      this.blueprints = [...this.defaultBlueprints, ...this.loadCustomBlueprints()];
      this.activeSlot = null; // { team: 'ally' | 'enemy' | 'ally_ban' | 'enemy_ban', index: 0..4 }
      this.dialog = null;
      this.container = null;
      this.init();
    }

    loadCustomBlueprints() {
      try {
        const raw = localStorage.getItem('eclipse:custom_blueprints');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return parsed;
        }
      } catch (_) {}
      return [];
    }

    saveCustomBlueprint(blueprint) {
      const customs = this.loadCustomBlueprints();
      customs.push(blueprint);
      try {
        localStorage.setItem('eclipse:custom_blueprints', JSON.stringify(customs));
      } catch (_) {}
      this.blueprints.push(blueprint);
      const sel = this.dialog?.querySelector('#draftBlueprintSelect');
      if (sel) {
        const opt = document.createElement('option');
        opt.value = blueprint.id;
        opt.textContent = blueprint.name;
        sel.appendChild(opt);
        sel.value = blueprint.id;
        this.selectedBlueprint = blueprint.id;
        this.renderAnalysis();
      }
    }

    escape(value) {
      return String(value ?? '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;');
    }

    getHeroCatalog() {
      // Pull fresh heroes from MlbbDataManager, PublicMetaApp, or HeroDatabase
      const manager = window.publicMetaApp || window.EclipseApp?.mlbbData || window.EclipseApp?.mlbbManager;
      const catalog = manager?.state?.heroes?.data;
      if (Array.isArray(catalog) && catalog.length) return catalog;

      const meta = manager?.state?.meta?.data?.eclipse;
      if (Array.isArray(meta) && meta.length) {
        return meta.map(h => ({
          id: Number(h.heroId || h.id),
          name: h.name,
          roles: h.roles || [],
          lanes: manager?.heroLanes ? manager.heroLanes(h) : (h.lanes || []),
          images: h.images || { portrait: h.image, minimap: h.image }
        }));
      }

      const defaultHeroes = window.HeroDatabase?.DEFAULT_HEROES;
      if (Array.isArray(defaultHeroes) && defaultHeroes.length) {
        return defaultHeroes.map((h, i) => ({
          id: h.id || i + 1,
          name: h.name,
          roles: h.roles || [h.role],
          lanes: manager?.heroLanes ? manager.heroLanes(h) : [],
          images: {}
        }));
      }

      return [];
    }

    getMetaTiers() {
      const manager = window.publicMetaApp || window.EclipseApp?.mlbbData || window.EclipseApp?.mlbbManager;
      const meta = manager?.state?.meta?.data?.eclipse;
      if (Array.isArray(meta) && meta.length) return meta;
      return [];
    }

    async ensureCatalog() {
      if (this.getHeroCatalog().length) return;
      try {
        const res = await fetch('/api/mlbb-heroes');
        const json = await res.json();
        if (json?.data) {
          const manager = window.publicMetaApp || window.EclipseApp?.mlbbData || window.EclipseApp?.mlbbManager;
          if (manager) {
            if (!manager.state) manager.state = {};
            manager.state.heroes = json;
          }
          this.renderSlots();
          this.renderAnalysis();
          if (this.activeSlot) this.renderPickerGrid();
        }
      } catch (_) {}
    }

    init() {
      if (typeof document === 'undefined') return;
      this.createDialog();
      this.bindGlobalTriggers();
    }

    createDialog() {
      if (document.getElementById('draftAssistantDialog')) {
        this.dialog = document.getElementById('draftAssistantDialog');
        return;
      }

      const dialog = document.createElement('dialog');
      dialog.className = 'draft-dialog';
      dialog.id = 'draftAssistantDialog';
      dialog.setAttribute('aria-label', 'Meta Lab Draft Assistant');

      dialog.innerHTML = `
        <div class="draft-modal">
          <header class="draft-modal__header">
            <div>
              <p class="draft-modal__eyebrow">ECLIPSE TACTICAL // PICK & BAN HELPER</p>
              <h3><i class="fa-solid fa-shield-halved" style="color:var(--primary);"></i> Draft Assistant</h3>
            </div>
            <div class="draft-header-controls" style="display:flex; align-items:center; gap:0.5rem; margin-left:auto; margin-right:1rem;">
              <button type="button" class="btn btn-sm btn-secondary" id="draftTournamentToggle" title="Moonton 10-Ban turnir simulyatori">
                <i class="fa-solid fa-trophy"></i> <span id="tournamentModeLabel">10-Ban Turnir</span>
              </button>
              <select class="form-select draft-blueprint-select" id="draftBlueprintSelect" aria-label="Draft Blueprint" style="font-size:0.78rem; padding:0.25rem 0.5rem;">
                <option value="">Draft Blueprint tanlang…</option>
                ${this.blueprints.map(bp => `<option value="${bp.id}">${bp.name}</option>`).join('')}
              </select>
              <button type="button" class="btn btn-sm btn-secondary" id="draftNewBlueprintBtn" title="Yangi Draft Blueprint (Ssenariy) yaratish" style="font-size:0.75rem;">
                <i class="fa-solid fa-plus"></i> Ssenariy
              </button>
            </div>
            <button type="button" class="draft-modal__close" id="draftCloseBtn" aria-label="Yopish"><kbd>Esc</kbd></button>
          </header>

          <!-- Custom Blueprint Creator Panel -->
          <div class="draft-custom-bp-panel" id="draftCustomBlueprintPanel" hidden style="background: rgba(13, 15, 20, 0.95); border-bottom: 1px solid var(--border-light); padding: 0.85rem 1.25rem;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.6rem;">
              <strong style="color:var(--primary); font-size:0.85rem;"><i class="fa-solid fa-wand-magic-sparkles"></i> Yangi Draft Blueprint (Taktik Ssenariy)</strong>
              <button type="button" class="btn btn-sm btn-secondary" id="draftCancelCustomBpBtn" style="font-size:0.7rem; padding:0.15rem 0.4rem;">✕</button>
            </div>
            <div style="display:grid; grid-template-columns: 1fr 1fr; gap:0.5rem; margin-bottom:0.5rem;">
              <input type="text" class="form-input" id="customBpName" placeholder="Ssenariy nomi (masalan: Anti-Ling + Angela)" style="font-size:0.8rem; padding:0.35rem 0.6rem;">
              <input type="text" class="form-input" id="customBpRoleFocus" placeholder="Taktik fokus (masalan: 1-daqiqada ko‘k buffni invayt qilish)" style="font-size:0.8rem; padding:0.35rem 0.6rem;">
            </div>
            <div style="display:grid; grid-template-columns: 1fr 2fr; gap:0.5rem; margin-bottom:0.5rem;">
              <input type="text" class="form-input" id="customBpTrigger" placeholder="Agar raqib olsa (masalan: Fanny yoki Ling)" style="font-size:0.8rem; padding:0.35rem 0.6rem;">
              <input type="text" class="form-input" id="customBpCounter" placeholder="Bizning javobimiz (masalan: Darhol Khufra va Moskov oling)" style="font-size:0.8rem; padding:0.35rem 0.6rem;">
            </div>
            <div style="display:flex; justify-content:flex-end; gap:0.5rem;">
              <button type="button" class="btn btn-sm btn-primary" id="draftSaveCustomBpBtn" style="font-size:0.75rem; padding:0.3rem 0.8rem;">
                <i class="fa-solid fa-floppy-disk"></i> Ssenariyni saqlash
              </button>
            </div>
          </div>

          <!-- 10-Ban Tournament Panel -->
          <div class="draft-bans-panel" id="draftBansPanel" hidden>
            <div class="draft-bans-group is-blue">
              <div class="draft-bans-header">
                <span class="draft-bans-label"><i class="fa-solid fa-ban"></i> Blue Bans (Moonton 3 + 2)</span>
                <small>Phase 1: 3 ta · Phase 2: 2 ta</small>
              </div>
              <div class="draft-ban-slots" id="allyBanSlots"></div>
            </div>
            <div class="draft-bans-group is-red">
              <div class="draft-bans-header">
                <span class="draft-bans-label"><i class="fa-solid fa-ban"></i> Red Bans (Moonton 3 + 2)</span>
                <small>Phase 1: 3 ta · Phase 2: 2 ta</small>
              </div>
              <div class="draft-ban-slots" id="enemyBanSlots"></div>
            </div>
          </div>

          <div class="draft-board">
            <!-- Blue Team (Ally) -->
            <div class="draft-team draft-team--blue">
              <div class="draft-team__header">
                <span class="draft-team__badge is-blue">BIZNING JAMOA (BLUE)</span>
                <span class="draft-team__count" id="allyPickCount">0 / 5</span>
              </div>
              <div class="draft-slots" id="allySlots"></div>
            </div>

            <!-- VS Divider -->
            <div class="draft-vs-divider">
              <span>VS</span>
              <button type="button" class="btn btn-sm btn-secondary draft-reset-btn" id="draftResetBtn" title="Draftni tozalash">
                <i class="fa-solid fa-rotate-left"></i> Tozalash
              </button>
            </div>

            <!-- Red Team (Enemy) -->
            <div class="draft-team draft-team--red">
              <div class="draft-team__header">
                <span class="draft-team__badge is-red">RAQIB JAMOA (RED)</span>
                <span class="draft-team__count" id="enemyPickCount">0 / 5</span>
              </div>
              <div class="draft-slots" id="enemySlots"></div>
            </div>
          </div>

          <!-- Tactical Analysis Console -->
          <div class="draft-analytics" id="draftAnalytics"></div>

          <!-- Hero Picker Sheet (When clicking a slot) -->
          <div class="draft-picker-sheet" id="draftPickerSheet" hidden>
            <div class="draft-picker-sheet__header">
              <div class="draft-picker-search-wrap">
                <i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>
                <input type="search" class="draft-picker-search" id="draftPickerSearch" placeholder="Qahramon nomini yozing…" autocomplete="off">
              </div>
              <div class="draft-picker-lanes" id="draftPickerLanes">
                <button type="button" class="picker-lane-btn active" data-lane="all">Hammasi</button>
                <button type="button" class="picker-lane-btn" data-lane="exp">EXP</button>
                <button type="button" class="picker-lane-btn" data-lane="jungle">Jungle</button>
                <button type="button" class="picker-lane-btn" data-lane="mid">Mid</button>
                <button type="button" class="picker-lane-btn" data-lane="gold">Gold</button>
                <button type="button" class="picker-lane-btn" data-lane="roam">Roam</button>
              </div>
              <button type="button" class="draft-picker-close" id="draftPickerClose">✕</button>
            </div>
            <div class="draft-picker-grid" id="draftPickerGrid"></div>
          </div>
        </div>
      `;

      const target = document.body || document.documentElement;
      if (target) target.appendChild(dialog);
      this.dialog = dialog;

      // Event listeners
      dialog.querySelector('#draftCloseBtn')?.addEventListener('click', () => this.close());
      dialog.querySelector('#draftResetBtn')?.addEventListener('click', () => this.reset());
      dialog.querySelector('#draftPickerClose')?.addEventListener('click', () => this.closePicker());

      dialog.querySelector('#draftTournamentToggle')?.addEventListener('click', () => {
        this.isTournamentMode = !this.isTournamentMode;
        const panel = dialog.querySelector('#draftBansPanel');
        const btn = dialog.querySelector('#draftTournamentToggle');
        if (panel) panel.hidden = !this.isTournamentMode;
        if (btn) btn.classList.toggle('btn-primary', this.isTournamentMode);
        this.renderSlots();
      });

      dialog.querySelector('#draftBlueprintSelect')?.addEventListener('change', (e) => {
        this.selectedBlueprint = e.target.value || null;
        this.renderAnalysis();
      });

      const customBpPanel = dialog.querySelector('#draftCustomBlueprintPanel');
      dialog.querySelector('#draftNewBlueprintBtn')?.addEventListener('click', () => {
        if (customBpPanel) {
          customBpPanel.hidden = !customBpPanel.hidden;
          if (!customBpPanel.hidden) {
            dialog.querySelector('#customBpName')?.focus();
          }
        }
      });

      dialog.querySelector('#draftCancelCustomBpBtn')?.addEventListener('click', () => {
        if (customBpPanel) customBpPanel.hidden = true;
      });

      dialog.querySelector('#draftSaveCustomBpBtn')?.addEventListener('click', () => {
        const name = dialog.querySelector('#customBpName')?.value?.trim();
        const roleFocus = dialog.querySelector('#customBpRoleFocus')?.value?.trim();
        const trigger = dialog.querySelector('#customBpTrigger')?.value?.trim();
        const counter = dialog.querySelector('#customBpCounter')?.value?.trim();

        if (!name) {
          window.showToast?.('Blueprint nomini kiriting.', 'warning');
          return;
        }

        const newBp = {
          id: `bp-custom-${Date.now()}`,
          name: `⚡ ${name}`,
          roleFocus: roleFocus || 'Kapitan tomonidan tuzilgan maxsus taktik ssenariy',
          recommendedBans: [],
          recommendedPicks: [],
          ifThenRules: trigger && counter ? [{ trigger, counter }] : []
        };

        this.saveCustomBlueprint(newBp);
        if (customBpPanel) customBpPanel.hidden = true;
        dialog.querySelector('#customBpName').value = '';
        dialog.querySelector('#customBpRoleFocus').value = '';
        dialog.querySelector('#customBpTrigger').value = '';
        dialog.querySelector('#customBpCounter').value = '';
        window.showToast?.('Yangi Draft Blueprint saqlandi!', 'success');
      });

      // Search and lane filter inside picker
      const searchInput = dialog.querySelector('#draftPickerSearch');
      searchInput?.addEventListener('input', () => this.renderPickerGrid());

      dialog.querySelectorAll('.picker-lane-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
          dialog.querySelectorAll('.picker-lane-btn').forEach(b => b.classList.remove('active'));
          e.currentTarget.classList.add('active');
          this.renderPickerGrid();
        });
      });

      // Close on backdrop
      dialog.addEventListener('click', (e) => {
        if (e.target === dialog) this.close();
      });
    }

    open() {
      if (!this.dialog || !this.dialog.isConnected) this.createDialog();
      this.closePicker();
      if (typeof this.dialog.showModal === 'function') {
        if (!this.dialog.open) {
          this.dialog.showModal();
        }
      } else {
        this.dialog.setAttribute('open', '');
      }
      this.renderSlots();
      this.renderAnalysis();
      this.ensureCatalog();
    }

    close() {
      if (!this.dialog) return;
      this.closePicker();
      if (typeof this.dialog.close === 'function') {
        this.dialog.close();
      } else {
        this.dialog.removeAttribute('open');
      }
    }

    reset() {
      this.allyPicks = [null, null, null, null, null];
      this.enemyPicks = [null, null, null, null, null];
      this.allyBans = [null, null, null, null, null];
      this.enemyBans = [null, null, null, null, null];
      this.closePicker();
      this.renderSlots();
      this.renderAnalysis();
      window.showToast?.('Draft tozalandi.');
    }

    openPicker(team, index) {
      this.activeSlot = { team, index };
      const sheet = this.dialog?.querySelector('#draftPickerSheet');
      if (sheet) {
        sheet.hidden = false;
        sheet.classList.add('is-open');
        const input = sheet.querySelector('#draftPickerSearch');
        if (input) {
          input.value = '';
          input.focus();
        }
        this.renderPickerGrid();
        this.ensureCatalog();
      }
    }

    closePicker() {
      this.activeSlot = null;
      const sheet = this.dialog?.querySelector('#draftPickerSheet');
      if (sheet) {
        sheet.hidden = true;
        sheet.classList.remove('is-open');
      }
    }

    pickHero(hero) {
      if (!this.activeSlot) return;
      const { team, index } = this.activeSlot;
      if (team === 'ally') {
        this.allyPicks[index] = hero;
      } else if (team === 'enemy') {
        this.enemyPicks[index] = hero;
      } else if (team === 'ally_ban') {
        this.allyBans[index] = hero;
      } else if (team === 'enemy_ban') {
        this.enemyBans[index] = hero;
      }
      this.closePicker();
      this.renderSlots();
      this.renderAnalysis();
    }

    removeHero(team, index, event) {
      event?.stopPropagation();
      if (team === 'ally') {
        this.allyPicks[index] = null;
      } else if (team === 'enemy') {
        this.enemyPicks[index] = null;
      } else if (team === 'ally_ban') {
        this.allyBans[index] = null;
      } else if (team === 'enemy_ban') {
        this.enemyBans[index] = null;
      }
      this.renderSlots();
      this.renderAnalysis();
    }

    renderSlots() {
      const allyContainer = this.dialog.querySelector('#allySlots');
      const enemyContainer = this.dialog.querySelector('#enemySlots');
      const allyCount = this.dialog.querySelector('#allyPickCount');
      const enemyCount = this.dialog.querySelector('#enemyPickCount');

      if (allyCount) allyCount.textContent = `${this.allyPicks.filter(Boolean).length} / 5`;
      if (enemyCount) enemyCount.textContent = `${this.enemyPicks.filter(Boolean).length} / 5`;

      const renderSlotHtml = (hero, team, index) => {
        if (!hero) {
          return `
            <button type="button" class="draft-slot draft-slot--empty" data-team="${team}" data-index="${index}">
              <div class="draft-slot__add-icon"><i class="fa-solid fa-plus"></i></div>
              <span class="draft-slot__label">Slot ${index + 1}</span>
            </button>
          `;
        }
        const portrait = hero.images?.minimap || hero.images?.portrait || '';
        const manager = window.publicMetaApp || window.EclipseApp?.mlbbData || window.EclipseApp?.mlbbManager;
        const heroLanes = manager?.heroLanesLabels ? manager.heroLanesLabels(hero) : (hero.lanes || []);
        const laneLabel = heroLanes.join(' · ') || (hero.roles || []).join(' · ') || 'MLBB';
        return `
          <div class="draft-slot draft-slot--filled" data-team="${team}" data-index="${index}">
            <div class="draft-slot__media">
              ${portrait ? `<img src="${portrait}" alt="${hero.name}" class="draft-slot__img" loading="lazy" decoding="async">` : `<div class="draft-slot__fallback">${hero.name.slice(0, 2)}</div>`}
              <button type="button" class="draft-slot__remove" data-remove-team="${team}" data-remove-index="${index}" title="Olib tashlash">✕</button>
            </div>
            <div class="draft-slot__info">
              <strong class="draft-slot__name">${hero.name}</strong>
              <small class="draft-slot__meta">${laneLabel}</small>
            </div>
          </div>
        `;
      };

      const renderBanSlotHtml = (hero, team, index) => {
        const isP1 = index < 3;
        const phaseLabel = isP1 ? `Phase 1 (Ban ${index + 1})` : `Phase 2 (Ban ${index + 1})`;
        if (!hero) {
          return `
            <button type="button" class="draft-ban-slot draft-ban-slot--empty" data-team="${team}" data-index="${index}" title="${phaseLabel}">
              <i class="fa-solid fa-ban"></i>
              <span>${index + 1}</span>
            </button>
          `;
        }
        const portrait = hero.images?.minimap || hero.images?.portrait || '';
        return `
          <div class="draft-ban-slot draft-ban-slot--filled" data-team="${team}" data-index="${index}" title="${hero.name} (${phaseLabel})">
            ${portrait ? `<img src="${portrait}" alt="${hero.name}" class="draft-ban-slot__img">` : `<span>${hero.name.slice(0, 2)}</span>`}
            <div class="draft-ban-slot__overlay"><i class="fa-solid fa-ban"></i></div>
            <button type="button" class="draft-ban-slot__remove" data-remove-team="${team}" data-remove-index="${index}" title="Olib tashlash">✕</button>
          </div>
        `;
      };

      if (allyContainer) {
        allyContainer.innerHTML = this.allyPicks.map((h, i) => renderSlotHtml(h, 'ally', i)).join('');
      }
      if (enemyContainer) {
        enemyContainer.innerHTML = this.enemyPicks.map((h, i) => renderSlotHtml(h, 'enemy', i)).join('');
      }

      // Render Bans if panel exists
      const allyBanContainer = this.dialog.querySelector('#allyBanSlots');
      const enemyBanContainer = this.dialog.querySelector('#enemyBanSlots');
      if (allyBanContainer) {
        allyBanContainer.innerHTML = this.allyBans.map((h, i) => renderBanSlotHtml(h, 'ally_ban', i)).join('');
      }
      if (enemyBanContainer) {
        enemyBanContainer.innerHTML = this.enemyBans.map((h, i) => renderBanSlotHtml(h, 'enemy_ban', i)).join('');
      }

      // Bind slot clicks
      this.dialog.querySelectorAll('.draft-slot--empty, .draft-ban-slot--empty').forEach(btn => {
        btn.addEventListener('click', () => {
          this.openPicker(btn.dataset.team, Number(btn.dataset.index));
        });
      });

      this.dialog.querySelectorAll('.draft-slot__remove, .draft-ban-slot__remove').forEach(btn => {
        btn.addEventListener('click', (e) => {
          this.removeHero(btn.dataset.removeTeam, Number(btn.dataset.removeIndex), e);
        });
      });
    }

    renderPickerGrid() {
      const grid = this.dialog.querySelector('#draftPickerGrid');
      const search = (this.dialog.querySelector('#draftPickerSearch')?.value || '').toLowerCase().trim();
      const activeLane = this.dialog.querySelector('.picker-lane-btn.active')?.dataset.lane || 'all';

      const allHeroes = this.getHeroCatalog();
      const takenHeroIds = new Set([
        ...this.allyPicks.filter(Boolean).map(h => h.id || h.name),
        ...this.enemyPicks.filter(Boolean).map(h => h.id || h.name)
      ]);

      const filtered = allHeroes.filter(h => {
        if (takenHeroIds.has(h.id || h.name)) return false;
        if (search && !h.name.toLowerCase().includes(search)) return false;
        if (activeLane !== 'all') {
          const manager = window.publicMetaApp || window.EclipseApp?.mlbbData || window.EclipseApp?.mlbbManager;
          const heroLanes = manager?.heroLanes ? manager.heroLanes(h) : (h.lanes || []).map(l => String(l).toLowerCase());
          if (!heroLanes.some(l => l.includes(activeLane))) return false;
        }
        return true;
      });

      if (!filtered.length) {
        grid.innerHTML = '<p class="draft-picker-empty">Mos keluvchi qahramon topilmadi.</p>';
        return;
      }

      grid.innerHTML = filtered.map(h => {
        const portrait = h.images?.minimap || h.images?.portrait || '';
        const manager = window.publicMetaApp || window.EclipseApp?.mlbbData || window.EclipseApp?.mlbbManager;
        const heroLanes = manager?.heroLanesLabels ? manager.heroLanesLabels(h) : (h.lanes || []);
        const laneStr = heroLanes.join(' · ') || (h.roles || []).join(' · ') || '';
        const heroId = Number(h.id || h.heroId);
        return `
          <button type="button" class="draft-picker-item" data-hero-id="${heroId}" data-hero-name="${this.escape(h.name)}">
            <div class="draft-picker-item__media">
              ${portrait ? `<img src="${this.escape(portrait)}" alt="${this.escape(h.name)}" loading="lazy" decoding="async">` : `<span>${this.escape(h.name.slice(0, 2))}</span>`}
            </div>
            <div class="draft-picker-item__info">
              <strong>${this.escape(h.name)}</strong>
              <small>${this.escape(laneStr)}</small>
            </div>
          </button>
        `;
      }).join('');

      grid.querySelectorAll('.draft-picker-item').forEach(btn => {
        btn.addEventListener('click', () => {
          const heroId = Number(btn.dataset.heroId);
          const hero = allHeroes.find(h => Number(h.id || h.heroId) === heroId || h.name === btn.dataset.heroName);
          if (hero) this.pickHero(hero);
        });
      });
    }

    renderAnalysis() {
      const container = this.dialog.querySelector('#draftAnalytics');
      if (!container) return;

      const allies = this.allyPicks.filter(Boolean);
      const enemies = this.enemyPicks.filter(Boolean);

      if (allies.length === 0 && enemies.length === 0) {
        container.innerHTML = `
          <div class="draft-empty-state">
            <i class="fa-solid fa-wand-magic-sparkles"></i>
            <h4>Draft tahlili</h4>
            <p>Qahramonlarni tanlang — tizim jamoa balansi, CC, laynlar va eng yaxshi counter-pick tavsiyalarini hisoblab beradi.</p>
          </div>
        `;
        return;
      }

      // 1. Damage Type Breakdown (Physical vs Magic)
      let physCount = 0;
      let magicCount = 0;
      allies.forEach(h => {
        const roles = (h.roles || []).map(r => r.toLowerCase());
        if (roles.includes('mage') || roles.includes('support')) magicCount += 1.5;
        else if (roles.includes('marksman') || roles.includes('assassin')) physCount += 1.5;
        else { physCount += 1; magicCount += 0.5; }
      });
      const totalDmg = Math.max(1, physCount + magicCount);
      const physPct = Math.round((physCount / totalDmg) * 100);
      const magicPct = 100 - physPct;

      // 2. CC & Frontline
      let ccScore = 0;
      let frontlineScore = 0;
      allies.forEach(h => {
        const roles = (h.roles || []).map(r => r.toLowerCase());
        if (roles.includes('tank')) { ccScore += 3; frontlineScore += 4; }
        if (roles.includes('fighter')) { ccScore += 2; frontlineScore += 3; }
        if (roles.includes('mage')) { ccScore += 2.5; frontlineScore += 0.5; }
        if (roles.includes('support')) { ccScore += 2; frontlineScore += 1; }
      });

      // 3. Lane Coverage
      const coveredLanes = new Set();
      const manager = window.publicMetaApp || window.EclipseApp?.mlbbData || window.EclipseApp?.mlbbManager;
      allies.forEach(h => {
        const lanes = manager?.heroLanes ? manager.heroLanes(h) : (h.lanes || []);
        lanes.forEach(l => coveredLanes.add(String(l).toLowerCase()));
      });
      const requiredLanes = ['exp', 'jungle', 'mid', 'gold', 'roam'];
      const missingLanes = requiredLanes.filter(l => !coveredLanes.has(l));

      // 4. Counter Pick Suggestions (against chosen enemies)
      const allHeroes = this.getHeroCatalog();
      const metaTiers = this.getMetaTiers();
      const takenIds = new Set([...allies.map(a => Number(a.id || a.heroId)), ...enemies.map(e => Number(e.id || e.heroId))]);

      // Find heroes that have high tiers or good matchup
      const counterSuggestions = allHeroes
        .filter(h => !takenIds.has(Number(h.id || h.heroId)))
        .map(h => {
          let score = 0;
          const heroId = Number(h.id || h.heroId);
          const tierRow = metaTiers.find(m => Number(m.heroId) === heroId || m.name === h.name);
          if (tierRow) {
            if (tierRow.tier === 'SS') score += 5;
            if (tierRow.tier === 'S') score += 3.5;
            if (tierRow.tier === 'A') score += 2;
          }
          // If enemy has Squishies (Marksman/Mage) and this hero is Assassin -> bonus
          if (enemies.some(e => (e.roles || []).some(r => ['marksman', 'mage'].includes(r.toLowerCase())))) {
            if ((h.roles || []).some(r => r.toLowerCase() === 'assassin')) score += 3;
          }
          // If enemy has Mobile heroes and this hero has Hard CC (Tank/Support)
          if ((h.roles || []).some(r => ['tank', 'support'].includes(r.toLowerCase()))) score += 2;
          return { hero: h, score, tier: tierRow?.tier || 'A' };
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, 4);

      let balanceWarning = '';
      if (allies.length >= 3) {
        if (physPct >= 85) balanceWarning = '⚠️ Jamoangizda deyarli faqat Physical zarar. Raqib Armor to‘plasa samaradorlik tushadi — Magic zarar qo‘shing!';
        else if (magicPct >= 80) balanceWarning = '⚠️ Jamoangizda Magic zarar ko‘p. Raqib Magic Defense olsa qiyinlashadi — Physical AD qahramon kerak.';
        else if (frontlineScore < 3) balanceWarning = '⚠️ Frontline (Tank/Fighter) yetishmayapti. Jamoa janglarida himoyachi qahramon oling.';
      }

      // Check active Blueprint triggers
      let blueprintCardHtml = '';
      const bp = this.selectedBlueprint ? this.blueprints.find(b => b.id === this.selectedBlueprint) : null;
      const enemyHeroNames = enemies.map(h => (h.name || '').toLowerCase());

      if (bp) {
        const triggered = (bp.ifThenRules || []).filter(r => enemyHeroNames.includes(r.trigger.toLowerCase()));
        blueprintCardHtml = `
          <div class="draft-card draft-blueprint-card" style="grid-column: 1 / -1; background: linear-gradient(135deg, rgba(228, 196, 110, 0.08) 0%, rgba(13, 15, 20, 0.95) 100%); border: 1px solid rgba(228, 196, 110, 0.35);">
            <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:0.5rem;">
              <span class="badge" style="background:rgba(228, 196, 110, 0.2); color:var(--primary); font-size:0.7rem; font-weight:700;"><i class="fa-solid fa-chess"></i> FAOL DRAFT BLUEPRINT</span>
              <strong style="color:#fff; font-size:1.05rem;">${bp.name}</strong>
            </div>
            <p style="font-size:0.82rem; color:var(--text-secondary); margin:0 0 0.6rem 0;">${bp.roleFocus}</p>
            <div style="display:flex; flex-wrap:wrap; gap:1.5rem; font-size:0.8rem; margin-bottom:0.5rem;">
              <div><strong style="color:var(--text-muted);">Tavsiya Banlar:</strong> <span style="color:#f87171;">${bp.recommendedBans.join(', ')}</span></div>
              <div><strong style="color:var(--text-muted);">Asosiy tanlovlar:</strong> <span style="color:#38bdf8;">${bp.recommendedPicks.join(', ')}</span></div>
            </div>
            ${triggered.length ? `
              <div style="background:rgba(239, 68, 68, 0.15); border:1px solid rgba(239, 68, 68, 0.4); border-radius:6px; padding:0.5rem 0.8rem; margin-top:0.4rem;">
                <span style="font-size:0.75rem; color:#fca5a5; font-weight:700;"><i class="fa-solid fa-triangle-exclamation"></i> Taktik javob qoidasi faollashdi:</span>
                <ul style="margin:0.25rem 0 0 1.2rem; padding:0; font-size:0.8rem; color:#fee2e2;">
                  ${triggered.map(t => `<li><strong>Raqib ${t.trigger} oldi:</strong> ${t.counter}</li>`).join('')}
                </ul>
              </div>
            ` : ''}
          </div>
        `;
      }

      container.innerHTML = `
        <div class="draft-analytics-grid">
          ${blueprintCardHtml}
          <!-- Damage Balance Bar -->
          <div class="draft-card">
            <h4><i class="fa-solid fa-scale-balanced" style="color:var(--primary);"></i> Zarar balansi</h4>
            <div class="draft-dmg-bar">
              <div class="draft-dmg-fill is-phys" style="width:${physPct}%;"><span>${physPct}% Phys</span></div>
              <div class="draft-dmg-fill is-magic" style="width:${magicPct}%;"><span>${magicPct}% Magic</span></div>
            </div>
            ${balanceWarning ? `<p class="draft-warning-pill">${balanceWarning}</p>` : '<p class="draft-ok-pill"><i class="fa-solid fa-check"></i> Zarar balansi barqaror.</p>'}
          </div>

          <!-- Lane Coverage -->
          <div class="draft-card">
            <h4><i class="fa-solid fa-map-location-dot" style="color:#4ee2db;"></i> Layn qamrovi</h4>
            <div class="draft-lane-badges">
              ${requiredLanes.map(lane => {
                const isCovered = coveredLanes.has(lane);
                return `<span class="draft-lane-badge ${isCovered ? 'is-ok' : 'is-missing'}">${isCovered ? '✓' : '✗'} ${lane.toUpperCase()}</span>`;
              }).join('')}
            </div>
            <p class="draft-subtext">${missingLanes.length ? `Yetishmayotgan laynlar: <strong>${missingLanes.join(', ').toUpperCase()}</strong>` : 'Barcha 5 ta layn to‘liq qamrab olindi.'}</p>
          </div>

          <!-- Counter Pick Recommendations -->
          <div class="draft-card draft-card--wide">
            <h4><i class="fa-solid fa-crosshairs" style="color:#f87171;"></i> Tavsiya etilgan Counter-Picklar</h4>
            <div class="draft-rec-grid">
              ${counterSuggestions.map(cs => {
                const h = cs.hero;
                const portrait = h.images?.minimap || h.images?.portrait || '';
                const recLanes = manager?.heroLanesLabels ? manager.heroLanesLabels(h) : (h.lanes || []);
                const recLaneLabel = recLanes.join(' · ') || h.roles?.join(' · ') || '';
                const heroId = Number(h.id || h.heroId);
                return `
                  <div class="draft-rec-item" data-pick-suggest="${heroId}" data-hero-name="${this.escape(h.name)}">
                    <div class="draft-rec-avatar">
                      ${portrait ? `<img src="${this.escape(portrait)}" alt="${this.escape(h.name)}" loading="lazy" decoding="async">` : `<span>${this.escape(h.name.slice(0, 2))}</span>`}
                      <span class="draft-rec-tier is-${this.escape(cs.tier.toLowerCase())}">${this.escape(cs.tier)}</span>
                    </div>
                    <div>
                      <strong>${this.escape(h.name)}</strong>
                      <small>${this.escape(recLaneLabel)}</small>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        </div>
      `;

      // Quick pick suggested hero into ally team
      container.querySelectorAll('.draft-rec-item').forEach(item => {
        item.addEventListener('click', () => {
          const heroId = Number(item.dataset.pickSuggest);
          const hero = allHeroes.find(h => Number(h.id || h.heroId) === heroId || h.name === item.dataset.heroName);
          const firstEmptyAlly = this.allyPicks.findIndex(p => p === null);
          if (hero && firstEmptyAlly !== -1) {
            this.allyPicks[firstEmptyAlly] = hero;
            this.renderSlots();
            this.renderAnalysis();
          }
        });
      });
    }

    bindGlobalTriggers() {
      if (typeof document === 'undefined') return;
      if (DraftAssistant._globalTriggersBound) return;
      DraftAssistant._globalTriggersBound = true;

      document.addEventListener('click', (e) => {
        const draftBtn = e.target.closest('#draftAssistantBtn, .draft-trigger-btn');
        if (draftBtn) {
          e.preventDefault();
          e.stopPropagation();
          if (this.dialog?.open) {
            this.close();
          } else {
            this.open();
          }
          return;
        }

        const hotkeysTrigger = e.target.closest('#hotkeysTriggerBtn, .hotkeys-trigger-btn');
        if (hotkeysTrigger) {
          e.preventDefault();
          const dialog = document.getElementById('hotkeysDialog');
          if (dialog && !dialog.open) {
            if (typeof dialog.showModal === 'function') {
              dialog.showModal();
            } else {
              dialog.setAttribute('open', '');
            }
          }
          return;
        }

        const hotkeysClose = e.target.closest('#hotkeysCloseBtn, .hotkeys-close-btn');
        if (hotkeysClose) {
          e.preventDefault();
          const dialog = document.getElementById('hotkeysDialog');
          if (dialog) {
            if (typeof dialog.close === 'function') dialog.close();
            else dialog.removeAttribute('open');
          }
          return;
        }

        const hotkeysDialog = document.getElementById('hotkeysDialog');
        if (hotkeysDialog && e.target === hotkeysDialog) {
          if (typeof hotkeysDialog.close === 'function') hotkeysDialog.close();
          else hotkeysDialog.removeAttribute('open');
        }
      });

      document.addEventListener('keydown', (e) => {
        if (e.defaultPrevented || document.documentElement.classList.contains('access-locked')) return;
        const tag = e.target?.tagName?.toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) return;
        if (e.ctrlKey || e.metaKey || e.altKey) return;

        if (e.key === '?' || (e.shiftKey && e.key === '/')) {
          e.preventDefault();
          const dialog = document.getElementById('hotkeysDialog');
          if (dialog) {
            if (dialog.open) {
              if (typeof dialog.close === 'function') dialog.close();
              else dialog.removeAttribute('open');
            } else {
              if (typeof dialog.showModal === 'function') {
                dialog.showModal();
              } else {
                dialog.setAttribute('open', '');
              }
            }
          }
          return;
        }

        if (e.key === 'd' || e.key === 'D') {
          e.preventDefault();
          if (this.dialog?.open) {
            this.close();
          } else {
            this.open();
          }
          return;
        }

        if (e.key === 'Escape') {
          const hotkeys = document.getElementById('hotkeysDialog');
          if (hotkeys?.open) {
            if (typeof hotkeys.close === 'function') hotkeys.close();
            else hotkeys.removeAttribute('open');
          }
        }
      });
    }
  }

  if (typeof window !== 'undefined') {
    window.DraftAssistant = DraftAssistant;
    window.draftAssistant = new DraftAssistant();
    window.EclipseDraftHelper = window.draftAssistant;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { DraftAssistant };
  }
})();
