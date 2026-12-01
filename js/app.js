window.EclipseApp = {
  dataStore: null,
  heroDb: null,
  statsEngine: null,
  playerManager: null,
  matchManager: null,
  briefingManager: null,
  submissionManager: null,
  mlbbData: null,
  currentPeriod: 'week',
  currentAnalyticsMode: 'team5',
  selectedWeekDate: window.EclipseDateUtils?.today?.() || new Date().toLocaleDateString('en-CA'),

  async init() {
    this.dataStore = new window.DataStore();
    this.heroDb = new window.HeroDatabase();
    this.statsEngine = new window.StatsEngine(this.dataStore);
    this.playerManager = new window.PlayerManager(this.dataStore, this.statsEngine);
    this.matchManager = new window.MatchManager(this.dataStore, this.heroDb);
    this.authManager = new window.AuthManager(this.dataStore);
    this.cloudSync = new window.CloudSync(this.dataStore);
    this.mlbbData = new window.MlbbDataManager(this.authManager, this.dataStore, this.heroDb, this.cloudSync);
    this.briefingManager = new window.BriefingManager(this.authManager, this.mlbbData, this.dataStore);
    this.submissionManager = new window.SubmissionManager(this.authManager, this.dataStore, this.heroDb, this.cloudSync);
    const savedAnalyticsMode = localStorage.getItem('eclipse_analytics_mode');
    if (savedAnalyticsMode === 'team5' || savedAnalyticsMode === 'squad') this.currentAnalyticsMode = savedAnalyticsMode;
    this.authManager.lockViewerSurface?.();

    this.bindSidebarNav();
    this.bindMobileNav();
    this.bindAnalyticsScopeToggle();
    this.bindStatsTabs();
    this.bindSettings();
    this.bindKeyboardShortcuts();
    this.bindQolControls();
    this.initMotion();

    return this.openTeamSpace();
  },

  async openTeamSpace() {
    const hasViewerAccess = await this.authManager.ensureViewerAccess({ onRetry: () => this.openTeamSpace() });
    if (!hasViewerAccess) return;
    document.documentElement.classList.remove('access-locked');
    document.getElementById('accessBootstrap')?.setAttribute('hidden', '');
    this.openLocation();
    if (!this.boundLocation) {
      window.addEventListener('popstate', () => this.openLocation());
      this.boundLocation = true;
    }
    this.bindForegroundRefresh();

    // Background cloud sync down if configured
    if (this.cloudSync.isConfigured()) {
      this.cloudSync.syncDown().then(updated => {
        if (updated) {
          this.rebuildHeroDatabase();
          // Do not pull the user away if they already opened another page
          // while the initial background sync was still finishing.
          const activeSection = document.querySelector('.page-section.active');
          if (!activeSection || activeSection.id === 'page-dashboard') {
            this.navigate('dashboard');
          }
          if (window.showToast) window.showToast("Eng so'nggi ma'lumotlar bulutdan yangilandi ☁️", "info");
        }
      }).finally(() => this.mlbbData.warmCatalog());
    } else this.mlbbData.warmCatalog();
  },

  rebuildHeroDatabase() {
    this.heroDb = new window.HeroDatabase();
    if (this.matchManager) this.matchManager.heroDb = this.heroDb;
    if (this.submissionManager) this.submissionManager.heroDb = this.heroDb;
    if (this.mlbbData) this.mlbbData.heroDb = this.heroDb;
    return this.heroDb;
  },

  bindForegroundRefresh() {
    this.foregroundInputGeneration = 0;
    document.addEventListener('input', () => { this.foregroundInputGeneration++; });
    document.addEventListener('change', () => { this.foregroundInputGeneration++; });
    const refresh = () => this.refreshForeground();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
    this.cloudSync.subscribe(snapshot => {
      const label = document.getElementById('foregroundSyncStatus');
      if (!label) return;
      label.textContent = snapshot.pending ? 'Yuborilmagan o‘zgarish bor' : snapshot.syncing ? 'Yangilanmoqda…' : snapshot.state === 'locked' ? 'Qayta kirish kerak' : snapshot.state === 'conflict' ? 'Sync: variant tanlang' : ['error', 'offline'].includes(snapshot.state) ? 'Yangilash amalga oshmadi' : snapshot.lastSync ? `Yangilandi: ${new Date(snapshot.lastSync).toLocaleTimeString('uz-UZ', { hour: '2-digit', minute: '2-digit' })}` : 'Hali yangilanmagan';
    });
  },

  async refreshForeground() {
    const page = document.querySelector('.page-section.active')?.id;
    const safePages = ['page-dashboard', 'page-match-history', 'page-statistics'];
    const editing = () => document.querySelector('dialog[open], #modalOverlay[aria-hidden="false"]') || document.activeElement?.matches('input,textarea,select');
    if (document.hidden || !safePages.includes(page) || editing() || this.cloudSync.isSyncing || this.cloudSync.getStatus().pending || Date.now() - (this.lastForegroundCheck || 0) < 60_000) return;
    this.lastForegroundCheck = Date.now();
    const generation = this.foregroundInputGeneration;
    if (!await this.cloudSync.syncDown()) return;
    this.rebuildHeroDatabase();
    if (document.querySelector('.page-section.active')?.id !== page || generation !== this.foregroundInputGeneration || editing()) return;
    const matches = this.dataStore.getMatches();
    if (page === 'page-dashboard') this.renderDashboard(matches, this.dataStore.getActivePlayers());
    else if (page === 'page-statistics') {
      this.renderStatistics(this.currentPeriod, document.getElementById('statsDateFrom')?.value, document.getElementById('statsDateTo')?.value);
    } else {
      this.renderFilteredHistory();
    }
  },

  initMotion() {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || !window.IntersectionObserver) return;
    document.documentElement.classList.add('motion-ready');
    this.motionObserver = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('is-motion-visible');
        this.motionObserver.unobserve(entry.target);
      });
    }, { threshold: 0.08, rootMargin: '0px 0px -7% 0px' });
  },

  refreshMotion(root = document) {
    if (!this.motionObserver) return;
    const selectors = [
      '.eclipse-identity', '.stat-card', '.form-pulse', '.match-insights', '.briefing-hero',
      '.briefing-panel', '.briefing-admin', '.player-card', '.records-section',
      '.command-module', '.analytics-section-heading', '.analytics-scope-console',
      '.analytics-scope-comparison', '.data-readiness', '.party-distribution', '.archived-roster',
      '.submission-hero', '.submission-panel', '.submission-card',
      '.meta-lab-hero', '.meta-tier-console', '.meta-hero-library', '.meta-patch-feature', '.meta-patch-signals'
    ].join(',');
    root.querySelectorAll(selectors).forEach((element, index) => {
      if (element.dataset.motionReady === 'true') return;
      element.dataset.motionReady = 'true';
      element.classList.add('motion-reveal');
      element.style.setProperty('--motion-order', String(index % 6));
      this.motionObserver.observe(element);
    });
  },

  bindSidebarNav() {
    document.querySelectorAll('.sidebar-nav .nav-item, .mobile-dock .mobile-dock__item[data-page]').forEach(el => {
      el.addEventListener('click', (e) => {
        e.preventDefault();
        const page = el.getAttribute('data-page');
        if (page) {
          this.navigate(page);
          document.getElementById('sidebar')?.classList.remove('open');
          document.getElementById('sidebarOverlay')?.classList.remove('active');
          document.getElementById('sidebarOverlay')?.setAttribute('aria-hidden', 'true');
          document.getElementById('hamburgerBtn')?.setAttribute('aria-expanded', 'false');
        }
      });
    });
  },

  bindMobileNav() {
    const hamburgerBtn = document.getElementById('hamburgerBtn');
    const sidebar = document.getElementById('sidebar');
    const overlay = document.getElementById('sidebarOverlay');
    const topCloseBtn = document.getElementById('sidebarCloseBtn');
    const footerCloseBtn = document.getElementById('sidebarFooterCloseBtn');
    const appContainer = document.querySelector('.app-container');
    window.matchMedia?.('(max-width: 768px)').addEventListener?.('change', () => {
      if (document.getElementById('page-match-history')?.classList.contains('active')) this.renderFilteredHistory();
    });
    const upload = document.getElementById('mobileMatchUpload');
    document.getElementById('mobileDockAction')?.addEventListener('click', () => {
      if (!upload || !this.authManager.isAdmin()) return;
      const opening = this.openMobileMatchEntry();
      if (!opening) return;
      upload.value = '';
      try { upload.click(); } catch (_) { /* Use the visible picker on the scan page. */ }
    });
    upload?.addEventListener('change', async () => {
      const files = Array.from(upload.files || []);
      upload.value = '';
      if (!files.length || !this.authManager.isAdmin()) return;
      await this.mobileMatchEntry;
      if (!this.authManager.isAdmin() || !document.getElementById('page-submissions')?.classList.contains('active')
          || this.submissionManager.editingSubmission || this.submissionManager.linkedSubmissionId != null) return;
      const form = document.querySelector('#submissionContainer #practiceSubmissionForm');
      if (form) this.submissionManager.readImages(files, 0);
    });

    const isMobile = () => (typeof window !== 'undefined' && window.innerWidth <= 768);

    const closeSidebar = () => {
      if (sidebar) {
        sidebar.classList.remove('open', 'active');
      }
      if (overlay) {
        overlay.classList.remove('active');
        overlay.setAttribute('aria-hidden', 'true');
      }
      if (hamburgerBtn) {
        hamburgerBtn.setAttribute('aria-expanded', 'false');
      }
      if (!isMobile() && appContainer) {
        appContainer.classList.add('sidebar-collapsed');
        try { localStorage.setItem('eclipse_sidebar_collapsed', 'true'); } catch (_) {}
      }
    };

    const openSidebar = () => {
      if (isMobile()) {
        sidebar?.classList.add('open');
        overlay?.classList.add('active');
        overlay?.setAttribute('aria-hidden', 'false');
        hamburgerBtn?.setAttribute('aria-expanded', 'true');
      } else {
        appContainer?.classList.remove('sidebar-collapsed');
        try { localStorage.removeItem('eclipse_sidebar_collapsed'); } catch (_) {}
        hamburgerBtn?.setAttribute('aria-expanded', 'true');
      }
    };

    const toggleSidebar = () => {
      if (isMobile()) {
        const isOpen = sidebar?.classList.contains('open');
        if (isOpen) closeSidebar();
        else openSidebar();
      } else {
        const isCollapsed = appContainer?.classList.contains('sidebar-collapsed');
        if (isCollapsed) openSidebar();
        else closeSidebar();
      }
    };

    // Restore desktop collapsed preference if saved
    try {
      if (!isMobile() && localStorage.getItem('eclipse_sidebar_collapsed') === 'true') {
        appContainer?.classList.add('sidebar-collapsed');
        hamburgerBtn?.setAttribute('aria-expanded', 'false');
      }
    } catch (_) {}

    hamburgerBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleSidebar();
    });

    topCloseBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      closeSidebar();
    });

    footerCloseBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      closeSidebar();
    });

    overlay?.addEventListener('click', () => {
      closeSidebar();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && sidebar?.classList.contains('open')) {
        closeSidebar();
      }
    });

    // Mobile touch swipe left to close
    let touchStartX = 0;
    sidebar?.addEventListener('touchstart', (e) => {
      touchStartX = e.changedTouches?.[0]?.clientX || 0;
    }, { passive: true });

    sidebar?.addEventListener('touchend', (e) => {
      const touchEndX = e.changedTouches?.[0]?.clientX || 0;
      if (touchStartX - touchEndX > 50) {
        closeSidebar();
      }
    }, { passive: true });
  },

  bindAnalyticsScopeToggle() {
    this.updateAnalyticsScopeControl();
    for (const id of ['analyticsScopeToggle', 'teamContextToggle']) {
      const toggle = document.getElementById(id);
      if (!toggle) continue;
      toggle.addEventListener('click', () => {
      this.currentAnalyticsMode = this.currentAnalyticsMode === 'team5' ? 'squad' : 'team5';
      localStorage.setItem('eclipse_analytics_mode', this.currentAnalyticsMode);
      this.updateAnalyticsScopeControl();

      if (id === 'teamContextToggle') {
        const page = document.querySelector('.page-section.active')?.id.replace('page-', '');
        if (page === 'player-profile' && this.currentProfileId) this.showPlayerProfile(this.currentProfileId);
        else if (page === 'match-history') { this.writeHistoryLocation(); this.renderFilteredHistory(); }
        else if (page) this.navigate(page);
        return;
      }

      const customFrom = document.getElementById('statsDateFrom')?.value;
      const customTo = document.getElementById('statsDateTo')?.value;
      if (this.currentPeriod === 'custom' && customFrom && customTo) {
        this.renderStatistics('custom', customFrom, customTo);
      } else {
        this.renderStatistics(this.currentPeriod === 'custom' ? 'all' : this.currentPeriod);
      }
      requestAnimationFrame(() => this.refreshMotion(document.getElementById('page-statistics') || document));
    });
    }
  },

  updateAnalyticsScopeControl() {
    if (!this.dataStore) return;
    const allMatches = this.dataStore.getMatches();
    const teamCount = this.getAnalyticsMatches(allMatches, 'team5').length;
    const squadCount = this.getAnalyticsMatches(allMatches, 'squad').length;
    const isSquad = this.currentAnalyticsMode === 'squad';
    for (const [boxId, prefix, teamId, squadId] of [
      ['analyticsScopeConsole', 'analyticsScope', 'analyticsTeamCount', 'analyticsSquadCount'],
      ['teamContextBar', 'teamContext', 'teamContextTeamCount', 'teamContextSquadCount']
    ]) {
    const consoleBox = document.getElementById(boxId);
    const toggle = document.getElementById(`${prefix}Toggle`);
    if (!consoleBox || !toggle) continue;
    consoleBox.dataset.mode = isSquad ? 'squad' : 'team5';
    toggle.setAttribute('aria-checked', String(isSquad));
    toggle.setAttribute('aria-label', isSquad
      ? 'Practice Lite statistikasi tanlangan. Team 5 statistikasiga o‘tish'
      : 'Team 5 statistikasi tanlangan. Practice Lite statistikasiga o‘tish');
    const title = document.getElementById(`${prefix}Title`);
    const description = document.getElementById(`${prefix}Description`);
    const teamCounter = document.getElementById(teamId);
    const squadCounter = document.getElementById(squadId);
    if (title) title.textContent = isSquad ? 'Practice Lite statistikasi' : 'Team 5 statistikasi';
    if (description) description.textContent = isSquad
      ? '1–4 nafar Eclipse o‘yinchisi qatnashgan matchlar. Guest natijalari individual reytingga qo‘shilmaydi.'
      : 'Faqat to‘liq 5 kishilik Eclipse tarkibi qatnashgan matchlar.';
    if (teamCounter) teamCounter.textContent = `${teamCount} match jami`;
    if (squadCounter) squadCounter.textContent = `${squadCount} match jami`;
    }
  },

  bindStatsTabs() {
    const tabsContainer = document.getElementById('statsTabs');
    const customRangeBox = document.getElementById('customDateRange');
    const applyCustomBtn = document.getElementById('applyCustomRange');
    const weekCalendarBox = document.getElementById('weekCalendarBox');
    const statsWeekPicker = document.getElementById('statsWeekPicker');
    const prevWeekBtn = document.getElementById('prevWeekBtn');
    const nextWeekBtn = document.getElementById('nextWeekBtn');

    if (statsWeekPicker) {
      statsWeekPicker.value = this.selectedWeekDate;
      statsWeekPicker.addEventListener('change', (e) => {
        if (e.target.value) {
          this.selectedWeekDate = e.target.value;
          this.renderStatistics('week');
        }
      });
    }

    if (prevWeekBtn) {
      prevWeekBtn.addEventListener('click', () => {
        this.selectedWeekDate = window.EclipseDateUtils?.addDays?.(this.selectedWeekDate, -7) || this.selectedWeekDate;
        if (statsWeekPicker) statsWeekPicker.value = this.selectedWeekDate;
        this.renderStatistics('week');
      });
    }

    if (nextWeekBtn) {
      nextWeekBtn.addEventListener('click', () => {
        this.selectedWeekDate = window.EclipseDateUtils?.addDays?.(this.selectedWeekDate, 7) || this.selectedWeekDate;
        if (statsWeekPicker) statsWeekPicker.value = this.selectedWeekDate;
        this.renderStatistics('week');
      });
    }

    if (tabsContainer) {
      const tabs = [...tabsContainer.querySelectorAll('.tab-btn')];
      const activateTab = btn => {
        tabs.forEach(b => {
          b.classList.remove('active');
          b.setAttribute('aria-selected', 'false');
          b.tabIndex = -1;
        });
        btn.classList.add('active');
        btn.setAttribute('aria-selected', 'true');
        btn.tabIndex = 0;
        const statsPanel = document.getElementById('statsContent');
        if (statsPanel && btn.id) statsPanel.setAttribute('aria-labelledby', btn.id);

        const period = btn.getAttribute('data-period');
        this.currentPeriod = period;

        if (period === 'custom') {
          if (customRangeBox) customRangeBox.classList.remove('hidden');
          if (weekCalendarBox) weekCalendarBox.classList.add('hidden');
        } else if (period === 'week') {
          if (customRangeBox) customRangeBox.classList.add('hidden');
          if (weekCalendarBox) weekCalendarBox.classList.remove('hidden');
          this.renderStatistics('week');
        } else {
          if (customRangeBox) customRangeBox.classList.add('hidden');
          if (weekCalendarBox) weekCalendarBox.classList.add('hidden');
          this.renderStatistics(period);
        }
      };

      tabs.forEach((btn, index) => {
        btn.tabIndex = btn.getAttribute('aria-selected') === 'true' ? 0 : -1;
        btn.addEventListener('click', () => {
          activateTab(btn);
        });
        btn.addEventListener('keydown', event => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
          event.preventDefault();
          const direction = event.key === 'ArrowRight' ? 1 : -1;
          const nextTab = tabs[(index + direction + tabs.length) % tabs.length];
          nextTab.focus();
          activateTab(nextTab);
        });
      });
    }

    if (applyCustomBtn) {
      applyCustomBtn.addEventListener('click', () => {
        const from = document.getElementById('statsDateFrom').value;
        const to = document.getElementById('statsDateTo').value;
        if (!from || !to) {
          window.showToast('Boshlanish va tugash sanasini tanlang.', 'warning');
          return;
        }
        this.renderStatistics('custom', from, to);
      });
    }
  },

  bindSettings() {
    document.getElementById('revokeSessionsBtn')?.addEventListener('click', async event => {
      if (!this.authManager.isAdmin() || !window.confirm('Siz va barcha jamoadoshlar barcha qurilmalarda qayta parol kiritishi kerak bo‘ladi. Davom etilsinmi?')) return;
      const button = event.currentTarget; button.disabled = true;
      try {
        const response = await fetch('/api/auth', { method: 'PATCH', headers: { Authorization: `Bearer ${this.authManager.getToken()}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'revoke_all' }), signal: AbortSignal.timeout(15000) });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Sessiyalar bekor qilinmadi.');
        [this.authManager.TOKEN_KEY, this.authManager.SESSION_KEY, this.authManager.VIEWER_TOKEN_KEY].forEach(key => sessionStorage.removeItem(key));
        window.location.reload();
      } catch (error) { window.showToast(error.message, 'error'); }
      finally { button.disabled = false; }
    });
    document.getElementById('fullBackupBtn')?.addEventListener('click', async event => {
      if (!this.authManager.isAdmin()) return window.showToast('Admin sifatida kiring.', 'warning');
      const button = event.currentTarget;
      button.disabled = true;
      try {
        const response = await fetch('/api/backup', {
          headers: { Authorization: `Bearer ${this.authManager.getToken()}` },
          cache: 'no-store', signal: AbortSignal.timeout(20000)
        });
        const data = await response.json();
        if (!response.ok || data.format !== 'eclipse-team-backup-v1' || !data.state?.files?.['eclipse_data.json']) {
          throw new Error(data.error || 'To‘liq zaxira qaytmadi.');
        }
        const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = `eclipse_team_full_${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        window.showToast('To‘liq jamoa zaxirasini yuklab olish boshlandi.', 'success');
      } catch (error) {
        window.showToast(error.message || 'Zaxirani yuklab bo‘lmadi.', 'error');
      } finally { button.disabled = false; }
    });
    const exportBtn = document.getElementById('exportBtn');
    const importBtn = document.getElementById('importBtn');
    const importFile = document.getElementById('importFile');
    const clearBtn = document.getElementById('clearBtn');

    if (exportBtn) {
      exportBtn.addEventListener('click', () => {
        const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(this.dataStore.exportData());
        const downloadAnchor = document.createElement('a');
        downloadAnchor.setAttribute("href", dataStr);
        downloadAnchor.setAttribute("download", `eclipse_esports_stats_${new Date().toISOString().split('T')[0]}.json`);
        document.body.appendChild(downloadAnchor);
        downloadAnchor.click();
        downloadAnchor.remove();
        window.showToast('Shu brauzerdagi statistika nusxasini yuklab olish boshlandi.', 'success');
      });
    }

    const cancelImport = document.getElementById('cancelImportBtn');
    const preview = document.getElementById('restorePreview');
    let restoreFile = null;
    let restoreGeneration = 0;
    const resetPreview = () => {
      restoreGeneration++;
      restoreFile = null;
      importFile.value = '';
      preview.textContent = '';
      importBtn.disabled = cancelImport.disabled = true;
    };
    importFile?.addEventListener('change', async () => {
      const file = importFile.files[0];
      const generation = ++restoreGeneration;
      restoreFile = null;
      preview.textContent = file ? 'Fayl tekshirilmoqda…' : '';
      importBtn.disabled = true;
      cancelImport.disabled = !file;
      if (!file) return;
      try {
        const raw = await file.text();
        const data = JSON.parse(raw);
        if (generation !== restoreGeneration) return;
        if (data?.format === 'eclipse-team-backup-v1') {
          preview.textContent = 'To‘liq jamoa zaxirasi. Serverda scripts/team-restore.mjs orqali avval o‘zgarishlar ko‘riladi, keyin tiklanadi. Yo‘riqnoma BACKUP-MAC.md faylida.';
          return;
        }
        if (!Array.isArray(data?.matches) || !Array.isArray(data?.players) || data.format || data.state) throw new Error();
        const date = typeof data.exportedAt === 'string' && Number.isFinite(Date.parse(data.exportedAt))
          ? new Date(data.exportedAt).toLocaleString('uz-UZ') : 'sana ko‘rsatilmagan';
        preview.textContent = `Statistika JSON · ${date} · ${data.matches.length} match · ${data.players.length} o‘yinchi. Tasdiqlasangiz, shu brauzerdagi statistika almashtiriladi va o‘zgarishlar serverga sinxronlanadi.`;
        restoreFile = raw;
        importBtn.disabled = false;
      } catch {
        if (generation === restoreGeneration) preview.textContent = 'Statistika JSON faylini o‘qib bo‘lmadi.';
      }
    });
    cancelImport?.addEventListener('click', resetPreview);
    importBtn?.addEventListener('click', () => {
      if (!restoreFile || !this.authManager.isAdmin()) return;
      if (!this.dataStore.importData(restoreFile)) {
        preview.textContent = this.dataStore.lastImportError || 'Zaxira faylini tiklab bo‘lmadi.';
        return;
      }
      resetPreview();
      this.rebuildHeroDatabase();
      void this.cloudSync?.syncUp?.();
      window.showToast('Statistika tiklandi. Sinxronlash holati yuqorida chiqadi.', 'success');
    });
    document.getElementById('settingsThemeBtn')?.addEventListener('click', () => window.eclipseTheme?.openModal());
    document.getElementById('settingsWidgetsBtn')?.addEventListener('click', () => document.getElementById('customizeWidgetsBtn')?.click());

    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        if (!this.authManager.isAdmin()) {
          this.authManager.showLoginModal();
          return;
        }
        if (confirm('Shu brauzerdagi statistika va yuborilmagan sinxronlash o‘zgarishlari tozalansinmi?')) {
          if (confirm('Yana bir bor tasdiqlang: matchlar, roster va custom herolar o‘chirilsinmi?')) {
            this.dataStore.clearAll();
            window.showToast('Mahalliy ma’lumotlar tozalandi.', 'warning');
            this.navigate('dashboard');
          }
        }
      });
    }

    // Cloud Sync Setting Handlers
    const forceSyncBtn = document.getElementById('forceSyncBtn');
    const cloudSyncStatus = document.getElementById('cloudSyncStatus');
    const cloudSyncBadge = document.getElementById('cloudSyncBadge');
    const syncConsole = document.getElementById('syncConsole');

    const renderSyncStatus = snapshot => {
      if (!snapshot || !cloudSyncStatus || !cloudSyncBadge || !syncConsole) return;
      const meta = {
        idle: ['Tekshirilmagan', 'Cloud holati keyingi syncda tekshiriladi.', 'fa-circle'],
        syncing: ['Sinxronlanmoqda', 'Mahalliy va cloud ma’lumotlari tekshirilmoqda...', 'fa-arrows-rotate fa-spin'],
        synced: ['Sinxron', snapshot.lastSync ? `Oxirgi sync: ${new Intl.DateTimeFormat('uz-UZ', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(snapshot.lastSync))}` : 'Cloud bilan sinxron.', 'fa-circle-check'],
        empty: ['Cloud bo‘sh', 'Cloud bazada hali jamoa ma’lumoti yo‘q.', 'fa-circle-minus'],
        offline: ['Offline', 'Internet qaytgach sinxronlashni qayta urining.', 'fa-wifi'],
        error: ['Xatolik', snapshot.error || 'Cloud bilan bog‘lanib bo‘lmadi.', 'fa-triangle-exclamation'],
        conflict: ['Tanlov kerak', 'Bir yozuv ikki qurilmada tahrirlangan. Sinxronlashni bosib saqlanadigan variantni tanlang.', 'fa-code-branch'],
        locked: ['Kirish kerak', snapshot.error || 'Cloud ma’lumoti himoyalangan.', 'fa-lock']
      }[snapshot.state] || ['Noma’lum', 'Cloud holati aniqlanmadi.', 'fa-circle-question'];
      syncConsole.dataset.state = snapshot.state;
      cloudSyncBadge.innerHTML = `<i class="fa-solid ${meta[2]}"></i> ${meta[0]}`;
      cloudSyncStatus.textContent = `${meta[1]}${snapshot.pending ? ' Lokal o‘zgarish yuborilmagan.' : ''}`;
      if (forceSyncBtn) forceSyncBtn.disabled = snapshot.syncing;
    };

    this.cloudSync.subscribe?.(renderSyncStatus);

    if (forceSyncBtn) {
      forceSyncBtn.addEventListener('click', async () => {
        forceSyncBtn.disabled = true;
        forceSyncBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Sinxronlanmoqda';
        if (this.cloudSync.getStatus().pending) await this.cloudSync.syncUp();
        else await this.cloudSync.syncDown();
        forceSyncBtn.disabled = false;
        forceSyncBtn.innerHTML = '<i class="fa-solid fa-rotate"></i> Sinxronlash';
      });
    }

  },

  bindKeyboardShortcuts() {
    document.addEventListener('keydown', (e) => {
      if (document.documentElement.dataset.viewerAccess === 'locked') return;
      if (e.key === 'Escape') {
        const hotkeys = document.getElementById('hotkeysDialog');
        if (hotkeys?.open) {
          if (typeof hotkeys.close === 'function') hotkeys.close();
          else hotkeys.removeAttribute('open');
          return;
        }
        const overlay = document.getElementById('modalOverlay');
        if (overlay?.getAttribute('aria-hidden') === 'false') {
          if (overlay.dataset.mandatory !== 'true') {
            this.authManager?.closeModal?.();
          }
          return;
        }
        const sidebar = document.getElementById('sidebar');
        if (sidebar?.classList.contains('open')) {
          sidebar.classList.remove('open', 'active');
          const sidebarOverlay = document.getElementById('sidebarOverlay');
          sidebarOverlay?.classList.remove('active');
          sidebarOverlay?.setAttribute('aria-hidden', 'true');
          document.getElementById('hamburgerBtn')?.setAttribute('aria-expanded', 'false');
          return;
        }
      }

      const tag = e.target.tagName.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const pages = ['dashboard', 'match-history', 'players', 'statistics', 'briefing'];
      const num = parseInt(e.key);
      if (num >= 1 && num <= pages.length) {
        e.preventDefault();
        this.navigate(pages[num - 1]);
        document.getElementById('sidebar')?.classList.remove('open');
        document.getElementById('sidebarOverlay')?.classList.remove('active');
        document.getElementById('sidebarOverlay')?.setAttribute('aria-hidden', 'true');
        document.getElementById('hamburgerBtn')?.setAttribute('aria-expanded', 'false');
        return;
      }

      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        this.editingMatchId = null;
        this.navigate('add-match');
        return;
      }

      if (e.key === 's' || e.key === 'S') {
        e.preventDefault();
        this.navigate('submissions');
        return;
      }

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
        window.draftAssistant?.open?.();
        return;
      }

    });
  },

  bindQolControls() {
    document.querySelectorAll('[data-navigate]').forEach(button => {
      button.addEventListener('click', () => this.navigate(button.dataset.navigate));
    });
    const hotkeysDialog = document.getElementById('hotkeysDialog');
    const triggerBtn = document.getElementById('hotkeysTriggerBtn');
    const closeBtn = document.getElementById('hotkeysCloseBtn');

    if (triggerBtn && hotkeysDialog) {
      triggerBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!hotkeysDialog.open) {
          if (typeof hotkeysDialog.showModal === 'function') {
            hotkeysDialog.showModal();
          } else {
            hotkeysDialog.setAttribute('open', '');
          }
        }
      });
    }

    if (closeBtn && hotkeysDialog) {
      closeBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (typeof hotkeysDialog.close === 'function') {
          hotkeysDialog.close();
        } else {
          hotkeysDialog.removeAttribute('open');
        }
      });
    }

    if (hotkeysDialog) {
      hotkeysDialog.addEventListener('click', (e) => {
        if (e.target === hotkeysDialog) {
          if (typeof hotkeysDialog.close === 'function') {
            hotkeysDialog.close();
          } else {
            hotkeysDialog.removeAttribute('open');
          }
        }
      });
    }

    // Changelog dialog triggers
    const changelogDialog = document.getElementById('changelogDialog');
    const changelogBtn = document.getElementById('versionChangelogBtn');
    const changelogCloseBtn = document.getElementById('changelogCloseBtn');

    if (changelogBtn && changelogDialog) {
      changelogBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.openChangelog();
      });
    }

    if (changelogCloseBtn && changelogDialog) {
      changelogCloseBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.closeChangelog();
      });
    }

    if (changelogDialog) {
      changelogDialog.addEventListener('click', (e) => {
        if (e.target === changelogDialog) {
          this.closeChangelog();
        }
      });
    }

    this.initWidgetManager();
  },

  initWidgetManager() {
    const WIDGET_CONFIG = [
      { id: 'widget-command', name: 'Jamoa Signali & Match', icon: 'fa-signal', default: true },
      { id: 'widget-constellation', name: 'Birga o‘ynagan juftliklar', icon: 'fa-circle-nodes', default: true },
      { id: 'widget-duration', name: 'Davomiylik bo‘yicha natijalar', icon: 'fa-stopwatch-20', default: true },
      { id: 'widget-coach', name: 'AI Coach & Maslahatlar', icon: 'fa-robot', default: true }
    ];

    const STORAGE_KEY = 'eclipse:dashboard_widgets';
    let savedSettings = {};
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) savedSettings = JSON.parse(stored);
    } catch (_) {}

    const isVisible = (id) => savedSettings[id] !== undefined ? !!savedSettings[id] : true;

    const applyVisibility = () => {
      WIDGET_CONFIG.forEach(w => {
        const el = document.getElementById(w.id);
        if (el) {
          el.style.display = isVisible(w.id) ? '' : 'none';
        }
      });
    };

    applyVisibility();
    this._applyWidgetVisibility = applyVisibility;

    const customizeBtn = document.getElementById('customizeWidgetsBtn');
    if (!customizeBtn) return;

    let dialog = document.getElementById('widgetManagerDialog');
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.id = 'widgetManagerDialog';
      dialog.className = 'widget-manager-dialog';
      dialog.setAttribute('aria-labelledby', 'widgetManagerTitle');
      document.body.appendChild(dialog);
    }

    const renderDialogContent = () => {
      dialog.innerHTML = `
        <div class="widget-manager-modal">
          <div class="theme-modal__header">
            <div>
              <p class="theme-modal__eyebrow">DASHBOARD // MODULAR UX</p>
              <h3 id="widgetManagerTitle"><i class="fa-solid fa-sliders" style="color:var(--primary);"></i> Vidjetlarni boshqarish</h3>
            </div>
            <button type="button" class="theme-modal__close" id="widgetModalCloseBtn" aria-label="Yopish"><kbd>Esc</kbd></button>
          </div>
          <div class="widget-toggle-list">
            ${WIDGET_CONFIG.map(w => {
              const active = isVisible(w.id);
              return `
                <div class="widget-toggle-item ${active ? 'is-active' : ''}" data-widget-id="${w.id}">
                  <span class="widget-toggle-label">
                    <i class="fa-solid ${w.icon}"></i>
                    <span>${w.name}</span>
                  </span>
                  <div class="widget-switch" aria-hidden="true"></div>
                </div>
              `;
            }).join('')}
          </div>
          <div class="theme-modal__footer" style="display:flex; justify-content:space-between; align-items:center;">
            <button type="button" class="btn btn-secondary" id="resetWidgetsBtn" style="font-size:0.75rem; padding:0.3rem 0.65rem;">Hammasini yoqish</button>
            <span style="font-size:0.75rem; color:var(--text-muted);">Avtomatik saqlanadi</span>
          </div>
        </div>
      `;

      dialog.querySelector('#widgetModalCloseBtn')?.addEventListener('click', () => dialog.close());
      dialog.addEventListener('click', e => {
        if (e.target === dialog) dialog.close();
      });

      dialog.querySelectorAll('.widget-toggle-item').forEach(item => {
        item.addEventListener('click', () => {
          const wId = item.dataset.widgetId;
          const current = isVisible(wId);
          savedSettings[wId] = !current;
          try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(savedSettings));
          } catch (_) {}
          item.classList.toggle('is-active', !current);
          applyVisibility();
          window.EclipseAudio?.playClick?.();
        });
      });

      dialog.querySelector('#resetWidgetsBtn')?.addEventListener('click', () => {
        WIDGET_CONFIG.forEach(w => { savedSettings[w.id] = true; });
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(savedSettings));
        } catch (_) {}
        renderDialogContent();
        applyVisibility();
        window.EclipseAudio?.playSuccess?.();
      });
    };

    customizeBtn.addEventListener('click', () => {
      renderDialogContent();
      if (typeof dialog.showModal === 'function') {
        dialog.showModal();
      } else {
        dialog.setAttribute('open', '');
      }
    });
  },

  RELEASES: [
    {
      "version": "v2.46.0",
      "date": "2026-12-01",
      "badge": "Hozirgi versiya",
      "title": "Match tekshiruvi va jamoa tahlili",
      "sections": [
        {
          "title": "Matchlar va jamoa",
          "icon": "fa-clipboard-check",
          "badge": "Yangilanishlar",
          "items": [
            "Bosh sahifadan tekshiruv kutayotgan qoralamaga o‘tish mumkin. Telegram’dagi «Holatini ko‘rish» tugmasi o‘sha qoralama bo‘yicha kapitanning qarorini yoki tekshiruv kutilayotganini ko‘rsatadi.",
            "Batch sahifasi shu brauzer varag‘ida yangilanganda juftlangan rasmlarning qoralamalari, tuzatishlar va yuborish holati tiklanadi.",
            "Matchlar tarixida sana, natija va tur filtrlarini birga ishlatish mumkin. O‘yinchi profilidan qaytilganda avvalgi tanlov saqlanadi.",
            "Qidiruv BattleID va o‘yinchining eski niki orqali ham ishlaydi. Kapitan roster profilida hero toifalarini belgilashi mumkin.",
            "Briefing qarorini haftalik fokusga o‘tkazish, Scouting tahlilini jamoaga ulashish va Meta Lab’da rosterning hero natijalarini ko‘rish mumkin.",
            "Sozlamalarda zaxira nusxa tarkibini importdan oldin ko‘rish va sinxronlashda farqlangan qiymatlarni solishtirish mumkin."
          ]
        }
      ]
    },
    {
      "version": "v2.45.0",
      "date": "2026-11-30",
      "badge": "Oldingi versiya",
      "title": "Match saqlash va Telegram qoralamalari",
      "sections": [
        {
          "title": "Matchlar va kirish",
          "icon": "fa-clipboard-check",
          "badge": "Yangilanishlar",
          "items": [
            "Bir xil BattleID bitta rasmiy matchga bog‘lanadi. Qo‘shimcha skandagi farqlarni kapitan solishtirib tasdiqlashi mumkin.",
            "Match saqlanganda tasdiq darhol chiqadi. Javob uzilsa, qayta yuborish saqlangan yozuvni qaytaradi.",
            "Kapitan sessiyasi vaqtinchalik aloqa xatosida saqlanadi. Qayta urinish Telegram havolasidagi o‘sha qoralamani ochadi.",
            "Scoreboard’dan o‘qilgan gold tasdiqlashda saqlanadi. Batch juftlashda qolgan rasmlar navbatda turadi.",
            "Mavjud matchni tahrirlashda qayta urinish match ID’si va mahalliy izohlarni tiklaydi.",
            "Telegram yuboruvchini qayd etadi, /qoralama orqali holatni ko‘rsatadi va vaqtinchalik uzilish haqida xabar beradi."
          ]
        }
      ]
    },
    {
      "version": "v2.44.0",
      "date": "2026-11-19",
      "badge": "Oldingi versiya",
      "title": "Match kiritish va tekshirish",
      "sections": [
        {
          "title": "Matchlar",
          "icon": "fa-clipboard-check",
          "badge": "Yangilanishlar",
          "items": [
            "Desktop formasida qatnashchi maydonlari panel kengligiga moslashadi. K/D/A, baho va medal to‘liq ko‘rinadi.",
            "Telegram’dagi «Saytda tahrirlash» tugmasi kirishdan keyin aynan yuborilgan qoralamani ochadi.",
            "AI qoralamasida noaniq qatorlar birinchi chiqadi. Roster yoki Guest tanlanganda statistika va qayta skanda qo‘lda tasdiqlangan tanlov saqlanadi.",
            "Mobil Matchlar tarixida scoreboard qator ichida ochiladi. BattleID’ni nusxalash va qidirish mumkin.",
            "Kapitanning mobil menyusidagi «Match qo‘shish» tugmasi skrinshot tanlashni ochadi."
          ]
        }
      ]
    },
    {
      "version": "v2.43.1",
      "date": "2026-11-19",
      "badge": "Oldingi versiya",
      "title": "Kapitan, OCR va Telegram",
      "sections": [
        {
          "title": "Match kiritish",
          "icon": "fa-clipboard-check",
          "badge": "Tuzatishlar",
          "items": [
            "Admin kiritgan matchlarda «Kim kiritmoqda?» maydoni Kapitan bo‘lib qoladi.",
            "OCR Shadow as always’ning klan tegli IGN yozuvini taniydi. Qisman o‘qilgan nom va statistika qo‘lda tekshirish uchun ko‘rsatiladi.",
            "Telegram’da yakka rasm, rasm fayli yoki albomdan qoralama yaratiladi. Data skrinshoti mos BattleID va rosterga biriktiriladi.",
            "Sekin AI urinishidan keyin zaxira modelga vaqt ajratiladi. Xizmat bandligi va vaqt tugashi alohida ko‘rsatiladi."
          ]
        }
      ]
    },
    {
      "version": "v2.43.0",
      "date": "2026-11-18",
      "badge": "Oldingi versiya",
      "title": "Yangi Progress, hero pool va tahlil",
      "sections": [
        {
          "title": "Jamoa va hero pool",
          "icon": "fa-users",
          "badge": "Roster",
          "items": [
            "Kapitan belgilagan Comfort, Backup va Learning herolari nomi bilan ko‘rinadi.",
            "Har bir o‘yinchi uchun match soni, WR va foydalanish ulushi tarixdan hisoblanadi. Tavsiya mezonlari ilovada ochiladi.",
            "Birga o‘ynagan juftliklar son, W/L va WR bilan ko‘rsatiladi. Tegishli matchlar satrdan ochiladi."
          ]
        },
        {
          "title": "Progress va Coach",
          "icon": "fa-chart-line",
          "badge": "Tahlil",
          "items": [
            "Progress sahifasi joriy va oldingi teng davrni natijalar, trend, ko‘rsatkichlar va matchlar orqali taqqoslaydi.",
            "Coach’da o‘yinchi va tayyor kuzatuvlar ko‘rinadi. Tafsilotlar shu joyda ochiladi.",
            "Haftalik fokus hamda tahrirlar tarixiga Progress ichidan kiriladi."
          ]
        },
        {
          "title": "Statistika va Meta Lab",
          "icon": "fa-chart-simple",
          "badge": "Ilova",
          "items": [
            "Forma grafigi o‘rniga shaxsiy davrlarni ochib taqqoslaydigan satrlar qo‘yildi.",
            "Maniac va Savage matchlari bitta filtrlanadigan ro‘yxatda chiqadi.",
            "Meta Lab yuqori qismi ixchamlandi. Rank, layn, qidiruv hamda ko‘rinish tanlovi tez ishlatiladi. Yangilanish uzilishi tafsilotlari ochiladi.",
            "Yuqoridagi Draft tugmasi bir marta bosilganda oynani ochadi."
          ]
        }
      ]
    },
    {
      "version": "v2.42.0",
      "date": "2026-11-18",
      "badge": "Oldingi versiya",
      "title": "Tarix yaxlitligi, aniq OCR va ishonchli hisobotlar",
      "sections": [
        {
          "title": "OCR va roster mosligi",
          "icon": "fa-images",
          "badge": "OCR",
          "items": [
            "Tasdiqlangan eski IGN’lar rosterga bog‘lanadi; guest Shadow va rosterdagi Shadow as always ajratiladi.",
            "Scoreboard va Data ekranlari bir matchga tegishliligi tekshiriladi. Noaniq hero qo‘lda tanlanadi, o‘qilmagan raqamlar taxmin bilan to‘ldirilmaydi.",
            "Lord/Turtle kiritish va OCR talabi olib tashlandi. Eski saqlangan qiymatlar saqlanadi."
          ]
        },
        {
          "title": "Tarix va saqlash",
          "icon": "fa-database",
          "badge": "Ma’lumotlar",
          "items": [
            "Parallel saqlash va backup’dan tiklash tekshiruvlari kuchaytirildi. Rasmiy matchlar tarixi hajm limitiga moslash uchun kesilmaydi.",
            "Xotira to‘lsa, qoralamalar va yuborilmagan o‘zgarishlar saqlanadi; sabab va qayta urinish imkoniyati ko‘rsatiladi.",
            "Tekshiruvdagi matchlar xatolar alohida tasdiqlanguncha statistikaga kiritilmaydi."
          ]
        },
        {
          "title": "Telegram va hisobotlar",
          "icon": "fa-brands fa-telegram",
          "badge": "Jamoa",
          "items": [
            "Webhook siri va ruxsatli Telegram ID’lar tekshiriladi; tasdiqlash va tahrirlash kapitan ID’siga bog‘langan.",
            "Bo‘sh roster va hero pool namunaviy ma’lumot bilan to‘ldirilmaydi. Comfort, Backup va Learning saqlangan toifalarni ko‘rsatadi.",
            "Noma’lum natija mag‘lubiyat deb sanalmaydi. Davomiylik va W/L’dan mag‘lubiyat sababi taxmin qilinmaydi."
          ]
        },
        {
          "title": "Yuklanish va qidiruv",
          "icon": "fa-bolt",
          "badge": "Ilova",
          "items": [
            "Ilova boshlanmasa yoki so‘rov uzoq kutilsa, qayta urinish ko‘rsatiladi.",
            "Match tarixi qidiruvi tez yozishni, amaldagi va arxivlangan roster nomlarini hisobga oladi. Sahifaga qaytilganda qidiruv va filtr saqlanadi.",
            "Yangi fayllar uchun kesh havolalari yangilanadi; skriptlarning yuklanish tartibi saqlanadi."
          ]
        }
      ]
    },
    {
      version: 'v2.41.0',
      date: '2026-11-15',
      badge: 'Oldingi versiya',
      title: 'Turso Serverless SQLite, Dual-Screenshot Fusion va Yagona Production Bundle',
      sections: [
        {
          title: 'Turso Serverless SQLite & Baza Himoyasi',
          icon: 'fa-database',
          badge: 'Database',
          items: [
            'Turso Serverless SQLite adapteri qo‘shildi. Turso sozlanganida u tanlanadi; Redis alternativ saqlash manbai bo‘lib qoladi.',
            'Tasdiqlangan ariza hujjatlari uchun saqlash soni cheklangan. Rasmiy matchlar tarixi kesilmaydi; hajm chegarasi oshsa saqlash to‘xtab, sabab ko‘rsatiladi.',
            'Brauzer xotirasi to‘lganda qoralamalar, backup va yuborilmagan o‘zgarishlar joy ochish uchun o‘chirilmaydi.'
          ]
        },
        {
          title: 'Dual-Screenshot Fusion & PNG Hero Matcher',
          icon: 'fa-images',
          badge: 'AI & OCR',
          items: [
            'Bir matchga tegishliligi tekshirilgan Scoreboard va Data ekranlari birlashtiriladi. O‘qilmagan ko‘rsatkichlar noma’lum bo‘lib qoladi.',
            'Hero matcher PNG skrinshotlarni ham o‘qiydi. Standart result portreti tekshiriladi; noaniq hero qo‘lda tanlanadi.',
            'OCR rasmda ko‘rinadigan ma’lumotlarni ajratadi; natija kapitan tekshiruvidan keyin rasmiy tarixga kiritiladi.'
          ]
        },
        {
          title: 'Production Bundle va Tartibli Yuklash',
          icon: 'fa-bolt',
          badge: 'Speed',
          items: [
            'Asosiy JS va CSS fayllari bundlelarga birlashtiriladi. Boshqa aktivlar alohida yuklanadi; real yuklanish tezligi o‘lchanmagan.',
            'Skriptlarning yuklanish tartibi saqlanadi. Ilova boshlanmasa, qayta urinish imkoniyati ko‘rsatiladi.'
          ]
        },
        {
          title: 'Telegram Bot: Qotib qolmaslik va Shaxsiy limit',
          icon: 'fa-brands fa-telegram',
          badge: 'Bot',
          items: [
            'Inline tugma amali tugagach, callback javobini yuborishga urinish bajariladi; yetkazilish Telegram va tarmoqqa bog‘liq.',
            'Bot limiti umumiy jamoa hisobidan har bir foydalanuvchining shaxsiy Telegram ID siga o‘tkazildi.'
          ]
        }
      ]
    },
    {
      version: 'v2.40.0',
      date: '2026-11-14',
      badge: 'Oldingi versiya',
      title: 'Roster & Guest Ajratish, Maniac/Savage Overflow Filtrlash va Bardoshli Batch',
      sections: [
        {
          title: 'Roster & Guest Qatʼiy Ajratish',
          icon: 'fa-user-shield',
          badge: 'Roster Matcher',
          items: [
            'Tasodifiy/begona (guest) o‘yinchilar endi hech qachon Eclipse asosiy tarkibi bilan adashtirilmaydi.',
            'Model taxmin qilgan matchedPlayerId tekshirilib, rasmiy rostdagi aʼzoga to‘liq mos kelmasa, qatʼiy null (guest) deb belgilanadi.',
            'Umumiy so‘zlar ("hero", "pub", "guest") filtrlanib, token mosliklari 5 ta harfdan ortiq yoki haqiqiy ismga asoslanadi.'
          ]
        },
        {
          title: 'Maniac & Savage Overflow Filtrlash',
          icon: 'fa-shield-halved',
          badge: 'Medals & Badges',
          items: [
            'MLBB highlight nishonlaridagi +5, +4, +2 kabi qo‘shimcha medal sanagichlari (overflow badges) endi Savage yoki Maniac deb o‘qilmaydi.',
            'O‘yin qoidasiga ko‘ra kamida 5 ta kill bo‘lmaguncha Savage, kamida 4 ta kill bo‘lmaguncha Maniac berilishi bloklandi.',
            'Savage va Maniac nishonlari aniq va soxta duplikatsiyalarsiz hisoblanadi.'
          ]
        },
        {
          title: 'Bardoshli Batch & Yagona Rasm Qabul Qilish',
          icon: 'fa-layer-group',
          badge: 'Batch Processing',
          items: [
            'Batch rejimida yagona (1 ta) skrinshot yuklanganda ham match avtomatik tarzda yaratiladi va navbatga qo‘shiladi.',
            'Rasmlarni juftlashda tarmoq xatosi yuz berganda ham zaxira usulida navbatga olinadi va hech qanday rasm yo‘qotilmaydi.'
          ]
        }
      ]
    },
    {
      version: 'v2.39.0',
      date: '2026-11-13',
      badge: 'Oldingi versiya',
      title: 'Gemini 3.5 AI Vision OCR yangilanishi va Bardoshli Batch Juftlash',
      sections: [
        {
          title: 'Gemini 3.5 Flash & Flash-Lite AI',
          icon: 'fa-wand-magic-sparkles',
          badge: 'AI Vision',
          items: [
            'Google AI Studio yangi avlod gemini-3.5-flash-lite va gemini-3.5-flash modellariga ulandi — skanerlash tezligi 4 barobar oshdi (o‘rtacha 3-5 soniya).',
            'MLBB Scoreboard va Damage skrinshotlaridan Battle ID, K/D/A, medal, davomiylik va natija 100% aniqlik bilan o‘qiladi.'
          ]
        },
        {
          title: 'Bardoshli Batch Juftlash (Resilient Fallback)',
          icon: 'fa-layer-group',
          badge: 'Batch Upload',
          items: [
            'Rasmlarni 5 tagacha match (10 ta skrinshot) qilib yuklashda to‘liq avtomatik Battle ID juftlash.',
            'Har qanday tarmoq yoki AI kechikishida ham rasmlar bloklanmaydi — zaxira juftlash orqali darhol navbatga olinadi.'
          ]
        }
      ]
    },
    {
      version: 'v2.38.0',
      date: '2026-11-13',
      badge: 'Oldingi versiya',
      title: 'Real Trio Matching, Matematik yaxlitlik muhri va Telegram Albom integratsiyasi',
      sections: [
        {
          title: 'Real Trio Matching & Asl Ismlar',
          icon: 'fa-users',
          badge: 'Roster',
          items: [
            'Jamoaning 6 nafar asosiy a’zosi (Husniddin, Sanjar, Ulug‘bek, Shohruh, Otabek, Nabixo‘ja) tizimga doimiy bog‘landi — IGN o‘zgarganda ham haqiqiy ismlar orqali 100% aniq taniladi.',
            'Trio o‘yinlaridagi 2 nafar begona (guest) o‘yinchilar jamoa statistikasiga kiritilmaydi va yutuq foizini buzmaydi.',
            'Match yuborish va tasdiqlash oynasida o‘yinchining niki bilan birga haqiqiy ismi ko‘rsatiladi.'
          ]
        },
        {
          title: 'Matematik yaxlitlik muhri (Integrity Badge)',
          icon: 'fa-calculator',
          badge: 'AI & Data',
          items: [
            'AI o‘qigan 5 nafar o‘yinchi killari yig‘indisi match hisobi bilan avtomatik solishtiriladi.',
            'Hisob 100% mos kelganda «✅ Matematik tasdiqlangan (35/35 kill)» muhri belgilanadi va Trio hissasi aniq ko‘rsatiladi.',
            'K/D/A raqamlarida xatolik yoki nomuvofiqlik bo‘lsa, darhol ogohlantirish beriladi.'
          ]
        },
        {
          title: 'Telegram Bot: Albom (MediaGroup) qabul qilish',
          icon: 'fa-paper-plane',
          badge: 'Bot',
          items: [
            'O‘yinchi Scoreboard va Damage skrinshotlarini albom qilib tashlaganda, bot ularni bitta to‘liq submissionga birlashtiradi.',
            'Damage, Turret damage va Teamfight ko‘rsatkichlari to‘liq AI orqali o‘qiladi va kiritiladi.',
            'Telegram xabarida o‘yinchilarning haqiqiy ismlari va matematik tasdiq holati ko‘rsatiladi.'
          ]
        },
        {
          title: 'Multi-Match Batch Juftlash (Resilient Fallback)',
          icon: 'fa-link',
          badge: 'Batch',
          items: [
            'Xira Battle ID holatlarida o‘yin vaqti (duration) va natijasi (win/loss) bo‘yicha Scoreboard va Damage rasmlarini avtomatik xatosiz juftlash tizimi joriy etildi.',
            'Keraksiz, eski audio.js va vaqtincha fayllar to‘liq tozalandi.'
          ]
        }
      ]
    },
    {
      version: 'v2.37.0',
      date: '2026-11-11',
      badge: 'Oldingi',
      title: 'Katta optimallashtirish, arxitektura tozalash va yagona Match Hub',
      sections: [
        {
          title: 'Birlashgan Match Hub',
          icon: 'fa-layer-group',
          badge: 'UX',
          items: [
            'Match yuborish, batch upload va qo‘lda kiritish yagona markazga (Hub) birlashtirildi.',
            'Smart drag &amp; drop: 1–2 ta rasm tushganda yakka AI skaner, 3–10 ta rasm tushganda avtomatik ravishda multi-match rejimiga yo‘naltiriladi va fayllar uzatiladi.',
            'Barcha 3 ta rejim (AI skaner, batch, forma) o‘rtasida bir bosish bilan o‘tish mumkin bo‘lgan rejimlar almashtirgichi qo‘shildi.'
          ]
        },
        {
          title: 'Mijoz tomonida rasm siqish (Compression)',
          icon: 'fa-bolt-lightning',
          badge: 'Speed',
          items: [
            'Skrinshotlar brauzerning o‘zidayoq (Canvas WebP) 90–95% gacha siqiladi.',
            'Serverga 5–8 MB o‘rniga ~300 KB yuboriladi, bu esa yuklanishni 4x barobar tezlashtiradi va Vercel 413 timeout xatolarini bartaraf etadi.'
          ]
        },
        {
          title: 'Ma’lumotlar bazasi va xotira himoyasi',
          icon: 'fa-shield-halved',
          badge: 'Storage',
          items: [
            'Bitta ulkan JSON o‘rniga kolleksiyalar arxitekturasi joriy qilindi (/api/sync?collection=roster va ?collection=matches).',
            'Kutilayotgan arizalar uchun alohida /api/submissions?status=pending filtri kiritildi (tarmoq trafigi 80% tejaldi).',
            'Redis 3.5 MB chegarasidan oshib ketmasligi uchun eski arizalarni avtomatik tozalash (safe auto-pruning) himoyasi qo‘shildi.'
          ]
        },
        {
          title: 'CSS va Mobile-First moslashuvchanlik',
          icon: 'fa-mobile-screen',
          badge: 'UI',
          items: [
            'Eski v221.css, v222.css, v225.css, v227.css fayllari style.css ga to‘liq birlashtirilib, qatlamli override va ziddiyatlar bartaraf etildi.',
            'Mobil ekranlarda o‘yinchilar statistikasi va jadvallar gorizontal skrollsiz, ixcham kartochkalar holatiga o‘tkazildi.',
            'Batareyani va CPU/GPU resurslarini tejash maqsadida og‘ir fondagi aylanuvchi animatsiyalar to‘xtatildi.'
          ]
        },
        {
          title: 'Interaktiv Versiya Yangiliklari (Changelog)',
          icon: 'fa-sparkles',
          badge: 'Yangi',
          items: [
            'Pastdagi versiya tugmasi ustiga bosilganda o‘zgarishlar va yangiliklar oynasi ochiladi.',
            'Tezkor buyruqlar qidiruvi (⌘K) orqali ham istalgan vaqtda ko‘rish mumkin.'
          ]
        }
      ]
    },
    {
      version: 'v2.36.0',
      date: '2026-10-20',
      badge: 'Oldingi',
      title: 'AI Coach va Taktik tahlil',
      sections: [
        {
          title: 'AI Coach integratsiyasi',
          icon: 'fa-robot',
          badge: 'AI',
          items: [
            'Har bir match bo‘yicha individual xatoliklar va tavsiyalar beruvchi AI Coach moduli qo‘shildi.',
            'Komanda kompozitsiyasi va layn sinergiyasi chuqur tahlili.'
          ]
        }
      ]
    }
  ],

  openChangelog() {
    const dialog = document.getElementById('changelogDialog');
    if (!dialog) return;
    this.renderChangelog();
    if (!dialog.open) {
      if (typeof dialog.showModal === 'function') {
        dialog.showModal();
      } else {
        dialog.setAttribute('open', '');
      }
    }
  },

  closeChangelog() {
    const dialog = document.getElementById('changelogDialog');
    if (!dialog) return;
    if (typeof dialog.close === 'function') {
      dialog.close();
    } else {
      dialog.removeAttribute('open');
    }
  },

  renderChangelog() {
    const container = document.getElementById('changelogBody');
    if (!container || !Array.isArray(this.RELEASES)) return;
    const esc = (s) => (s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    container.innerHTML = this.RELEASES.map((rel, idx) => `
      <article class="changelog-release">
        <div class="changelog-release__head">
          <div class="changelog-release__meta">
            <span class="changelog-release__version">${esc(rel.version)}</span>
            <span class="changelog-release__badge">${esc(rel.badge || (idx === 0 ? 'Hozirgi versiya' : 'Oldingi'))}</span>
          </div>
          <time class="changelog-release__date">${esc(rel.date)}</time>
        </div>
        <h4 class="changelog-release__title">${esc(rel.title)}</h4>
        ${(rel.sections || []).map(sec => `
          <div class="changelog-section">
            <div class="changelog-section__head">
              <span class="changelog-section__title"><i class="fa-solid ${esc(sec.icon || 'fa-bolt')}" style="color:var(--primary);"></i> ${esc(sec.title)}</span>
              <span class="changelog-section__tag">${esc(sec.badge || 'Update')}</span>
            </div>
            <ul class="changelog-section__list">
              ${(sec.items || []).map(item => `<li>${item}</li>`).join('')}
            </ul>
          </div>
        `).join('')}
      </article>
    `).join('');
  },

  updateMobileDockAction() {
    const button = document.getElementById('mobileDockAction');
    if (!button) return;
    const captain = this.authManager?.isAdmin() === true;
    button.setAttribute('aria-label', captain ? 'Match qo‘shish' : 'Tezkor qidiruv');
    button.querySelector('[data-dock-label]').textContent = captain ? 'Match qo‘shish' : 'Qidiruv';
    button.querySelector('i').classList.toggle('fa-plus', captain);
    button.querySelector('i').classList.toggle('fa-magnifying-glass', !captain);
    button.toggleAttribute('data-dock-search', !captain);
  },

  openMobileMatchEntry() {
    const manager = this.submissionManager;
    const currentForm = document.querySelector('#page-submissions.active #submissionContainer #practiceSubmissionForm');
    if (manager.editingSubmission && manager.formDirty) manager.saveDraft();
    const opening = currentForm && !manager.editingSubmission ? Promise.resolve() : this.navigate('submissions');
    if (!opening) return null;
    this.mobileMatchEntry = opening.then(() => {
      const picker = document.querySelector('#page-submissions.active #submissionContainer [data-select-index="0"]');
      picker?.focus();
    });
    return this.mobileMatchEntry;
  },

  openLocation() {
    const params = new URL(location.href).searchParams;
    const submissionId = params.get('submission');
    const page = params.get('page');
    this.navigate(submissionId !== null ? 'submissions' : page || 'dashboard', {
      submissionId, playerId: params.get('player'), pollId: params.get('poll'), decisionId: params.get('decision'),
      fromLocation: true
    });
  },

  navigate(pageId, { submissionId = null, playerId = null, pollId = null, decisionId = null, fromLocation = false } = {}) {
    if (document.documentElement.dataset.viewerAccess === 'locked') return;
    // The old hand-maintained hero page is retired; Hero Dossier now lives
    // inside the canonical, automatically synced Meta Lab.
    if (pageId === 'heroes') pageId = 'meta-lab';
    if (pageId !== 'review-queue' && !document.getElementById(`page-${pageId}`)) pageId = 'dashboard';

    if (window._eclipseUnsavedMatch && pageId !== 'add-match') {
      if (!confirm('Match formasida saqlanmagan o‘zgarishlar bor. Sahifadan chiqishni xohlaysizmi?')) {
        return;
      }
      window._eclipseUnsavedMatch = false;
    }

    // Protect data-management routes for Admin only.
    if (['add-match', 'settings', 'review-queue'].includes(pageId) && !this.authManager.isAdmin()) {
      this.authManager.protectAction(() => {
        this.navigate(pageId, { submissionId, playerId, pollId, decisionId, fromLocation });
      });
      return;
    }

    const url = new URL(location.href);
    const wasHistory = document.getElementById('page-match-history')?.classList.contains('active');
    if (!fromLocation && wasHistory && pageId !== 'match-history') {
      history.replaceState({ ...history.state, historyScroll: window.scrollY }, '', url);
    }
    if (!fromLocation) {
      if (pageId !== 'match-history') {
        for (const key of ['result', 'type', 'period', 'from', 'to', 'q', 'participant', 'match', 'scope', 'evidence', 'heroId']) url.searchParams.delete(key);
      }
      for (const [key, value] of Object.entries({ page: pageId === 'dashboard' ? null : pageId, submission: submissionId,
        player: playerId, poll: pollId, decision: decisionId })) {
        if (value === null) url.searchParams.delete(key);
        else url.searchParams.set(key, value);
      }
      if (url.href !== location.href) history.pushState(pageId === 'player-profile' && wasHistory ? { profileFromHistory: true } : null, '', url);
    }
    this.currentRoute = pageId;
    if (this.submissionManager) this.submissionManager.queueOnly = pageId === 'review-queue';
    if (pageId === 'player-profile') this.currentProfileId = playerId;
    if (pageId !== 'batch' && this.batchManager?.busy) this.batchManager.stop();
    clearTimeout(this.historySearchTimer);
    document.querySelectorAll('.page-section').forEach(el => {
      el.classList.remove('active');
      el.setAttribute('hidden', '');
    });

    document.querySelectorAll('.sidebar-nav .nav-item, .mobile-dock .mobile-dock__item[data-page]').forEach(el => {
      if (el.getAttribute('data-page') === pageId) {
        el.classList.add('active');
        el.setAttribute('aria-current', 'page');
      } else {
        el.classList.remove('active');
        el.removeAttribute('aria-current');
      }
    });

    const pageTitleEl = document.getElementById('pageTitle');
    const titles = {
      'dashboard': 'Bosh sahifa',
      'add-match': 'Qo‘lda kiritish (Admin)',
      'match-history': 'Matchlar',
      'submissions': 'Match qo‘shish',
      'review-queue': 'Tekshiruv navbati',
      'players': 'Jamoa',
      'player-profile': 'O‘yinchi profili',
      'statistics': 'Tahlil',
      'progress': 'Eclipse Progress',
      'batch': 'Multi-match upload',
      'briefing': 'Briefing',
      'scouting': 'Raqiblar Razvedkasi (Scouting)',
      'meta-lab': 'Meta Lab',
      'settings': 'Sozlamalar'
    };
    if (pageTitleEl) pageTitleEl.textContent = titles[pageId] || 'Eclipse Esports';

    const target = document.getElementById(`page-${pageId === 'review-queue' ? 'submissions' : pageId}`);
    const contextBar = document.getElementById('teamContextBar');
    if (contextBar) contextBar.hidden = !['players', 'player-profile', 'match-history'].includes(pageId);
    this.updateAnalyticsScopeControl();
    if (target) {
      target.classList.add('active');
      target.removeAttribute('hidden');
      window.scrollTo(0, 0);
    }

    const matches = this.dataStore.getMatches();
    const players = this.dataStore.getActivePlayers?.() || this.dataStore.getPlayers();

    let renderTask;
    switch (pageId) {
      case 'progress':
        this.progressHub ||= new window.ProgressHub(this);
        this.progressHub.render();
        break;
      case 'batch':
        this.batchManager ||= new window.BatchUpload(this);
        this.batchManager.render();
        break;
      case 'dashboard':
        this.renderDashboard(matches, players);
        break;
      case 'add-match':
        this.submissionManager.render('matchFormContainer', this.editingMatchId || null);
        this.editingMatchId = null;
        break;
      case 'match-history':
        if (fromLocation) this.readHistoryLocation();
        else this.writeHistoryLocation();
        this.bindHistoryFilters();
        this.renderFilteredHistory();
        if (fromLocation && history.state?.historyScroll) requestAnimationFrame(() => window.scrollTo(0, history.state.historyScroll));
        break;
      case 'review-queue':
      case 'submissions':
        renderTask = this.submissionManager.render('submissionContainer', null, submissionId);
        break;
      case 'players':
        this.playerManager.renderAddPlayerForm('addPlayerContainer');
        this.playerManager.renderPlayersList('playersListContainer');
        break;
      case 'player-profile':
        this.playerManager.renderPlayerProfile('playerProfileContainer', playerId, this.getAnalyticsMatches(matches));
        break;
      case 'statistics':
        this.updateAnalyticsScopeControl();
        this.renderStatistics(this.currentPeriod, document.getElementById('statsDateFrom')?.value, document.getElementById('statsDateTo')?.value);
        break;
      case 'briefing':
        this.briefingManager.render('briefingContainer', { pollId, decisionId });
        break;
      case 'scouting':
        this.scoutingManager ||= new window.ScoutingManager(this.dataStore);
        this.scoutingManager.render('scoutingContainer');
        break;
      case 'meta-lab':
        this.mlbbData.render('metaLabContainer');
        break;
    }
    requestAnimationFrame(() => this.refreshMotion(target || document));
    return renderTask;
  },

  editMatch(matchId) {
    this.editingMatchId = matchId;
    this.navigate('add-match');
  },

  showPlayerProfile(playerId) {
    this.navigate('player-profile', { playerId });
  },

  // =====================================================================
  //  DASHBOARD
  // =====================================================================
  getOfficialTeamMatches(matches = []) {
    return window.StatsEngine.filterAnalyticsMatches(matches, 'team5');
  },

  getAnalyticsMatches(matches = [], mode = this.currentAnalyticsMode) {
    return window.StatsEngine.filterAnalyticsMatches(matches, mode);
  },

  getHistoryMatches(matches = []) {
    // A ledger must retain invalid records so the admin can repair them.
    const scopes = this.currentAnalyticsMode === 'squad' ? ['individual', 'squad'] : ['team5'];
    return matches.filter(match => scopes.includes(match.scope)
      || (this.authManager?.isAdmin() && !['team5', 'squad', 'individual'].includes(match.scope)));
  },

  openFocusFromDecision(decision) {
    if (!this.authManager.isAdmin()) return;
    this.progressHub ||= new window.ProgressHub(this);
    this.progressHub.prepareFocus(decision);
    this.navigate('progress');
  },

  openHistoryMatch(matchId) {
    const match = this.dataStore.getMatches().find(item => item.id === matchId);
    if (!match) return;
    this.openHistoryWith({ match: match.id, scope: match.scope === 'team5' ? 'team5' : 'squad' });
  },

  openHistoryWith(filters) {
    const url = new URL(location.href);
    for (const key of ['submission', 'player', 'poll', 'decision', 'result', 'type', 'period', 'from', 'to', 'q', 'participant', 'match', 'scope', 'evidence', 'heroId']) url.searchParams.delete(key);
    url.searchParams.set('page', 'match-history');
    Object.entries(filters).forEach(([key, value]) => { if (value) url.searchParams.set(key, value); });
    history.pushState(null, '', url);
    this.openLocation();
  },

  readHistoryLocation() {
    const params = new URL(location.href).searchParams;
    const bar = document.getElementById('matchFilterBar');
    bar?.querySelectorAll('[data-history-filter]').forEach(input => {
      const key = input.dataset.historyFilter;
      const value = params.get(key === 'player' ? 'participant' : key) || (input.tagName === 'SELECT' ? 'all' : '');
      input.value = value;
      if (input.tagName === 'SELECT' && !input.value) input.value = 'all';
    });
    const search = bar?.querySelector('#matchQuickSearch');
    if (search) search.value = params.get('q') || '';
    this.selectedHistoryMatch = params.get('match');
    const scope = params.get('scope');
    if (scope === 'team5' || scope === 'squad') this.currentAnalyticsMode = scope;
    this.updateAnalyticsScopeControl();
  },

  writeHistoryLocation() {
    const url = new URL(location.href);
    const set = (key, value) => {
      if (value && value !== 'all') url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    };
    document.querySelectorAll('[data-history-filter]').forEach(input =>
      set(input.dataset.historyFilter === 'player' ? 'participant' : input.dataset.historyFilter, input.value));
    set('q', document.getElementById('matchQuickSearch')?.value);
    set('match', this.selectedHistoryMatch);
    set('scope', this.currentAnalyticsMode);
    history.replaceState(history.state, '', url);
  },

  renderFilteredHistory() {
    clearTimeout(this.historySearchTimer);
    const filters = Object.fromEntries([...document.querySelectorAll('[data-history-filter]')].map(input => [input.dataset.historyFilter, input.value]));
    if (/^(7|30|90)$/.test(filters.period)) {
      const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Tashkent' });
      const date = new Date(`${today}T12:00:00Z`);
      date.setUTCDate(date.getUTCDate() - Number(filters.period) + 1);
      filters.from = date.toISOString().slice(0, 10);
      filters.to = today;
    } else if (filters.period !== 'custom') {
      filters.from = filters.to = '';
    }
    const custom = document.querySelector('.history-custom-dates');
    if (custom) custom.hidden = filters.period !== 'custom';
    const query = document.getElementById('matchQuickSearch')?.value || '';
    const params = new URL(location.href).searchParams;
    const evidence = params.get('evidence');
    const heroId = params.get('heroId');
    const source = this.dataStore.getMatches();
    const candidates = evidence ? this.getAnalyticsMatches(source) : this.getHistoryMatches(source);
    const resolve = row => this.heroDb?.resolve?.(row);
    const matches = this.filterHistoryMatches(candidates, filters.result, query)
      .filter(match => (filters.type === 'all' || !filters.type || (match.matchType || match.type) === filters.type)
        && (!filters.from || match.date >= filters.from) && (!filters.to || match.date <= filters.to)
        && (evidence !== 'wr' || ['win', 'loss'].includes(match.result))
        && (!(filters.player || heroId) || match.playerStats?.some(row => (!filters.player || row.playerId === filters.player)
          && (!heroId || String(row.heroId || resolve(row)?.id) === heroId))));
    const players = this.dataStore.getAllPlayers?.() || this.dataStore.getPlayers();
    const playerFilter = document.getElementById('historyPlayerFilter');
    if (playerFilter) {
      playerFilter.hidden = !filters.player;
      playerFilter.textContent = `${players.find(player => player.id === filters.player)?.name || 'O‘yinchi'} ×`;
    }
    this.matchManager.renderMatchHistory('matchHistoryContainer', matches, players, {
      filtered: Boolean(query.trim() || Object.values(filters).some(value => value && value !== 'all')),
      selected: this.selectedHistoryMatch,
      onSelect: id => { this.selectedHistoryMatch = id; this.writeHistoryLocation(); }
    });
  },

  bindHistoryFilters() {
    const bar = document.getElementById('matchFilterBar');
    const input = document.getElementById('matchQuickSearch');
    if (!bar || !input || input.dataset.bound) return;
    input.dataset.bound = 'true';
    const apply = () => { this.selectedHistoryMatch = null; this.writeHistoryLocation(); this.renderFilteredHistory(); };
    bar.querySelectorAll('[data-history-filter]').forEach(control => control.addEventListener('change', apply));
    document.getElementById('historyPlayerFilter')?.addEventListener('click', () => {
      bar.querySelector('[data-history-filter="player"]').value = '';
      apply();
    });
    let composing = false;
    input.addEventListener('compositionstart', () => { composing = true; clearTimeout(this.historySearchTimer); });
    input.addEventListener('input', event => {
      if (composing || event.isComposing) return;
      clearTimeout(this.historySearchTimer);
      this.historySearchTimer = setTimeout(apply, 150);
    });
    input.addEventListener('compositionend', () => {
      composing = false;
      this.historySearchTimer = setTimeout(apply, 150);
    });
    input.addEventListener('keydown', event => { if (event.key === 'Enter' && !composing && !event.isComposing) apply(); });
    input.addEventListener('search', apply);
  },

  filterHistoryMatches(matches = [], filterType = 'all', query = '') {
    const list = Array.isArray(matches) ? matches : [];
    const q = (query || '').trim().toLowerCase();
    const rosterNames = new Map(q ? (this.dataStore?.getAllPlayers?.() || this.dataStore?.getPlayers?.() || [])
      .map(player => [player.id, String(player.name || '').toLowerCase()]) : []);

    return list.filter(match => {
      if (!match) return false;

      const matchType = (match.matchType || match.type || '').toLowerCase();
      const isWin = match.result === 'win' || match.result === 'G‘alaba' || match.isWin === true;
      const isLoss = match.result === 'loss' || match.result === 'Mag‘lubiyat';

      // Filter type check
      if (filterType === 'wins' && !isWin) return false;
      if (filterType === 'losses' && !isLoss) return false;
      if (filterType === 'team5' && match.scope !== 'team5') return false;
      if (filterType === 'ranked' && matchType !== 'ranked') return false;
      if (filterType === 'scrim' && matchType !== 'scrim') return false;
      if (filterType === 'tournament' && matchType !== 'tournament') return false;
      if (filterType === 'casual' && matchType !== 'casual') return false;

      // Quick search query check
      if (q) {
        const opponent = (match.opponent || '').toLowerCase();
        const note = (match.note || '').toLowerCase();
        const date = (match.date || '').toLowerCase();
        const type = matchType;
        if (opponent.includes(q) || note.includes(q) || date.includes(q) || type.includes(q)
            || String(match.sourceBattleId || '').includes(q) || String(match.id || '').toLowerCase().includes(q)) {
          return true;
        }

        const participants = [
          ...(Array.isArray(match.playerStats) ? match.playerStats : []),
          ...(Array.isArray(match.guestStats) ? match.guestStats : [])
        ];

        const matchPlayerFound = participants.some(p => {
          const hero = (p.heroUsed || p.hero || '').toLowerCase();
          const name = (p.playerName || p.name || '').toLowerCase();
          const role = (p.rolePlayed || p.role || '').toLowerCase();
          return hero.includes(q) || name.includes(q) || role.includes(q) || (rosterNames.get(p.playerId) || '').includes(q);
        });

        if (!matchPlayerFound) return false;
      }

      return true;
    });
  },

  getTrackedUnitStats(matches = []) {
    const list = Array.isArray(matches) ? matches : [];
    const formationCounts = { 1: 0, 2: 0, 3: 0, 4: 0 };
    const formationResults = {
      1: { wins: 0, losses: 0 },
      2: { wins: 0, losses: 0 },
      3: { wins: 0, losses: 0 },
      4: { wins: 0, losses: 0 }
    };
    const trackedRows = [];
    let wins = 0;
    let losses = 0;
    let guestSlots = 0;
    const savageList = [];
    const maniacList = [];

    list.forEach(match => {
      const playerStats = Array.isArray(match?.playerStats) ? match.playerStats : [];
      const trackedCount = window.StatsEngine.getTrackedRosterCount(match);
      if (Object.prototype.hasOwnProperty.call(formationCounts, trackedCount)) {
        formationCounts[trackedCount] += 1;
        if (match?.result === 'win') formationResults[trackedCount].wins += 1;
        if (match?.result === 'loss') formationResults[trackedCount].losses += 1;
      }
      trackedRows.push(...playerStats);
      playerStats.forEach(stat => {
        const achievement = { playerId: stat.playerId, heroUsed: stat.heroUsed, date: match.date, matchId: match.id };
        if (stat.savage === true) savageList.push(achievement);
        if (stat.maniac === true) maniacList.push(achievement);
      });
      guestSlots += Array.isArray(match?.guestStats) ? match.guestStats.length : 0;
      if (match?.result === 'win') wins += 1;
      if (match?.result === 'loss') losses += 1;
    });

    const completeTotal = key => {
      if (!trackedRows.length) return null;
      const values = trackedRows.map(row => window.StatsEngine.numberOrNull(row?.[key]));
      return values.every(value => value !== null) ? values.reduce((sum, value) => sum + value, 0) : null;
    };
    // Extended metrics are additive observations, not an all-or-nothing total.
    // Keep their coverage separate: unknown values are never counted as zero.
    const metricCoverage = Object.fromEntries(['damageDealt', 'damageReceived', 'turretDamage', 'goldEarned'].map(key => {
      const values = trackedRows.map(row => window.StatsEngine.numberOrNull(row?.[key])).filter(value => value !== null);
      return [key, {
        total: values.length ? values.reduce((sum, value) => sum + value, 0) : null,
        observed: values.length,
        appearances: trackedRows.length
      }];
    }));
    const totalKills = completeTotal('kills');
    const totalDeaths = completeTotal('deaths');
    const totalAssists = completeTotal('assists');
    const decidedMatches = wins + losses;
    const kda = [totalKills, totalDeaths, totalAssists].every(value => value !== null)
      ? ((totalKills + totalAssists) / Math.max(totalDeaths, 1)).toFixed(2)
      : null;

    return {
      totalMatches: list.length,
      wins,
      losses,
      winRate: decidedMatches ? ((wins / decidedMatches) * 100).toFixed(1) : null,
      trackedAppearances: trackedRows.length,
      guestSlots,
      formationCounts,
      formationResults,
      totalDamageDealt: metricCoverage.damageDealt.total,
      totalDamageReceived: metricCoverage.damageReceived.total,
      totalTurretDamage: metricCoverage.turretDamage.total,
      totalGoldEarned: metricCoverage.goldEarned.total,
      metricCoverage,
      kda,
      savageList,
      maniacList,
      totalSavages: savageList.length,
      totalManiacs: maniacList.length
    };
  },

  trackedMetricCoverageLabel(stats, key) {
    const coverage = stats.metricCoverage[key];
    if (!coverage.appearances) return 'Hali qatnashuv yo‘q';
    const status = !coverage.observed ? 'Ma’lumot yo‘q'
      : coverage.observed < coverage.appearances ? 'Qisman hisob' : 'To‘liq hisob';
    return `${status} · ${coverage.observed}/${coverage.appearances} qatnashuv`;
  },

  escapeHtml(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  },

  renderDashboard(matches, players) {
    const container = document.getElementById('dashboardCommand');
    if (!container) return;
    const officialMatches = this.getOfficialTeamMatches(matches);
    const sorted = [...officialMatches].sort((a, b) => {
      const byDate = String(b.date || '').localeCompare(String(a.date || ''));
      return byDate || String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });
    const { recent, previous, recentRate, previousRate, delta, comparable } = window.StatsEngine.recentTeamResults(officialMatches);
    const latest = sorted[0] || null;
    const fmtDate = window.StatsEngine.formatDateFormatted;
    const formatResult = match => match?.result === 'win' ? 'G‘alaba' : 'Mag‘lubiyat';

    const latestMarkup = latest ? `
      <article class="command-module command-latest">
        <header><div><p class="command-kicker">OXIRGI TASDIQLANGAN TEAM MATCH</p><h3>${this.escapeHtml(fmtDate(latest.date))}</h3></div><span class="command-result is-${latest.result}">${latest.result === 'win' ? 'W' : 'L'}</span></header>
        <div class="command-latest__body">
          <div><small>Natija</small><strong>${formatResult(latest)}</strong></div>
          <div><small>Match turi</small><strong>${this.escapeHtml(latest.matchType || 'ranked')}</strong></div>
          <div><small>Data</small><strong>${latest.dataCompleteness === 'full' ? 'To‘liq' : 'Qisman'} · ${latest.ocrVerified ? 'OCR' : 'Manual'}</strong></div>
        </div>
        <button type="button" class="command-link" data-command="open-match" data-match-id="${this.escapeHtml(latest.id)}">Matchni ochish <span aria-hidden="true">↗</span></button>
      </article>` : `
      <article class="command-module command-latest command-empty">
        <span class="command-empty__icon"><i class="fa-regular fa-circle-dot"></i></span>
        <div><p class="command-kicker">OXIRGI TEAM MATCH</p><h3>Match kutilmoqda</h3><p>Team 5 sifatida tasdiqlangan match shu yerda ko‘rinadi.</p></div>
      </article>`;

    const pulseState = delta === null
      ? { className: 'is-neutral', icon: 'fa-minus', text: 'Teng taqqoslash uchun 5 tadan ikkita guruh kerak. Hozircha faqat natijalar ko‘rsatiladi.' }
      : delta > 0
        ? { className: 'is-positive', icon: 'fa-arrow-trend-up', text: `G‘alaba ko‘rsatkichi +${delta} foiz punkt` }
        : delta < 0
          ? { className: 'is-negative', icon: 'fa-arrow-trend-down', text: `G‘alaba ko‘rsatkichi ${delta} foiz punkt` }
          : { className: 'is-neutral', icon: 'fa-minus', text: 'G‘alaba ko‘rsatkichi o‘zgarmagan' };
    const pulseMarkup = `
      <article class="command-module command-pulse">
        <header><div><p class="command-kicker">JAMOA FORMASI</p><h3>Natijalar dinamikasi</h3></div><span class="command-confidence">${recent.length + previous.length} ta tasdiqlangan match</span></header>
        <div class="command-pulse__score">
          <div><small>Eng so‘nggi matchlar</small><strong>${recentRate === null ? '—' : `${recentRate}%`}</strong><span>${recent.length} match</span></div>
          <span class="command-pulse__divider" aria-hidden="true"></span>
          <div><small>Ulardan oldingi matchlar</small><strong>${previousRate === null ? '—' : `${previousRate}%`}</strong><span>${previous.length} match</span></div>
        </div>
        ${!comparable ? `<div class="recent-results" aria-label="So‘nggi natijalar, eng yangisi birinchi">${recent.map(match => `<span class="is-${match.result}" title="${this.escapeHtml(fmtDate(match.date))}">${match.result === 'win' ? 'W' : 'L'}</span>`).join('')}</div>` : ''}
        <p class="command-pulse__delta ${pulseState.className}"><i class="fa-solid ${pulseState.icon}"></i>${pulseState.text}</p>
      </article>`;

    const durationBreakdown = this.statsEngine.getGameDurationBreakdown(matches, { scope: 'all' });
    const durationHtml = window.StatsEngine.renderDurationAnalyticsHtml(durationBreakdown);

    container.innerHTML = `
      ${this.authManager.isAdmin() ? '<div data-dashboard-queue hidden></div>' : ''}
      <div id="widget-command" class="dashboard-widget">
        <section class="command-grid command-grid--base" aria-label="Jamoa signali">
          <article class="command-module command-focus is-loading"><p class="command-kicker">JORIY FOKUS</p><div class="command-inline-loader"><i></i><span>Briefing olinmoqda</span></div></article>
          ${latestMarkup}
          ${pulseMarkup}
          <article class="command-module command-approved is-loading"><p class="command-kicker">CAPTAIN TASDIQLAGAN INSIGHT</p><div class="command-inline-loader"><i></i><span>Qarorlar tekshirilmoqda</span></div></article>
          <article class="command-module command-next is-loading"><p class="command-kicker">NAVBATDAGI HARAKAT</p><div class="command-inline-loader"><i></i><span>VOD va so‘rovnoma olinmoqda</span></div></article>
        </section>
      </div>

      <div id="widget-constellation" class="dashboard-widget">
        <div id="dashboardConstellationContainer"></div>
      </div>

      <div id="widget-duration" class="dashboard-widget">
        ${durationHtml}
      </div>

      <div id="widget-coach" class="dashboard-widget">
        <div data-dashboard-coach></div>
      </div>`;

    container.querySelector('[data-command="open-match"]')?.addEventListener('click', event => {
      this.matchManager.renderMatchDetailModal(event.currentTarget.dataset.matchId, this.dataStore.getAllPlayers?.() || this.dataStore.getPlayers());
    });
    this.renderDashboardBriefing(container);
    this.renderDashboardQueue(container);
    window.EclipseCoach?.render(container.querySelector('[data-dashboard-coach]'), this, { compact: true });
    this.playerManager.renderRosterPairs('dashboardConstellationContainer', matches);
    this._applyWidgetVisibility?.();
  },

  async renderDashboardQueue(container) {
    const slot = container.querySelector('[data-dashboard-queue]');
    if (!slot) return;
    try {
      const data = await this.submissionManager.request('GET', null, null, { quiet: true });
      if (!slot.isConnected || !this.authManager.isAdmin()) return;
      this.submissionManager.updatePendingBadge(data.counts);
      const first = data.submissions?.find(item => item.status === 'pending');
      if (!first) return;
      slot.hidden = false;
      slot.innerHTML = `<section class="card dashboard-review"><div><h3>Tekshiruv navbati</h3><p>${Number(data.counts?.pending) || 1} ta qoralama kutilmoqda</p></div><button class="btn btn-primary" type="button">Keyingisini tekshirish</button></section>`;
      slot.querySelector('button').onclick = () => this.navigate('submissions', { submissionId: first.id });
    } catch { /* The review page offers a retry when the service is unavailable. */ }
  },

  async renderDashboardBriefing(container) {
    const focusModule = container.querySelector('.command-focus');
    const insightModule = container.querySelector('.command-approved');
    const nextModule = container.querySelector('.command-next');
    try {
      const data = await this.briefingManager.request();
      if (!container.isConnected || !document.getElementById('page-dashboard')?.classList.contains('active')) return;
      this.briefingManager.data = data;
      const focus = Array.isArray(data.focus) ? data.focus.filter(Boolean).slice(0, 3) : [];
      focusModule.classList.remove('is-loading');
      focusModule.innerHTML = `
        <header><div><p class="command-kicker">JORIY FOKUS</p><h3>${focus.length ? 'Bugungi direktiva' : 'Fokus kutilmoqda'}</h3></div><span class="command-index">01</span></header>
        ${focus.length ? `<ol class="command-focus__list">${focus.map((item, index) => `<li><span>${String(index + 1).padStart(2, '0')}</span><p>${this.escapeHtml(item)}</p></li>`).join('')}</ol>` : '<div class="command-module-empty"><i class="fa-solid fa-bullseye"></i><p>Admin joriy fokusni Briefingda belgilaydi.</p></div>'}
        <button type="button" class="command-link" data-command="briefing">Briefingni ochish <span aria-hidden="true">↗</span></button>`;

      const approved = (Array.isArray(data.insights) ? data.insights : [])
        .filter(insight => !insight?.status || insight.status === 'approved')
        .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')))[0];
      insightModule.classList.remove('is-loading');
      if (approved) {
        const source = approved.summary || approved.title || '';
        insightModule.innerHTML = `
          <header><div><p class="command-kicker">CAPTAIN TASDIQLAGAN INSIGHT</p><h3>${this.escapeHtml(approved.title || 'Tasdiqlangan xulosa')}</h3></div><span class="command-approved__seal"><i class="fa-solid fa-check"></i></span></header>
          <blockquote>${this.escapeHtml(source)}</blockquote>
          ${approved.sampleSize ? `<p class="command-approved__source">Sample: ${this.escapeHtml(approved.sampleSize)} match · ${this.escapeHtml(approved.confidence || 'signal')}</p>` : ''}
          ${approved.matchId ? `<button type="button" class="command-link" data-command="open-match" data-match-id="${this.escapeHtml(approved.matchId)}">Bog‘langan match <span aria-hidden="true">↗</span></button>` : ''}`;
      } else {
        insightModule.innerHTML = `<p class="command-kicker">CAPTAIN TASDIQLAGAN INSIGHT</p><div class="command-module-empty"><i class="fa-solid fa-check-double"></i><div><strong>Hozircha yo‘q</strong><p>Auto insight faqat captain tasdiqlagandan keyin bu yerda ko‘rinadi.</p></div></div>`;
      }

      const reviews = (Array.isArray(data.reviews) ? data.reviews : []).filter(review => review.status !== 'done');
      const polls = (Array.isArray(data.polls) ? data.polls : []).filter(poll => poll.active);
      const nextReview = reviews[0];
      const nextPoll = polls[0];
      nextModule.classList.remove('is-loading');
      nextModule.innerHTML = `
        <header><div><p class="command-kicker">NAVBATDAGI HARAKAT</p><h3>${nextReview ? 'VOD navbati' : nextPoll ? 'Ochiq so‘rovnoma' : 'Navbat toza'}</h3></div><span class="command-index">03</span></header>
        ${nextReview ? `<div class="command-next__item"><span><i class="fa-solid fa-film"></i></span><div><strong>${this.escapeHtml(nextReview.title)}</strong><p>${this.escapeHtml(nextReview.reason || 'Ko‘rib chiqish uchun qoldirilgan VOD.')}</p></div></div>` : ''}
        ${nextPoll ? `<div class="command-next__item"><span><i class="fa-solid fa-check-to-slot"></i></span><div><strong>${this.escapeHtml(nextPoll.question)}</strong><p>${Number(nextPoll.totalVotes) || 0} ovoz · ovoz berish ochiq</p></div></div>` : ''}
        ${!nextReview && !nextPoll ? '<div class="command-module-empty"><i class="fa-solid fa-circle-check"></i><p>Ochiq VOD yoki so‘rovnoma yo‘q.</p></div>' : ''}
        <button type="button" class="command-link" data-command="briefing" data-poll-id="${this.escapeHtml(nextPoll?.id || '')}">${nextPoll ? 'Ovoz berish' : 'Briefingni ochish'} <span aria-hidden="true">↗</span></button>`;

      container.querySelectorAll('[data-command="briefing"]').forEach(button => button.addEventListener('click', () => this.navigate('briefing', { pollId: button.dataset.pollId || null })));
      container.querySelectorAll('[data-command="open-match"]').forEach(button => button.addEventListener('click', event => {
        this.matchManager.renderMatchDetailModal(event.currentTarget.dataset.matchId, this.dataStore.getAllPlayers?.() || this.dataStore.getPlayers());
      }));
      this.refreshMotion(container);
    } catch (error) {
      [focusModule, insightModule, nextModule].forEach(module => module?.classList.remove('is-loading'));
      if (focusModule) focusModule.innerHTML = `<p class="command-kicker">BRIEFING SIGNALI</p><div class="command-module-error"><i class="fa-solid fa-satellite-dish"></i><div><strong>Signal olinmadi</strong><p>${this.escapeHtml(error.message)}</p></div></div><button type="button" class="command-link" data-command="retry-briefing">Qayta urinish</button>`;
      if (insightModule) insightModule.innerHTML = '<p class="command-kicker">TASDIQLANGAN INSIGHT</p><div class="command-module-empty"><p>Briefing tiklangach ko‘rinadi.</p></div>';
      if (nextModule) nextModule.innerHTML = '<p class="command-kicker">NAVBATDAGI HARAKAT</p><div class="command-module-empty"><p>Briefing tiklangach ko‘rinadi.</p></div>';
      container.querySelector('[data-command="retry-briefing"]')?.addEventListener('click', () => this.renderDashboardBriefing(container));
    }
  },

  renderAnalyticsScopeComparison(matches = []) {
    const container = document.getElementById('analyticsScopeComparison');
    if (!container || !window.StatsEngine?.getAnalyticsScopeComparison) return;
    const comparison = window.StatsEngine.getAnalyticsScopeComparison(matches);
    const { team5, squad } = comparison;
    if (!team5.totalMatches && !squad.totalMatches) {
      container.replaceChildren();
      return;
    }

    const rate = value => value === null ? '—' : `${Number(value).toFixed(1)}%`;
    const delta = comparison.comparable ? comparison.adjustedDelta : comparison.rawDelta;
    const deltaLabel = delta === null ? '—' : `${delta > 0 ? '+' : ''}${Number(delta).toFixed(1)} pp`;
    const typeLabel = summary => Object.entries(summary.matchTypes)
      .sort((a, b) => b[1].total - a[1].total)
      .map(([type, value]) => `${value.total} ${this.escapeHtml(type)}`)
      .join(' · ') || 'match turi yo‘q';
    const compositionLabel = squad.dominantComposition
      ? `Practice Lite · ${squad.dominantComposition} kishilik tarkib`
      : 'Practice Lite';
    const allUnverified = team5.quality.verifiedMatches + squad.quality.verifiedMatches === 0;
    const allLegacy = team5.quality.legacyMatches + squad.quality.legacyMatches === team5.totalMatches + squad.totalMatches;
    const note = comparison.comparable
      ? `Bir xil match turlari vazni tenglashtirildi. Adjusted farq ${deltaLabel}; baribir bu sababiy ustunlik xulosasi emas.`
      : `Xom natija farqi ustunlik xulosasi emas: sample va match turlari tenglashtirilmagan. Team 5: ${typeLabel(team5)}; Practice Lite: ${typeLabel(squad)}.${allLegacy ? ' Barcha manbalar legacy.' : ''}${allUnverified ? ' Hali hech biri tasdiqlanmagan.' : ''}`;

    container.dataset.mode = this.currentAnalyticsMode;
    container.innerHTML = `
      <header class="analytics-scope-comparison__header">
        <div>
          <p class="section-eyebrow">TARKIB TAQQOSLASHI</p>
          <h3>${comparison.comparable ? 'Kontekst bo‘yicha tenglashtirilgan signal' : 'Taqqoslashga hali erta'}</h3>
          <p>Team 5 va Practice Lite natijalari yonma-yon, lekin kuchlilik hukmisiz ko‘rsatiladi.</p>
        </div>
        <span class="analytics-scope-comparison__status"><i class="fa-solid fa-circle"></i>${comparison.comparable ? 'ADJUSTED' : 'DESCRIPTIVE ONLY'}</span>
      </header>
      <div class="analytics-scope-comparison__modes">
        <article class="analytics-scope-comparison__mode" data-mode="team5">
          <small>TEAM 5 · ${team5.totalMatches} MATCH</small>
          <strong>${rate(comparison.comparable ? comparison.adjustedTeamWinRate : team5.winRate)}</strong>
          <span>${team5.wins} W / ${team5.losses} L · ${this.escapeHtml(team5.confidence.label)}</span>
        </article>
        <div class="analytics-scope-comparison__delta">
          <strong>${deltaLabel}</strong><small>${comparison.comparable ? 'adjusted farq' : 'xom farq'}</small>
        </div>
        <article class="analytics-scope-comparison__mode is-squad" data-mode="squad">
          <small>${this.escapeHtml(compositionLabel.toUpperCase())} · ${squad.totalMatches} MATCH</small>
          <strong>${rate(comparison.comparable ? comparison.adjustedSquadWinRate : squad.winRate)}</strong>
          <span>${squad.wins} W / ${squad.losses} L · ${this.escapeHtml(squad.confidence.label)}</span>
        </article>
      </div>
      <p class="analytics-scope-comparison__note"><i class="fa-solid fa-triangle-exclamation"></i><span>${note}</span></p>`;
  },

  renderAnalyticsArchive(matches, players, periodMatches = matches) {
    const scopedMatches = this.getAnalyticsMatches(periodMatches);
    const isSquadMode = this.currentAnalyticsMode === 'squad';
    const teamStats = this.statsEngine.getTeamStats(scopedMatches, { scope: 'all' });
    const mvpCard = document.getElementById('dashMvpCard');
    const mostMvps = this.statsEngine.getMostMvps(scopedMatches, players, { scope: 'all' });
    const formTitle = document.getElementById('formPulseTitle');
    const outcomeTitle = document.getElementById('analyticsOutcomeTitle');
    const hallTitle = document.getElementById('hallOfFameTitle');
    if (formTitle) formTitle.textContent = isSquadMode ? 'Practice Lite formasi' : 'O‘yinchilar formasi';
    if (outcomeTitle) outcomeTitle.textContent = isSquadMode ? 'Practice Lite natijasi' : 'Jamoa natijasi';
    if (hallTitle) hallTitle.textContent = isSquadMode ? 'Practice Lite Hall of Fame · Barcha vaqt' : 'Hall of Fame · Barcha vaqt';
    this.renderAnalyticsScopeComparison(periodMatches);
    const insightMatches = isSquadMode
      ? scopedMatches.map(match => ({ ...match, guestStats: [] }))
      : scopedMatches;
    this.renderMatchInsights('analyticsMatchInsights', insightMatches, players);
    this.renderRecords(this.getAnalyticsMatches(matches), players);

    const values = { dashTotalMatches: teamStats.totalMatches, dashWinRate: teamStats.winRate === null ? '—' : `${teamStats.winRate}%`, dashWins: teamStats.wins, dashLosses: teamStats.losses };
    Object.entries(values).forEach(([id, value]) => { const element = document.getElementById(id); if (element) element.textContent = value; });
    const meter = document.getElementById('dashOutcomeMeter');
    const known = teamStats.wins + teamStats.losses;
    if (meter) {
      meter.hidden = !known;
      meter.max = known || 1;
      meter.value = teamStats.wins;
      meter.textContent = teamStats.winRate === null ? '—' : `${teamStats.winRate}%`;
    }
    const coverage = document.getElementById('dashOutcomeCoverage');
    if (coverage) coverage.textContent = teamStats.totalMatches > known ? `${teamStats.totalMatches - known} ta natija noma’lum` : '';
    if (mvpCard) {
      mvpCard.innerHTML = `<h4>MVP yetakchisi</h4>${mostMvps?.mvpCount ? `<button type="button" class="evidence-link" data-player-id="${this.escapeHtml(mostMvps.player.id)}">${this.escapeHtml(mostMvps.player.name)}</button><p><strong>${mostMvps.mvpCount}</strong> ta MVP · KDA ${this.escapeHtml(mostMvps.stats.kdaRatio ?? '—')}</p>` : '<p>Tanlangan tarkibda MVP qayd etilmagan.</p>'}`;
      this.bindPlayerProfileLinks(mvpCard);
    }
  },

  renderMatchInsights(containerId, matches, players) {
    const container = document.getElementById(containerId);
    if (!container) return;
    const escapeHtml = window.escapeHtml || (value => this.escapeHtml(value));

    if (!matches.length) {
      container.innerHTML = `
        <div class="match-insights__empty">
          <span><i class="fa-solid fa-wave-square"></i></span>
          <div><p class="solar-eyebrow">MATCH DEBRIEF</p><h3>Insight uchun match kutilmoqda</h3><p>Birinchi match kiritilgach, uchta amaliy signal shu yerda paydo bo‘ladi.</p></div>
        </div>`;
      return;
    }

    const latest = [...matches].sort((a, b) => {
      const aDate = Date.parse(`${a.date || ''}T00:00:00`) || 0;
      const bDate = Date.parse(`${b.date || ''}T00:00:00`) || 0;
      if (aDate !== bDate) return bDate - aDate;
      return (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0);
    })[0];
    const insights = this.statsEngine.getMatchInsights(latest, matches, players);
    const dateLabel = window.StatsEngine.formatDateFormatted(latest.date);

    container.innerHTML = `
      <header class="match-insights__header">
        <div>
          <p class="solar-eyebrow">MATCH DEBRIEF / ${escapeHtml(dateLabel)}</p>
          <h3>Auto insight — tekshirilmagan taxmin</h3>
          <p>Statistik signalni qaror sifatida ishlatishdan oldin captain tekshiradi va Briefingda tasdiqlaydi.</p>
        </div>
        <div class="match-insights__actions">
          <span class="match-insights__result is-${latest.result}">${latest.result === 'win' ? 'W' : 'L'}</span>
          <button type="button" class="match-insights__open" data-match-id="${escapeHtml(latest.id)}">Matchni ochish <i class="fa-solid fa-arrow-up-right-from-square"></i></button>
        </div>
      </header>
      <div class="match-insights__grid">
        ${insights.map((insight, index) => `
          <article class="match-insight is-${insight.type}">
            <div class="match-insight__top"><span>${String(index + 1).padStart(2, '0')}</span><i class="fa-solid ${insight.icon}"></i></div>
            <p>${insight.label}</p>
            <h4>${escapeHtml(insight.title)}</h4>
            <div class="match-insight__metric">${escapeHtml(insight.metric)}</div>
            <small>${escapeHtml(insight.body)}</small>
          </article>`).join('')}
      </div>`;

    container.querySelector('[data-match-id]')?.addEventListener('click', () => {
      this.matchManager.renderMatchDetailModal(latest.id, players);
    });
  },

  // =====================================================================
  //  DASHBOARD TRENDS + PERFORMANCE FLOWCHART
  // =====================================================================
  renderDashboardTrends(period, range) {
    const container = document.getElementById('dashTrendsContent');
    if (!container) return;

    const matches = this.getAnalyticsMatches(this.dataStore.getMatches());
    const players = this.dataStore.getActivePlayers?.() || this.dataStore.getPlayers();
    if (!range) {
      document.getElementById('formPulseDescription').textContent = 'Tanlangan davrdagi matchlar.';
      container.innerHTML = '<p>Barcha vaqt uchun teng oldingi davr mavjud emas.</p>';
      return;
    }
    const trends = this.statsEngine.getPlayerTrends(matches, players, period, { scope: 'all', range });
    const windowMeta = trends[0]?.window;
    const description = document.getElementById('formPulseDescription');
    if (description) description.textContent = windowMeta?.anchorDate
      ? `Joriy davr ${windowMeta.currentLabel}. Oldingi teng davr ${windowMeta.previousLabel}.`
      : 'Bu davrda forma taqqoslash uchun match yo‘q.';

    const esc = value => this.escapeHtml(value);
    const number = value => Number.isFinite(value) ? value.toFixed(1) : '—';
    const rows = [...trends].filter(trend => trend.window.currentMatches || trend.window.previousMatches)
      .sort((a, b) => a.player.name.localeCompare(b.player.name));
    container.innerHTML = rows.length ? `<div class="evidence-form">${rows.map(trend => {
      const delta = trend.comparisonAvailable ? `${trend.diff > 0 ? '+' : ''}${number(trend.diff)} punkt` : 'Namuna yetarli emas';
      return `<details class="evidence-pair"><summary><strong>${esc(trend.player.name)}</strong><span>${trend.window.currentMatches} match</span><span>KDA ${esc(trend.currStats.kdaRatio ?? '—')}</span><b>${delta}</b></summary>
        <div class="evidence-periods">
          <div><small>Oldingi davr · ${esc(trend.window.previousLabel)}</small><strong>${number(trend.prevScore)}</strong><span>${trend.window.previousValidSamples} ta baho</span></div>
          <div><small>Joriy davr · ${esc(trend.window.currentLabel)}</small><strong>${number(trend.currentScore)}</strong><span>${trend.window.currentValidSamples} ta baho</span></div>
        </div><p>Shaxsiy indeks · oldingi mos kontekst = 100. Taqqoslash uchun har ikki davrda kamida uchta mos baho kerak.</p>
        <p>Joriy davr · WR ${trend.currStats.winRate == null ? '—' : esc(trend.currStats.winRate) + '%'} · K/D/A ${[trend.currStats.avgKills, trend.currStats.avgDeaths, trend.currStats.avgAssists].map(value => esc(value ?? '—')).join(' / ')}</p>
        <button type="button" class="evidence-link" data-trend-evidence="${esc(trend.player.id)}">Joriy davr matchlari</button>
        <button type="button" class="evidence-link" data-player-id="${esc(trend.player.id)}">Profilni ochish</button>
      </details>`;
    }).join('')}</div>` : '<p class="evidence-empty">Bu davrda forma taqqoslash uchun match yo‘q.</p>';
    container.querySelectorAll('[data-trend-evidence]').forEach(button => {
      button.onclick = () => this.openHistoryWith({ period: 'custom', ...range,
        participant: button.dataset.trendEvidence, scope: this.currentAnalyticsMode, evidence: 'eligible' });
    });
    this.bindPlayerProfileLinks(container);
  },

  // =====================================================================
  //  DREAM TEAM FORMATION LINEUP COMPONENT
  // =====================================================================
  renderRosterCoverage(matches, players) {
    const coverage = this.statsEngine.getRosterCoverage(matches, players, { scope: 'all' });
    return `<section class="roster-coverage card mb-4">
      <header><p class="section-eyebrow">TARKIB TAJRIBASI</p><h3>Rollar bo‘yicha qamrov</h3>
      <p>Tanlangan davrda kim qaysi rolda o‘ynagan? Match soni tajribani ko‘rsatadi, kuch yoki tayyorlik reytingini emas.</p></header>
      <div class="roster-coverage__grid">${coverage.map(item => `<article>
        <h4>${this.escapeHtml(item.role)}</h4><p>${item.observedPlayers ? `${item.observedPlayers} o‘yinchi kuzatilgan` : 'Hali match qayd etilmagan'}</p>
        <ul>${item.observations.map(player => `<li><button type="button" class="profile-link" data-player-id="${this.escapeHtml(player.playerId)}">${this.escapeHtml(player.name)}</button>
          <small>${player.matches} match · ${player.heroes} hero${player.assigned ? ' · belgilangan rol' : ''}</small></li>`).join('') || '<li>Bu rol bo‘yicha kuzatuv yo‘q.</li>'}</ul>
      </article>`).join('')}</div>
    </section>`;
  },


  // =====================================================================
  //  STATISTICS PAGE
  // =====================================================================
  renderStatistics(period, dateFrom, dateTo) {
    const content = document.getElementById('statsContent');
    const weekDateLabel = document.getElementById('weekDateLabel');
    if (!content) return;

    let filteredMatches = [];
    const fmt = window.StatsEngine.formatLargeNumber;
    const fmtDate = window.StatsEngine.formatDateFormatted;
    const full = value => value === null || value === undefined ? '—' : Number(value).toLocaleString();
    const metric = (value, digits = null) => {
      if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
      return digits === null ? this.escapeHtml(value) : Number(value).toFixed(digits);
    };
    const percent = value => metric(value) === '—' ? '—' : `${metric(value)}%`;
    const safeHero = value => value && value !== 'Ma’lumot yo‘q' ? this.escapeHtml(value) : '—';
    let periodTitle = 'Tanlangan hafta';
    let range = null;

    if (period === 'week') {
      filteredMatches = this.dataStore.getMatchesForWeek(this.selectedWeekDate);

      const week = window.EclipseDateUtils?.weekRange?.(this.selectedWeekDate);
      const monStr = week?.start || this.selectedWeekDate;
      const sunStr = week?.end || this.selectedWeekDate;
      range = { from: monStr, to: sunStr };
      periodTitle = `Hafta (${fmtDate(monStr)} – ${fmtDate(sunStr)})`;

      if (weekDateLabel) {
        weekDateLabel.innerHTML = `<i class="fa-regular fa-calendar-days"></i> <strong>${fmtDate(monStr)}</strong> – <strong>${fmtDate(sunStr)}</strong>`;
      }
    } else if (period === 'month') {
      const now = new Date();
      periodTitle = `Oy (${now.toLocaleDateString('uz-UZ', { month: 'long', year: 'numeric' })})`;
      const month = String(now.getMonth() + 1).padStart(2, '0');
      const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
      range = { from: `${now.getFullYear()}-${month}-01`, to: `${now.getFullYear()}-${month}-${lastDay}` };
      filteredMatches = this.dataStore.getMatchesForMonth(now.getFullYear(), now.getMonth() + 1);
    } else if (period === 'year') {
      const now = new Date();
      periodTitle = `Yil (${now.getFullYear()})`;
      range = { from: `${now.getFullYear()}-01-01`, to: `${now.getFullYear()}-12-31` };
      filteredMatches = this.dataStore.getMatchesForYear(now.getFullYear());
    } else if (period === 'custom' && dateFrom && dateTo) {
      periodTitle = `Oraliq (${fmtDate(dateFrom)} – ${fmtDate(dateTo)})`;
      range = { from: dateFrom, to: dateTo };
      filteredMatches = this.dataStore.getMatchesByDateRange(dateFrom, dateTo);
    } else {
      periodTitle = 'Barcha vaqt';
      filteredMatches = this.dataStore.getMatches();
    }

    const periodMatches = filteredMatches;
    filteredMatches = this.getAnalyticsMatches(periodMatches);
    this.renderDashboardTrends(period, range);

    const players = this.dataStore.getPlayers();
    const isSquadMode = this.currentAnalyticsMode === 'squad';
    const teamStats = this.statsEngine.getTeamStats(filteredMatches, { scope: 'all' });
    const trackedStats = this.getTrackedUnitStats(filteredMatches);
    const leaderboard = this.statsEngine.getLeaderboard(filteredMatches, players, { scope: 'all' });
    const mostMvps = this.statsEngine.getMostMvps(filteredMatches, players, { scope: 'all' });
    leaderboard.sort((a, b) => a.player.name.localeCompare(b.player.name));
    const totalMatches = isSquadMode ? trackedStats.totalMatches : teamStats.totalMatches;
    const wins = isSquadMode ? trackedStats.wins : teamStats.wins;
    const losses = isSquadMode ? trackedStats.losses : teamStats.losses;
    const winRate = isSquadMode ? trackedStats.winRate : teamStats.winRate;
    const dataQuality = window.StatsEngine.getDatasetQuality(filteredMatches);
    const readinessState = dataQuality.readiness === 'ready'
      ? 'ready'
      : dataQuality.readiness === 'review'
        ? 'review'
        : 'warning';
    const sampleLabel = dataQuality.sampleConfidence.label;
    const metricCoverage = dataQuality.metricCoverageRate === null ? 0 : dataQuality.metricCoverageRate;
    const verifiedPercent = dataQuality.verifiedRate || 0;
    const fullPercent = dataQuality.contractRate || 0;
    const coverage = dataQuality.matchMetricCoverage;

    let html = `
      <section class="data-readiness mb-4" data-state="${readinessState}" aria-label="Statistika ma’lumotlari tayyorligi">
        <header class="data-readiness__header">
          <div>
            <p class="section-eyebrow">DATA READINESS / ${isSquadMode ? 'PRACTICE LITE' : 'TEAM 5'}</p>
            <h3>${this.escapeHtml(dataQuality.label)}</h3>
            <p>${this.escapeHtml(periodTitle)} uchun sample, to‘liqlik va manba tasdig‘i alohida ko‘rsatiladi.</p>
          </div>
          <span class="data-readiness__status ${readinessState === 'ready' ? 'is-ready' : readinessState === 'review' ? 'is-review' : ''}">${dataQuality.readiness === 'unverified' ? 'MANBA TASDIG‘I KERAK' : dataQuality.readiness === 'ready' ? 'TAHLILGA TAYYOR' : dataQuality.readiness === 'review' ? 'TEKSHIRUV KERAK' : 'SAMPLE KUTILMOQDA'}</span>
        </header>
        <div class="data-readiness__metrics">
          <article class="data-readiness__metric ${totalMatches >= 6 ? 'is-ready' : totalMatches >= 3 ? 'is-warning' : 'is-review'}">
            <small>SAMPLE</small><strong>${totalMatches} match</strong><span>${sampleLabel}</span>
            <progress max="15" value="${Math.min(totalMatches, 15)}" aria-label="Sample hajmi ${totalMatches} match"></progress>
          </article>
          <article class="data-readiness__metric ${fullPercent >= 100 ? 'is-complete' : fullPercent >= 80 ? 'is-warning' : 'is-review'}">
            <small>KERAKLI MAYDONLAR</small><strong>${dataQuality.contractMatches}/${dataQuality.totalMatches}</strong><span>${metricCoverage}% kengaytirilgan metrikalar mavjud</span>
            <progress max="100" value="${fullPercent}" aria-label="To‘liq data ${fullPercent} foiz"></progress>
          </article>
          <article class="data-readiness__metric ${verifiedPercent >= 80 ? 'is-ready' : 'is-warning'}">
            <small>TASDIQLANGAN</small><strong>${dataQuality.verifiedMatches}/${dataQuality.totalMatches}</strong><span>${verifiedPercent}% source verified</span>
            <progress max="100" value="${verifiedPercent}" aria-label="Tasdiqlangan data ${verifiedPercent} foiz"></progress>
          </article>
          <article class="data-readiness__metric ${dataQuality.legacyMatches ? 'is-warning' : 'is-complete'}">
            <small>LEGACY MANBA</small><strong>${dataQuality.legacyMatches}</strong><span>${dataQuality.totalMatches === 0 ? 'Manba kutilmoqda' : dataQuality.legacyMatches ? 'Natija hisoblanadi, manba tasdiqlanmagan' : 'Yangi schema manbasi'}</span>
            <progress max="${Math.max(dataQuality.totalMatches, 1)}" value="${dataQuality.legacyMatches}" aria-label="Legacy manbalar ${dataQuality.legacyMatches} ta"></progress>
          </article>
        </div>
        <p class="data-readiness__note"><i class="fa-solid fa-shield-halved"></i><span>“To‘liq” metriclar borligini bildiradi, “tasdiqlangan” degani emas. Match coverage: vaqt ${coverage.durationSeconds}/${dataQuality.totalMatches}, Turret ${coverage.teamTurrets}/${dataQuality.totalMatches}.</span></p>
      </section>
      <div class="stats-grid mb-4">
        <div class="stat-card stat-card--primary">
          <div class="stat-card-title"><i class="fa-solid fa-gamepad"></i> ${isSquadMode ? 'Practice Lite matchlari' : 'Davrdagi Team 5 matchlar'}</div>
          <div class="stat-card-value">${totalMatches}</div>
          <div class="stat-card-desc">${isSquadMode ? '1–4 ECL o‘yinchisi bilan' : 'To‘liq 5/5 tarkib'}</div>
        </div>
        <div class="stat-card ${winRate === null ? '' : Number(winRate) >= 50 ? 'stat-card--success' : 'stat-card--danger'}">
          <div class="stat-card-title"><i class="fa-solid fa-trophy"></i> Win Rate</div>
          <div class="stat-card-value">${winRate === null ? '—' : `${winRate}%`}</div>
          <div class="stat-card-desc">${wins} W / ${losses} L</div>
          <button type="button" class="evidence-link" data-wr-evidence>Hisobga kirgan matchlar</button>
        </div>
        <div class="stat-card stat-card--gold">
          <div class="stat-card-title"><i class="fa-solid fa-burst"></i> ${isSquadMode ? 'ECL o‘yinchilari Damage' : 'Jami Damage'}</div>
          <div class="stat-card-value" title="${full(isSquadMode ? trackedStats.totalDamageDealt : teamStats.teamTotalDamageDealt)}">${fmt(isSquadMode ? trackedStats.totalDamageDealt : teamStats.teamTotalDamageDealt)}</div>
          ${isSquadMode ? `<div class="stat-card-desc">${this.trackedMetricCoverageLabel(trackedStats, 'damageDealt')}</div>` : ''}
          <div class="stat-card-desc">${isSquadMode ? `ECL Gold: ${fmt(trackedStats.totalGoldEarned)}` : `Jami Gold: ${fmt(teamStats.teamTotalGold)}`}</div>
          ${isSquadMode ? `<div class="stat-card-desc">${this.trackedMetricCoverageLabel(trackedStats, 'goldEarned')}</div>` : ''}
        </div>
        <div class="stat-card stat-card--primary">
          <div class="stat-card-title"><i class="fa-solid ${isSquadMode ? 'fa-people-group' : 'fa-chess-rook'}"></i> ${isSquadMode ? 'ECL qatnashuvi' : 'Obyektlar'}</div>
          ${isSquadMode
            ? `<div class="stat-card-value">${trackedStats.trackedAppearances}</div><div class="stat-card-desc">appearance · ${trackedStats.guestSlots} guest slot</div>`
            : `<div class="stat-card-value" style="font-size:1.75rem;">${teamStats.totalTurrets ?? '—'}</div><div class="stat-card-desc">turret olindi</div>`}
        </div>
      </div>
    `;

    if (isSquadMode) {
      const formations = [
        ['1 o‘yinchi', 1, 'fa-user'],
        ['Duo', 2, 'fa-user-group'],
        ['Trio', 3, 'fa-people-group'],
        ['4 kishilik', 4, 'fa-users']
      ];
      html += `
        <section class="party-distribution mb-4" aria-label="Practice Lite tarkiblari taqsimoti">
          <header><div><p class="section-eyebrow">PARTY COMPOSITION</p><h3>Tarkib bo‘yicha taqsimot</h3><p>Har bir matchda kuzatilgan Eclipse o‘yinchilari soni.</p></div><span>${trackedStats.totalMatches} match</span></header>
          <div class="party-distribution__grid">
            ${formations.map(([label, count, icon]) => {
              const sample = trackedStats.formationCounts[count];
              const result = trackedStats.formationResults[count];
              const confidence = window.StatsEngine.getSampleConfidence(sample);
              return `<article class="${sample ? 'has-data' : ''}"><i class="fa-solid ${icon}"></i><div><small>${label}</small><strong>${sample}<em> match</em></strong><span>${sample ? `${result.wins} W / ${result.losses} L · ${confidence.label}` : 'Sample yo‘q'}</span></div></article>`;
            }).join('')}
          </div>
          <p class="party-distribution__note"><i class="fa-solid fa-circle-info"></i> Guest natijalari ECL reytingi, Damage va Gold hisobiga qo‘shilmaydi.</p>
        </section>`;
    } else {
      html += this.renderRosterCoverage(filteredMatches, players);
    }

    if (mostMvps) {
      html += `<div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap:1rem; margin-bottom:1.5rem;">`;


      if (mostMvps) {
        html += `
          <div class="card" style="border: 1px solid var(--primary); background: linear-gradient(135deg, rgba(var(--primary-rgb),0.05) 0%, var(--bg-card-glass) 100%);">
            <span class="badge" style="background: var(--primary); color:#000; font-weight:bold;"><i class="fa-solid fa-crown"></i> MVP yetakchisi</span>
            <h3 style="font-size:1.75rem; color:var(--primary); margin-top:0.5rem; margin-bottom:0.25rem;">${this.escapeHtml(mostMvps.player.name)}</h3>
            <p style="color:var(--text-secondary); margin-bottom:0.75rem;">Davrdagi sovrinlar: <strong style="color:var(--secondary); font-size:1.2rem;">${mostMvps.mvpCount} MVP <i class="fa-solid fa-award"></i></strong></p>
            <div style="display:flex; justify-content:space-around; background:rgba(0,0,0,0.2); padding:0.5rem; border-radius:8px;">
              <div><strong>KDA</strong><br><span style="color:var(--success);">${metric(mostMvps.stats.kdaRatio)}</span></div>
              <div><strong>Asosiy hero</strong><br><span style="color:var(--secondary);">${safeHero(mostMvps.stats.favoriteHero)}</span></div>
              <div><strong>O‘rtacha ball</strong><br><span style="color:var(--primary);">${metric(mostMvps.stats.avgInGameScore)}</span></div>
            </div>
          </div>
        `;
      }

      html += `</div>`;
    }

    // MATCH DURATION & PACING SECTION
    const durationStats = this.statsEngine.getMatchDurationStats(filteredMatches, { scope: 'all' });
    if (durationStats.hasData) {
      const longest = durationStats.longestMatch;
      const shortest = durationStats.shortestMatch;
      const fastestWin = durationStats.fastestWin;

      html += `
        <div class="card mb-4" style="background: linear-gradient(135deg, rgba(var(--primary-rgb), 0.03) 0%, var(--bg-card-glass) 100%); border: 1px solid rgba(var(--primary-rgb), 0.25);">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-bottom:1rem;">
            <div>
              <span class="badge" style="background:rgba(var(--primary-rgb),0.15); color:var(--primary); font-weight:700;"><i class="fa-regular fa-clock"></i> MATCH RITMI VA VAQT</span>
              <h3 style="font-size:1.35rem; color:var(--text-primary); margin:0.35rem 0 0.15rem 0;">Match davomiyligi va rekordlar</h3>
              <p style="color:var(--text-muted); margin:0; font-size:0.85rem;">Davrdagi eng uzun, eng qisqa va eng tez g‘alaba.</p>
            </div>
            <div style="background:rgba(0,0,0,0.3); border:1px solid var(--border-light); padding:0.5rem 1rem; border-radius:8px; text-align:right;">
              <div style="color:var(--text-muted); font-size:0.75rem;">AVG MATCH DURATION</div>
              <div style="font-size:1.4rem; font-weight:bold; color:var(--primary);">${durationStats.avgDurationFormatted}</div>
            </div>
          </div>

          <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 1rem;">
            <div style="background:rgba(0,0,0,0.35); padding:1rem; border-radius:10px; border:1px solid rgba(245,158,11,0.3);">
              <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.4rem;">
                <span style="font-size:0.75rem; color:var(--warning); text-transform:uppercase; font-weight:700;"><i class="fa-solid fa-hourglass-end"></i> Eng uzun match</span>
                <span class="badge ${longest.result === 'win' ? 'badge-win' : 'badge-loss'}" style="font-size:0.65rem;">${longest.result.toUpperCase()}</span>
              </div>
              <div style="font-size:1.75rem; font-weight:800; color:var(--warning);">${longest.durationFormatted || window.StatsEngine.formatDuration(longest.durationSeconds)}</div>
              <div style="color:var(--text-secondary); font-size:0.8rem; margin-top:0.25rem;">
                ${this.escapeHtml(fmtDate(longest.date))} ${longest.notes ? `• <em>${this.escapeHtml(longest.notes)}</em>` : ''}
              </div>
            </div>

            <div style="background:rgba(0,0,0,0.35); padding:1rem; border-radius:10px; border:1px solid rgba(var(--primary-rgb),0.3);">
              <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.4rem;">
                <span style="font-size:0.75rem; color:var(--primary); text-transform:uppercase; font-weight:700;"><i class="fa-solid fa-bolt"></i> Eng qisqa match</span>
                <span class="badge ${shortest.result === 'win' ? 'badge-win' : 'badge-loss'}" style="font-size:0.65rem;">${shortest.result.toUpperCase()}</span>
              </div>
              <div style="font-size:1.75rem; font-weight:800; color:var(--primary);">${shortest.durationFormatted || window.StatsEngine.formatDuration(shortest.durationSeconds)}</div>
              <div style="color:var(--text-secondary); font-size:0.8rem; margin-top:0.25rem;">
                ${this.escapeHtml(fmtDate(shortest.date))} ${shortest.notes ? `• <em>${this.escapeHtml(shortest.notes)}</em>` : ''}
              </div>
            </div>

            ${fastestWin ? `
              <div style="background:rgba(0,0,0,0.35); padding:1rem; border-radius:10px; border:1px solid rgba(16,185,129,0.3);">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.4rem;">
                  <span style="font-size:0.75rem; color:var(--success); text-transform:uppercase; font-weight:700;"><i class="fa-solid fa-gauge-high"></i> Eng tez g‘alaba</span>
                  <span class="badge badge-win" style="font-size:0.65rem;">VICTORY</span>
                </div>
                <div style="font-size:1.75rem; font-weight:800; color:var(--success);">${fastestWin.durationFormatted || window.StatsEngine.formatDuration(fastestWin.durationSeconds)}</div>
                <div style="color:var(--text-secondary); font-size:0.8rem; margin-top:0.25rem;">
                  ${this.escapeHtml(fmtDate(fastestWin.date))} ${fastestWin.notes ? `• <em>${this.escapeHtml(fastestWin.notes)}</em>` : ''}
                </div>
              </div>
            ` : ''}

            <div style="background:rgba(0,0,0,0.35); padding:1rem; border-radius:10px; border:1px solid var(--border-light);">
              <div style="font-size:0.75rem; color:var(--text-muted); text-transform:uppercase; font-weight:700; margin-bottom:0.4rem;"><i class="fa-solid fa-gamepad"></i> Jami o‘yin vaqti</div>
              <div style="font-size:1.75rem; font-weight:800; color:var(--text-primary);">${durationStats.totalDurationFormatted}</div>
              <div style="color:var(--text-secondary); font-size:0.8rem; margin-top:0.25rem;">
                Vaqti yozilgan ${durationStats.count} match
              </div>
            </div>
          </div>
        </div>
      `;
    }

    const durationBreakdown = this.statsEngine.getGameDurationBreakdown(filteredMatches, { scope: 'all' });
    if (durationBreakdown.hasData) {
      html += window.StatsEngine.renderDurationAnalyticsHtml(durationBreakdown);
    }

    html += `
      <div class="card mb-4">
        <h3 class="card-title mb-3"><i class="fa-solid fa-list"></i> O‘yinchilar natijalari — ${periodTitle}</h3>
        <p class="text-muted">Alifbo tartibida. Turli rollar bitta kuch reytingida solishtirilmaydi. Index — faqat qo‘shimcha tajribaviy ko‘rsatkich.</p>
        <div class="table-responsive">
          <table class="data-table">
            <thead>
              <tr>
                <th>№</th>
                <th>O‘yinchi</th>
                <th>Match</th>
                <th>Asosiy hero</th>
                <th>K / D / A</th>
                <th>KDA</th>
                <th>O‘rt. ball</th>
                <th>O‘rt. Damage</th>
                <th>TF qatnashuv</th>
                <th>O‘rt. Gold</th>
                <th>Medallar</th>
                <th>Index · tajriba</th>
              </tr>
            </thead>
            <tbody>
    `;

    if (leaderboard.length === 0) {
      html += `<tr><td colspan="12" class="text-center" style="padding:2rem;">Bu davrda ${isSquadMode ? 'Practice Lite' : 'Team 5'} statistikasi uchun match yo‘q.</td></tr>`;
    } else {
      leaderboard.forEach((item, idx) => {
        const rankIcon = String(idx + 1);
        html += `
          <tr>
            <td><strong>${rankIcon}</strong></td>
            <td><button type="button" class="profile-link" data-player-id="${this.escapeHtml(item.player.id)}">${this.escapeHtml(item.player.name)}</button></td>
            <td>${item.stats.matchesPlayed}</td>
            <td><span class="badge" style="background:rgba(255,255,255,0.05);">${safeHero(item.stats.favoriteHero)}</span></td>
            <td>${metric(item.stats.avgKills)} / ${metric(item.stats.avgDeaths)} / ${metric(item.stats.avgAssists)}</td>
            <td><strong style="color:${item.stats.kdaRatio !== null && Number(item.stats.kdaRatio) >= 3 ? 'var(--success)' : item.stats.kdaRatio === null ? 'var(--text-muted)' : 'var(--text-primary)'}">${metric(item.stats.kdaRatio)}</strong></td>
            <td>${metric(item.stats.avgInGameScore)}</td>
            <td><span title="${full(item.stats.totalDamageDealt)} jami">${fmt(item.stats.avgDamageDealt)}</span></td>
            <td>${percent(item.stats.avgTeamfightParticipation)}</td>
            <td><span title="${full(item.stats.totalGoldEarned)} jami">${fmt(item.stats.avgGoldEarned)}</span></td>
            <td>
              <span class="medal medal-mvp" title="${item.stats.mvpCount} MVPs">${item.stats.mvpCount}</span>
              <span class="medal medal-supreme" title="${item.stats.supremeCount || 0} Supreme (Supreme MVP ham kiradi)">${item.stats.supremeCount || 0}</span>
              <span class="medal medal-gold" title="${item.stats.goldCount} Gold">${item.stats.goldCount}</span>
              <span class="medal medal-silver" title="${item.stats.silverCount} Silver">${item.stats.silverCount}</span>
              <span class="medal medal-choco" title="${item.stats.bronzeCount} Bronze">${item.stats.bronzeCount}</span>
            </td>
            <td><strong style="color:var(--secondary);" title="${this.escapeHtml(item.stats.eclipseIndexReason || window.StatsEngine.ECLIPSE_INDEX_FORMULA.description)}">${metric(item.stats.performanceScore, 2)}</strong></td>
          </tr>
        `;
      });
    }

    html += `</tbody></table></div></div>`;

    // TEAM-WIDE HERO META & PICK / WIN RATE SHOWCASE
    const teamHeroAnalytics = this.statsEngine.getTeamHeroAnalytics(filteredMatches, players, { scope: 'all' });
    let teamHeroCardsHtml = '';

    if (teamHeroAnalytics.heroes.length === 0) {
      teamHeroCardsHtml = `<p style="color:var(--text-muted); text-align:center; padding:1.5rem;">Bu davr uchun hero meta ma’lumoti yo‘q.</p>`;
    } else {
      teamHeroCardsHtml = '<div class="hero-analytics-grid">';
      teamHeroAnalytics.heroes.forEach(h => {
        const tierClass = h.metaTier === 'S+' ? 'tier-splus' : h.metaTier === 'S' ? 'tier-s' : '';
        const tagClass = h.metaTier === 'S+' ? 'mastery-tag-splus' :
                         h.metaTier === 'S' ? 'mastery-tag-s' :
                         h.metaTier === 'A' ? 'mastery-tag-a' :
                         h.metaTier === 'B' ? 'mastery-tag-b' : 'mastery-tag-c';

        const hasWinRate = h.winRateNum !== null && h.winRateNum !== undefined && Number.isFinite(Number(h.winRateNum));
        const hasUseRate = h.useRateNum !== null && h.useRateNum !== undefined && Number.isFinite(Number(h.useRateNum));
        const winRateValue = hasWinRate ? Math.max(0, Math.min(Number(h.winRateNum), 100)) : 0;
        const useRateValue = hasUseRate ? Math.max(0, Math.min(Number(h.useRateNum), 100)) : 0;
        const winRateFillClass = !hasWinRate ? '' : winRateValue >= 75 ? 'fill-winrate-god' :
                                 winRateValue >= 50 ? 'fill-winrate-high' :
                                 winRateValue >= 35 ? 'fill-winrate-med' : 'fill-winrate-low';
        const topPilotsStr = h.pilots.map(p => `${this.escapeHtml(p.playerName)} (${metric(p.picks)}G)`).join(', ');
        const safeHeroName = this.escapeHtml(h.heroName || 'Noma’lum hero');
        const safeTier = this.escapeHtml(h.metaTier || '—');

        teamHeroCardsHtml += `
          <div class="shiny-hero-card ${tierClass}">
            <div>
              <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:0.5rem;">
                <div>
                  <h4 style="font-size:1.35rem; font-weight:800; color:var(--text-primary); margin:0;">${safeHeroName}</h4>
                  <div style="font-size:0.75rem; color:var(--text-muted); margin-top:2px;">
                    ${isSquadMode ? 'ECL pick' : 'Team pick'}: <strong>${h.totalPicks}</strong> (${h.wins}W – ${h.losses}L)
                  </div>
                </div>
                <span class="mastery-tag ${tagClass}">
                  ${safeTier} TIER
                </span>
              </div>

              <!-- Visual Win Rate & Use Rate Meters -->
              <div class="rate-meter-group">
                <div class="rate-meter-item">
                  <div class="rate-meter-header">
                    <span><i class="fa-solid fa-trophy" style="color:var(--secondary);"></i> ${isSquadMode ? 'Pick Win Rate' : 'Team Win Rate'}</span>
                    <strong style="color:${!hasWinRate ? 'var(--text-muted)' : winRateValue >= 50 ? 'var(--success)' : 'var(--danger)'};">${percent(h.winRate)}</strong>
                  </div>
                  <div class="rate-meter-track">
                    <div class="rate-meter-fill ${winRateFillClass}" style="width: ${winRateValue}%;"></div>
                  </div>
                </div>

                <div class="rate-meter-item">
                  <div class="rate-meter-header">
                    <span><i class="fa-solid fa-chart-pie" style="color:var(--primary);"></i> ${isSquadMode ? 'ECL Pick Rate' : 'Team Pick Rate'}</span>
                    <strong style="color:${hasUseRate ? 'var(--primary)' : 'var(--text-muted)'};">${percent(h.useRate)}</strong>
                  </div>
                  <div class="rate-meter-track">
                    <div class="rate-meter-fill ${hasUseRate ? 'fill-userate' : ''}" style="width: ${useRateValue}%;"></div>
                  </div>
                </div>
              </div>
            </div>

            <div>
              <div class="shiny-stat-chips">
                <div>${isSquadMode ? 'Tracked KDA' : 'Team KDA'}<strong>${metric(h.kdaRatio)}</strong></div>
                <div>O‘rt. ball<strong>${metric(h.avgScore)}</strong></div>
                <div>O‘rt. Damage<strong>${fmt(h.avgDamageDealt)}</strong></div>
              </div>

              <div style="font-size:0.75rem; color:var(--text-muted); margin-top:0.6rem; text-align:center;">
                O‘yinchilar: <strong style="color:var(--text-secondary);">${topPilotsStr}</strong>
              </div>
            </div>
          </div>
        `;
      });
      teamHeroCardsHtml += '</div>';
    }

    html += `
      <div class="shiny-container mb-4">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-bottom:0.5rem;">
          <div>
            <span class="badge" style="background:linear-gradient(135deg, var(--primary) 0%, var(--secondary) 100%); color:#000; font-weight:800;">
              <i class="fa-solid fa-fire"></i> ${isSquadMode ? 'ECL HERO POOLI' : 'TEAM META VA HERO DARAJASI'}
            </span>
            <h3 style="font-size:1.5rem; color:var(--text-primary); margin:0.35rem 0 0.15rem 0;">
              ${isSquadMode ? 'Practice Lite hero pooli' : 'Hero pool, Win Rate va Pick Rate'} — ${periodTitle}
            </h3>
            <p style="color:var(--text-secondary); margin:0; font-size:0.85rem;">
              ${isSquadMode ? 'Faqat kuzatilgan ECL o‘yinchilarining hero tanlovi va natijasi.' : 'Eclipse tanlagan herolar, ularning natijasi va eng ko‘p o‘ynagan jamoadoshlar.'}
            </p>
          </div>
        </div>

        ${teamHeroCardsHtml}
      </div>
    `;

    content.innerHTML = html;
    const wrEvidence = content.querySelector('[data-wr-evidence]');
    if (wrEvidence) wrEvidence.onclick = () => this.openHistoryWith({ ...(range ? { period: 'custom', ...range } : {}),
      scope: this.currentAnalyticsMode, evidence: 'wr' });
    this.bindPlayerProfileLinks(content);
    if (document.getElementById('page-statistics')?.classList?.contains('active')) {
      this.renderAnalyticsArchive(this.dataStore.getMatches(), this.dataStore.getAllPlayers?.() || players, periodMatches);
    }
  },

  // =====================================================================
  //  RECORDS PAGE
  // =====================================================================
  renderRecords(matches, players) {
    const isSquadMode = this.currentAnalyticsMode === 'squad';
    const records = this.statsEngine.getAllTimeRecords(matches, players, { scope: 'all' });
    const teamStats = this.statsEngine.getTeamStats(matches, { scope: 'all' });
    const trackedStats = this.getTrackedUnitStats(matches);
    const careerTotals = this.statsEngine.getCareerTotals(matches, players, { scope: 'all' });
    const aggregateStats = isSquadMode ? {
      damageDealt: trackedStats.totalDamageDealt,
      damageReceived: trackedStats.totalDamageReceived,
      turretDamage: trackedStats.totalTurretDamage,
      gold: trackedStats.totalGoldEarned,
    } : {
      damageDealt: teamStats.teamTotalDamageDealt,
      damageReceived: teamStats.teamTotalDamageReceived,
      turretDamage: teamStats.teamTotalTurretDamage,
      gold: teamStats.teamTotalGold,
    };
    const fmt = window.StatsEngine.formatLargeNumber;
    const fmtDate = window.StatsEngine.formatDateFormatted;
    const full = value => value === null || value === undefined ? '—' : Number(value).toLocaleString();
    const peakValue = (record, localized = false) => record?.value === null || record?.value === undefined ? '—' : (localized ? Number(record.value).toLocaleString() : record.value);
    const peakMeta = record => record
      ? `${this.escapeHtml(record.playerName || 'Noma’lum')} (${this.escapeHtml(record.heroUsed || 'Hero yo‘q')}) — ${this.escapeHtml(fmtDate(record.date))}`
      : 'Ma’lumot kutilmoqda';

    const awardsContainer = document.getElementById('awardsContainer');
    const recordsContainer = document.getElementById('recordsContainer');


    if (awardsContainer) {
      const today = window.EclipseDateUtils?.today?.() || new Date().toLocaleDateString('en-CA');
      const now = new Date();

      const weekMatches = this.getAnalyticsMatches(this.dataStore.getMatchesForWeek(today));
      const monthMatches = this.getAnalyticsMatches(this.dataStore.getMatchesForMonth(now.getFullYear(), now.getMonth() + 1));
      const yearMatches = this.getAnalyticsMatches(this.dataStore.getMatchesForYear(now.getFullYear()));

      const mostWeeklyMvp = this.statsEngine.getMostMvps(weekMatches, players, { scope: 'all' });
      const mostMonthlyMvp = this.statsEngine.getMostMvps(monthMatches, players, { scope: 'all' });
      const mostYearlyMvp = this.statsEngine.getMostMvps(yearMatches, players, { scope: 'all' });

      awardsContainer.innerHTML = `
        <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 1rem; margin-bottom: 1.5rem;">
          <div class="award-card" style="border-color:var(--primary);">
            <span class="badge" style="background:var(--primary); color:#000;"><i class="fa-solid fa-crown"></i> HAFTA MVP</span>
            <h3 style="font-size:1.6rem; margin-top:0.5rem; color:var(--text-primary); margin-bottom:0.25rem;">${mostWeeklyMvp ? this.escapeHtml(mostWeeklyMvp.player.name) : '—'}</h3>
            <p style="margin:0; font-size:1.1rem; color:var(--secondary); font-weight:bold;">${mostWeeklyMvp ? mostWeeklyMvp.mvpCount + ' MVP' : 'Match kutilmoqda'}</p>
          </div>
          <div class="award-card" style="border-color:var(--secondary);">
            <span class="badge" style="background:var(--secondary); color:#000;"><i class="fa-solid fa-crown"></i> OY MVP</span>
            <h3 style="font-size:1.6rem; margin-top:0.5rem; color:var(--secondary); margin-bottom:0.25rem;">${mostMonthlyMvp ? this.escapeHtml(mostMonthlyMvp.player.name) : '—'}</h3>
            <p style="margin:0; font-size:1.1rem; color:var(--secondary); font-weight:bold;">${mostMonthlyMvp ? mostMonthlyMvp.mvpCount + ' MVP' : 'Match kutilmoqda'}</p>
          </div>
          <div class="award-card" style="border-color:var(--success);">
            <span class="badge" style="background:var(--success); color:#071019;"><i class="fa-solid fa-crown"></i> YIL MVP</span>
            <h3 style="font-size:1.6rem; margin-top:0.5rem; color:var(--success); margin-bottom:0.25rem;">${mostYearlyMvp ? this.escapeHtml(mostYearlyMvp.player.name) : '—'}</h3>
            <p style="margin:0; font-size:1.1rem; color:var(--secondary); font-weight:bold;">${mostYearlyMvp ? mostYearlyMvp.mvpCount + ' MVP' : 'Match kutilmoqda'}</p>
          </div>
        </div>
      `;
    }

    if (recordsContainer) {
      const alphabeticalTotals = [...careerTotals].sort((a, b) => a.player.name.localeCompare(b.player.name));

      let careerRows = '';
      if (alphabeticalTotals.length === 0) {
        careerRows = `<tr><td colspan="10" class="text-center" style="padding:2rem;">Hall of Fame uchun hali ${isSquadMode ? 'Practice Lite' : 'Team 5'} statistikasi yo‘q.</td></tr>`;
      } else {
        alphabeticalTotals.forEach((item, idx) => {
          const rankIcon = String(idx + 1);
          careerRows += `
            <tr>
              <td><strong>${rankIcon}</strong></td>
              <td><button type="button" class="profile-link" data-player-id="${this.escapeHtml(item.player.id)}">${this.escapeHtml(item.player.name)}</button></td>
              <td>${item.stats.matchesPlayed}</td>
              <td><strong style="color:var(--secondary);" title="${full(item.stats.totalDamageDealt)}">${fmt(item.stats.totalDamageDealt)}</strong></td>
              <td><span title="${full(item.stats.totalDamageReceived)}">${fmt(item.stats.totalDamageReceived)}</span></td>
              <td><span title="${full(item.stats.totalTurretDamage)}">${fmt(item.stats.totalTurretDamage)}</span></td>
              <td><span title="${full(item.stats.totalGoldEarned)}">${fmt(item.stats.totalGoldEarned)}</span></td>
              <td>${full(item.stats.totalKills)} / ${full(item.stats.totalDeaths)} / ${full(item.stats.totalAssists)}</td>
              <td><strong style="color:var(--secondary);">${item.stats.mvpCount} <i class="fa-solid fa-crown"></i></strong></td>
              <td><i class="fa-solid fa-fire" style="color:var(--secondary);"></i> ${item.stats.savageCount} / <i class="fa-solid fa-bolt" style="color:var(--primary);"></i> ${item.stats.maniacCount}</td>
            </tr>
          `;
        });
      }

      recordsContainer.innerHTML = `
        <div class="card mb-4" style="background: linear-gradient(135deg, rgba(var(--secondary-rgb),0.03) 0%, var(--bg-card-glass) 100%);">
          <h3 class="card-title mb-3" style="color:var(--secondary);"><i class="fa-solid fa-chart-line"></i> ${isSquadMode ? 'ECL o‘yinchilarining Practice Lite ko‘rsatkichlari' : 'Jamoaning barcha vaqt ko‘rsatkichlari'}</h3>
          <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 1rem;">
            <div style="background:rgba(0,0,0,0.3); padding:1rem; border-radius:8px; border:1px solid var(--border-light);">
              <div style="color:var(--text-muted); font-size:0.8rem; text-transform:uppercase;">Jami Damage</div>
              <div style="font-size:1.75rem; font-weight:bold; color:var(--secondary);" title="${full(aggregateStats.damageDealt)}">${fmt(aggregateStats.damageDealt)}</div>
              ${isSquadMode ? `<div class="stat-card-desc">${this.trackedMetricCoverageLabel(trackedStats, 'damageDealt')}</div>` : ''}
            </div>
            <div style="background:rgba(0,0,0,0.3); padding:1rem; border-radius:8px; border:1px solid var(--border-light);">
              <div style="color:var(--text-muted); font-size:0.8rem; text-transform:uppercase;">Qabul qilingan Damage</div>
              <div style="font-size:1.75rem; font-weight:bold; color:var(--primary);" title="${full(aggregateStats.damageReceived)}">${fmt(aggregateStats.damageReceived)}</div>
              ${isSquadMode ? `<div class="stat-card-desc">${this.trackedMetricCoverageLabel(trackedStats, 'damageReceived')}</div>` : ''}
            </div>
            <div style="background:rgba(0,0,0,0.3); padding:1rem; border-radius:8px; border:1px solid var(--border-light);">
              <div style="color:var(--text-muted); font-size:0.8rem; text-transform:uppercase;">Turret Damage</div>
              <div style="font-size:1.75rem; font-weight:bold; color:var(--success);" title="${full(aggregateStats.turretDamage)}">${fmt(aggregateStats.turretDamage)}</div>
              ${isSquadMode ? `<div class="stat-card-desc">${this.trackedMetricCoverageLabel(trackedStats, 'turretDamage')}</div>` : ''}
            </div>
            <div style="background:rgba(0,0,0,0.3); padding:1rem; border-radius:8px; border:1px solid var(--border-light);">
              <div style="color:var(--text-muted); font-size:0.8rem; text-transform:uppercase;">Jami Gold</div>
              <div style="font-size:1.75rem; font-weight:bold; color:var(--warning);" title="${full(aggregateStats.gold)}">${fmt(aggregateStats.gold)}</div>
              ${isSquadMode ? `<div class="stat-card-desc">${this.trackedMetricCoverageLabel(trackedStats, 'goldEarned')}</div>` : ''}
            </div>
          </div>
        </div>

        <div class="card mb-4">
          <h3 class="card-title mb-3"><i class="fa-solid fa-ranking-star"></i> O‘yinchilar career ko‘rsatkichlari</h3>
          <p style="color:var(--text-muted); font-size:0.8rem; margin-bottom:1rem;">Alifbo tartibidagi tarixiy yig‘indilar — kuch reytingi emas. Ko‘proq o‘ynagan yoki boshqa roldagi o‘yinchilarning jami raqamlari tabiiy ravishda farq qiladi.</p>
          <div class="table-responsive">
            <table class="data-table">
              <thead>
                <tr>
                  <th>№</th>
                  <th>O‘yinchi</th>
                  <th>Match</th>
                  <th>Jami Damage</th>
                  <th>Qabul Damage</th>
                  <th>Turret Damage</th>
                  <th>Jami Gold</th>
                  <th>K / D / A</th>
                  <th>MVP</th>
                  <th>Savage / Maniac</th>
                </tr>
              </thead>
              <tbody>
                ${careerRows}
              </tbody>
            </table>
          </div>
        </div>

        <div class="card mb-4">
          <h3 class="card-title mb-3"><i class="fa-solid fa-bolt"></i> Bitta matchdagi rekordlar</h3>
          <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 1rem;">
            <div style="background:rgba(255,255,255,0.02); padding:1rem; border-radius:8px; border:1px solid var(--border-light);">
              <div style="color:var(--text-muted); font-size:0.8rem; text-transform:uppercase;">Eng ko‘p kill</div>
              <div style="font-size:1.75rem; font-weight:bold; color:var(--danger);">${peakValue(records.highestKills)}</div>
              <div style="color:var(--text-secondary); font-size:0.8rem;">${peakMeta(records.highestKills)}</div>
            </div>
            <div style="background:rgba(255,255,255,0.02); padding:1rem; border-radius:8px; border:1px solid var(--border-light);">
              <div style="color:var(--text-muted); font-size:0.8rem; text-transform:uppercase;">Eng ko‘p assist</div>
              <div style="font-size:1.75rem; font-weight:bold; color:var(--primary);">${peakValue(records.highestAssists)}</div>
              <div style="color:var(--text-secondary); font-size:0.8rem;">${peakMeta(records.highestAssists)}</div>
            </div>
            <div style="background:rgba(255,255,255,0.02); padding:1rem; border-radius:8px; border:1px solid var(--border-light);">
              <div style="color:var(--text-muted); font-size:0.8rem; text-transform:uppercase;">Eng yuqori Damage</div>
              <div style="font-size:1.75rem; font-weight:bold; color:var(--secondary);">${peakValue(records.highestDamage, true)}</div>
              <div style="color:var(--text-secondary); font-size:0.8rem;">${peakMeta(records.highestDamage)}</div>
            </div>
            <div style="background:rgba(255,255,255,0.02); padding:1rem; border-radius:8px; border:1px solid var(--border-light);">
              <div style="color:var(--text-muted); font-size:0.8rem; text-transform:uppercase;">Eng yuqori Gold</div>
              <div style="font-size:1.75rem; font-weight:bold; color:var(--success);">${peakValue(records.highestGold, true)}</div>
              <div style="color:var(--text-secondary); font-size:0.8rem;">${peakMeta(records.highestGold)}</div>
            </div>
          </div>
        </div>

        <div class="card mb-4" style="background: linear-gradient(135deg, rgba(var(--primary-rgb),0.03) 0%, var(--bg-card-glass) 100%); border: 1px solid rgba(var(--primary-rgb),0.25);">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-bottom:1rem;">
            <h3 class="card-title" style="margin:0;"><i class="fa-regular fa-clock" style="color:var(--primary);"></i> Match davomiyligi rekordlari</h3>
            <div style="font-size:0.85rem; color:var(--text-muted);">
              O‘rtacha: <strong style="color:var(--primary);">${teamStats.avgDurationFormatted}</strong> · Jami: <strong style="color:var(--secondary);">${teamStats.totalDurationFormatted}</strong>
            </div>
          </div>
          <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 1rem;">
            <div style="background:rgba(0,0,0,0.35); padding:1rem; border-radius:10px; border:1px solid rgba(245,158,11,0.3);">
              <div style="color:var(--warning); font-size:0.75rem; text-transform:uppercase; font-weight:700;"><i class="fa-solid fa-hourglass-end"></i> Eng uzun match</div>
              <div style="font-size:1.75rem; font-weight:800; color:var(--warning); margin-top:0.25rem;">
                ${records.longestMatch ? (records.longestMatch.durationFormatted || window.StatsEngine.formatDuration(records.longestMatch.durationSeconds)) : '-'}
              </div>
              <div style="color:var(--text-secondary); font-size:0.8rem; margin-top:0.25rem;">
                ${records.longestMatch ? `${fmtDate(records.longestMatch.date)} • <span class="badge ${records.longestMatch.result === 'win' ? 'badge-win' : 'badge-loss'}" style="font-size:0.65rem;">${records.longestMatch.result === 'win' ? 'W' : 'L'}</span>` : 'Davomiylik kiritilmagan'}
              </div>
            </div>

            <div style="background:rgba(0,0,0,0.35); padding:1rem; border-radius:10px; border:1px solid rgba(16,185,129,0.3);">
              <div style="color:var(--success); font-size:0.75rem; text-transform:uppercase; font-weight:700;"><i class="fa-solid fa-gauge-high"></i> Eng tez g‘alaba</div>
              <div style="font-size:1.75rem; font-weight:800; color:var(--success); margin-top:0.25rem;">
                ${records.fastestWin ? (records.fastestWin.durationFormatted || window.StatsEngine.formatDuration(records.fastestWin.durationSeconds)) : '-'}
              </div>
              <div style="color:var(--text-secondary); font-size:0.8rem; margin-top:0.25rem;">
                ${records.fastestWin ? `${this.escapeHtml(fmtDate(records.fastestWin.date))} • ${this.escapeHtml(records.fastestWin.notes || 'Izoh yo‘q')}` : 'Davomiylik kiritilmagan'}
              </div>
            </div>

            <div style="background:rgba(0,0,0,0.35); padding:1rem; border-radius:10px; border:1px solid rgba(var(--primary-rgb),0.3);">
              <div style="color:var(--primary); font-size:0.75rem; text-transform:uppercase; font-weight:700;"><i class="fa-solid fa-bolt"></i> Eng qisqa match</div>
              <div style="font-size:1.75rem; font-weight:800; color:var(--primary); margin-top:0.25rem;">
                ${records.shortestMatch ? (records.shortestMatch.durationFormatted || window.StatsEngine.formatDuration(records.shortestMatch.durationSeconds)) : '-'}
              </div>
              <div style="color:var(--text-secondary); font-size:0.8rem; margin-top:0.25rem;">
                ${records.shortestMatch ? `${fmtDate(records.shortestMatch.date)} • <span class="badge ${records.shortestMatch.result === 'win' ? 'badge-win' : 'badge-loss'}" style="font-size:0.65rem;">${records.shortestMatch.result === 'win' ? 'W' : 'L'}</span>` : 'Davomiylik kiritilmagan'}
              </div>
            </div>
          </div>
        </div>
      `;
      this.bindPlayerProfileLinks(recordsContainer);
    }

    this.renderAchievements(matches, players);
  },

  renderAchievements(matches, players) {
    const mount = document.getElementById('matchAchievements');
    const evidence = window.EclipseRosterEvidence;
    if (!mount || !evidence) return;
    const esc = value => this.escapeHtml(value);
    const entries = evidence.achievements(matches, players);
    const count = kind => new Set(entries.filter(entry => entry.kind === kind).map(entry => entry.match.id)).size;
    let visible = 6;
    mount.innerHTML = `<section class="evidence-panel"><header class="evidence-heading"><div><h4>Maniac va Savage</h4><p>${count('Savage')} matchda Savage · ${count('Maniac')} matchda Maniac</p><small>Har bir o‘yinchi va match uchun eng yuqori qayd ko‘rsatiladi.</small></div>
      <label>O‘yinchi<select data-achievement-player><option value="">Barcha o‘yinchilar</option>${players.filter(p => entries.some(item => item.player.id === p.id)).map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select></label></header>
      <div data-achievement-rows></div><button type="button" class="btn btn-secondary" data-achievement-more>Yana ko‘rsatish</button></section>`;
    const list = mount.querySelector('[data-achievement-rows]');
    const more = mount.querySelector('[data-achievement-more]');
    const picker = mount.querySelector('[data-achievement-player]');
    const draw = () => {
      const filtered = entries.filter(item => !picker.value || item.player.id === picker.value);
      list.innerHTML = filtered.length ? `<ul class="evidence-awards">${filtered.slice(0, visible).map(({ kind, match, row, player }) => {
        const hero = this.heroDb?.resolve(row);
        const name = hero?.name || row.heroUsed || 'Qahramon noma’lum';
        return `<li>${evidence.portrait(hero || { name }, esc)}<span><strong>${esc(player.name)}</strong><small>${esc(name)} · ${esc(match.date || 'Sana noma’lum')}</small></span>
          <b class="award-${kind.toLowerCase()}">${kind}</b><button type="button" class="evidence-link" data-achievement-match="${esc(match.id)}">Matchni ochish</button></li>`;
      }).join('')}</ul>` : '<p>Bu tanlovda yutuq qayd etilmagan.</p>';
      more.hidden = filtered.length <= visible;
    };
    picker.addEventListener('change', () => { visible = 6; draw(); });
    more.addEventListener('click', () => {
      const firstNew = visible;
      visible += 6; draw();
      list.querySelectorAll('[data-achievement-match]')[firstNew]?.focus();
    });
    list.addEventListener('click', event => {
      const button = event.target.closest('[data-achievement-match]');
      if (button) this.matchManager.renderMatchDetailModal(button.dataset.achievementMatch, players);
    });
    draw();
  },

  bindPlayerProfileLinks(root = document) {
    root.querySelectorAll('[data-player-id]').forEach(button => {
      if (button.dataset.profileBound === 'true') return;
      button.dataset.profileBound = 'true';
      button.addEventListener('click', () => this.showPlayerProfile(button.dataset.playerId));
    });
  }
};

// =====================================================================
//  TOAST NOTIFICATIONS
// =====================================================================
window.showToast = function(message, type = 'info', durationMs = 3000) {
  const container = document.getElementById('toastContainer') || document.body;
  const toast = document.createElement('div');
  const safeType = ['success', 'error', 'warning', 'info'].includes(type) ? type : 'info';
  toast.className = `toast toast-${safeType}`;
  const iconName = safeType === 'success' ? 'fa-circle-check' : safeType === 'error' ? 'fa-circle-xmark' : safeType === 'warning' ? 'fa-triangle-exclamation' : 'fa-circle-info';
  const icon = document.createElement('i');
  icon.className = `fa-solid ${iconName}`;
  icon.setAttribute('aria-hidden', 'true');
  const text = document.createElement('span');
  text.textContent = String(message ?? '');
  toast.append(icon, text);
  container.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateX(100%)';
    setTimeout(() => toast.remove(), 300);
  }, Math.max(3000, Number(durationMs) || 3000));
};
