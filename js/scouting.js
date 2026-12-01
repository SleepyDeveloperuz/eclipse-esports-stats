// Eclipse Esports Stats — Tactical Enemy Scouting & Counter Notes
(() => {
  'use strict';

  const STORAGE_KEY = 'eclipse:scouting_teams';

  class ScoutingManager {
    constructor(dataStore) {
      this.dataStore = dataStore;
      this.teams = this.loadTeams();
    }

    loadTeams() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.every(t => t && typeof t === 'object' && typeof t.id === 'string' && typeof t.name === 'string')) return parsed;
          throw new Error('Scouting yozuvlari formati noto‘g‘ri.');
        }
      } catch (_) { this.loadError = 'Scouting yozuvlarini o‘qib bo‘lmadi. Saqlangan nusxa o‘zgartirilmadi.'; }
      return [];
    }

    saveTeams(teams = this.teams) {
      if (this.loadError) throw new Error(this.loadError);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(teams));
      this.teams = teams;
    }

    isLegacySample(team) {
      return ['scout-falcon', 'scout-alpha'].includes(team.id) && team.provenance !== 'manual';
    }

    escape(str) {
      return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    addTeam(teamData) {
      const id = `scout-${Date.now()}`;
      const newTeam = {
        id,
        provenance: 'manual',
        name: teamData.name || 'Yangi Raqib',
        tag: teamData.tag || 'RIV',
        tier: teamData.tier || '',
        region: teamData.region || 'Uzbekistan',
        signaturePicks: teamData.signaturePicks || [],
        priorityBans: teamData.priorityBans || [],
        counterNotes: teamData.counterNotes || '',
        h2h: { wins: Number(teamData.wins) || 0, losses: Number(teamData.losses) || 0 },
        lastPlayed: teamData.lastPlayed || null
      };
      this.saveTeams([newTeam, ...this.teams]);
      return newTeam;
    }

    updateTeam(id, updateData, { confirmEvidence = false } = {}) {
      const idx = this.teams.findIndex(t => t.id === id);
      if (idx === -1) return null;
      const teams = [...this.teams];
      teams[idx] = { ...teams[idx], ...updateData, provenance: confirmEvidence ? 'manual' : teams[idx].provenance };
      this.saveTeams(teams);
      return this.teams[idx];
    }

    deleteTeam(id) {
      this.saveTeams(this.teams.filter(t => t.id !== id));
    }

    recordH2H(id, isWin) {
      const team = this.teams.find(t => t.id === id);
      if (!team || this.isLegacySample(team)) return;
      this.updateTeam(id, {
        h2h: { wins: (Number(team.h2h?.wins) || 0) + (isWin ? 1 : 0), losses: (Number(team.h2h?.losses) || 0) + (isWin ? 0 : 1) },
        lastPlayed: new Date().toISOString().slice(0, 10)
      });
    }

    render(containerId = 'scoutingContainer') {
      const container = document.getElementById(containerId);
      if (!container) return;

      const recordedTeams = this.teams.filter(t => !this.isLegacySample(t));
      const totalTeams = recordedTeams.length;
      let totalWins = 0;
      let totalLosses = 0;
      let totalSignatures = 0;

      recordedTeams.forEach(t => {
        totalWins += Number(t.h2h?.wins) || 0;
        totalLosses += Number(t.h2h?.losses) || 0;
        totalSignatures += (t.signaturePicks || []).length;
      });

      const totalMatches = totalWins + totalLosses;
      const totalWr = totalMatches ? `${Math.round((totalWins / totalMatches) * 100)}%` : '—';

      container.innerHTML = `
        <div class="scouting-shell">
          <!-- Top Hero Section -->
          <section class="scouting-hero">
            <div class="scouting-hero__signal" aria-hidden="true">
              <i class="fa-solid fa-crosshairs"></i>
            </div>
            <div class="scouting-hero__copy">
              <p class="section-eyebrow">ECLIPSE TACTICAL // ENEMY DOSSIER</p>
              <h2>Raqib Jamoalar Razvedkasi (Scouting)</h2>
              <p>
                Qo‘lda kiritilgan raqib kuzatuvlari va reja eslatmalari. Yozuvlar shu brauzerda saqlanadi; avtomatik tasdiqlangan tahlil emas.
              </p>
            </div>
            <div class="scouting-telemetry">
              <span><strong>${totalTeams}</strong><small>Raqib jamoa</small></span>
              <span><strong>${totalSignatures}</strong><small>O‘rganilgan herolar</small></span>
              <span><strong>${totalWins}W - ${totalLosses}L</strong><small>H2H Rekord (${totalWr})</small></span>
            </div>
          </section>

          ${this.loadError ? `<p role="alert">${this.escape(this.loadError)}</p>` : ''}
          <!-- Action bar -->
          <div class="scouting-actions-bar">
            <div class="scouting-search-wrap">
              <i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>
              <input type="search" id="scoutingSearchInput" class="form-input" placeholder="Raqib jamoa yoki qahramon bo‘yicha qidiring…">
            </div>
            <button type="button" class="btn btn-primary" id="openAddScoutModalBtn">
              <i class="fa-solid fa-plus"></i> Yangi raqib qo‘shish
            </button>
          </div>

          <!-- Dossier Cards Grid -->
          <div class="scouting-grid" id="scoutingCardsGrid">
            ${this.renderTeamCards(this.teams)}
          </div>
        </div>

        <!-- Add/Edit Team Modal -->
        <dialog class="scouting-dialog" id="scoutModal" aria-labelledby="scoutModalTitle">
          <div class="scouting-modal">
            <header class="scouting-modal__header">
              <div>
                <p class="scouting-modal__eyebrow">TACTICAL DATABASE // ENEMY PROFILE</p>
                <h3 id="scoutModalTitle"><i class="fa-solid fa-shield-halved" style="color:var(--primary);"></i> Raqib Jamoani Kiritish</h3>
              </div>
              <button type="button" class="scouting-modal__close" id="scoutModalCloseBtn" aria-label="Yopish"><kbd>Esc</kbd></button>
            </header>
            <form id="scoutForm" class="scouting-form">
              <input type="hidden" id="scoutEditId" value="">
              <div class="scouting-form-grid">
                <label>
                  <span>Jamoa nomi *</span>
                  <input type="text" class="form-input" id="scoutName" required placeholder="Masalan: Team Falcon">
                </label>
                <label>
                  <span>Tegi (Tag)</span>
                  <input type="text" class="form-input" id="scoutTag" placeholder="FLC" maxlength="8">
                </label>
                <label>
                  <span>Xavf Darajasi (Tier)</span>
                  <select class="form-select" id="scoutTier"><option value="" selected>Baholanmagan</option>
                    <option value="S">S-Tier (Top Raqib / Chempion)</option>
                    <option value="A">A-Tier (Kuchli Jamoa)</option>
                    <option value="B">B-Tier (O‘rtacha)</option>
                  </select>
                </label>
                <label>
                  <span>Hudud / Region</span>
                  <input type="text" class="form-input" id="scoutRegion" value="Uzbekistan" placeholder="Uzbekistan / Central Asia">
                </label>
              </div>

              <div class="scouting-form-row">
                <label>
                  <span>Sevimli qahramonlar (Signature Picks)</span>
                  <input type="text" class="form-input" id="scoutSignatures" placeholder="Fanny, Chou, Beatrix (vergul bilan ajrating)">
                  <small>Raqib o‘yinchilari eng ko‘p oladigan asosiy comfort qahramonlar</small>
                </label>
              </div>

              <div class="scouting-form-row">
                <label>
                  <span>Taklif qilingan banlar</span>
                  <input type="text" class="form-input" id="scoutBans" placeholder="Fanny, Mathilda (vergul bilan ajrating)">
                  <small>Kuzatuvga asoslangan takliflaringiz; avtomatik tavsiya emas</small>
                </label>
              </div>

              <div class="scouting-form-row">
                <label>
                  <span>Taktik Eslatmalar & Counter Strategiya (Counter Notes)</span>
                  <textarea class="form-input" id="scoutNotes" rows="4" placeholder="Kuzatilgan match sanasi, hero tanlovi va eslatma"></textarea>
                </label>
              </div>

              <div class="scouting-form-grid">
                <label>
                  <span>Bizning g‘alabalarimiz (Wins)</span>
                  <input type="number" class="form-input" id="scoutWins" value="0" min="0">
                </label>
                <label>
                  <span>Bizning mag‘lubiyatlarimiz (Losses)</span>
                  <input type="number" class="form-input" id="scoutLosses" value="0" min="0">
                </label>
              </div>

              <label id="scoutEvidenceReview" hidden>
                <input type="checkbox" id="scoutConfirmEvidence">
                Eski namunaning H2H sonlari va eslatmalarini haqiqiy kuzatuvlar bilan tekshirdim.
              </label>
              <p id="scoutFormError" role="alert"></p>
              <footer class="scouting-form-footer">
                <button type="button" class="btn btn-secondary" id="scoutModalCancelBtn">Bekor qilish</button>
                <button type="submit" class="btn btn-primary" id="scoutSaveBtn"><i class="fa-solid fa-floppy-disk"></i> Saqlash</button>
              </footer>
            </form>
          </div>
        </dialog>
      `;

      this.bindEvents(container);
    }

    renderTeamCards(teamList) {
      if (!teamList.length) {
        return `
          <div class="scouting-empty">
            <i class="fa-solid fa-binoculars"></i>
            <p>Hozircha raqib jamoalar kiritilmagan yoki qidiruv bo‘yicha topilmadi.</p>
          </div>
        `;
      }

      return teamList.map(team => {
        const sample = this.isLegacySample(team);
        const wins = Number(team.h2h?.wins) || 0;
        const losses = Number(team.h2h?.losses) || 0;
        const total = wins + losses;
        const wr = total ? `${Math.round((wins / total) * 100)}%` : '—';
        const tierClass = team.tier === 'S' ? 'tier-s' : team.tier === 'A' ? 'tier-a' : 'tier-b';

        const signatureChips = (team.signaturePicks || []).map(p => {
          const heroName = typeof p === 'string' ? p : p.heroName;
          const note = typeof p === 'object' && p.note ? p.note : '';
          const isDanger = typeof p === 'object' && p.danger === 'high';
          return `
            <div class="scout-hero-chip ${isDanger ? 'is-danger' : ''}" title="${this.escape(note)}">
              <span class="scout-hero-chip__icon"><i class="fa-solid fa-bolt"></i></span>
              <strong class="scout-hero-chip__name">${this.escape(heroName)}</strong>
              ${isDanger ? '<span class="scout-hero-chip__badge">Xavfli</span>' : ''}
            </div>
          `;
        }).join('');

        const banChips = (team.priorityBans || []).map(b => {
          const heroName = typeof b === 'string' ? b : b.heroName;
          return `<span class="scout-ban-badge"><i class="fa-solid fa-ban"></i> ${this.escape(heroName)}</span>`;
        }).join('');

        const notesFormatted = this.escape(team.counterNotes || 'Eslatmalar kiritilmagan.').replace(/\n/g, '<br>');

        return `
          <article class="scout-card" data-team-id="${this.escape(team.id)}">
            <header class="scout-card__head">
              <div class="scout-card__identity">
                <span class="scout-card__tier-badge ${tierClass}">${team.tier ? `${this.escape(team.tier)}-TIER` : 'Baholanmagan'}</span>
                <div>
                  <h3 class="scout-card__name">${this.escape(team.name)}</h3>
                  <small class="scout-card__region">${this.escape(team.region || 'Region')} · [${this.escape(team.tag || 'TAG')}]</small>
                </div>
              </div>
              <div class="scout-card__h2h">
                <span class="scout-card__score">${sample ? 'Tasdiqlanmagan' : `${wins}W – ${losses}L`}</span>
                <small>${sample ? 'Eski namuna' : `${wr} WR`}</small>
              </div>
            </header>

            ${sample ? '<p role="status">Eski namuna — H2H hisobiga kirmaydi. Tahrirlashda sonlar va eslatmalarni tekshiring.</p>' : '<p>Qo‘lda kiritilgan kuzatuv.</p>'}
            <div class="scout-card__section">
              <span class="scout-card__label"><i class="fa-solid fa-star" style="color:var(--primary);"></i> Comfort / Signature Picks:</span>
              <div class="scout-card__heroes">
                ${signatureChips || '<span class="text-muted">Kiritilmagan</span>'}
              </div>
            </div>

            <div class="scout-card__section">
              <span class="scout-card__label"><i class="fa-solid fa-ban" style="color:#ef4444;"></i> Taklif qilingan banlar:</span>
              <div class="scout-card__bans">
                ${banChips || '<span class="text-muted">Kiritilmagan</span>'}
              </div>
            </div>

            <div class="scout-card__section scout-card__notes-box">
              <span class="scout-card__label"><i class="fa-solid fa-chess" style="color:var(--primary);"></i> Counter Reja (Taktika):</span>
              <p class="scout-card__notes">${notesFormatted}</p>
            </div>

            <footer class="scout-card__footer">
              <div class="scout-card__h2h-buttons">
                <button type="button" class="btn btn-sm btn-secondary" data-h2h-win="${this.escape(team.id)}" ${sample ? 'disabled' : ''} title="G‘alaba qo‘shish">+ Win</button>
                <button type="button" class="btn btn-sm btn-secondary" data-h2h-loss="${this.escape(team.id)}" ${sample ? 'disabled' : ''} title="Mag‘lubiyat qo‘shish">+ Loss</button>
              </div>
              <div class="scout-card__manage-buttons">
                ${!sample && window.EclipseApp?.authManager?.isAdmin() ? `<button type="button" class="btn btn-sm btn-secondary" data-publish-scout="${this.escape(team.id)}">Briefingga chiqarish</button>` : ''}
                <button type="button" class="btn btn-sm btn-secondary" data-edit-team="${this.escape(team.id)}" title="Tahrirlash"><i class="fa-solid fa-pen-to-square"></i></button>
                <button type="button" class="btn btn-sm btn-secondary" data-delete-team="${this.escape(team.id)}" title="O‘chirish"><i class="fa-solid fa-trash-can"></i></button>
              </div>
            </footer>
          </article>
        `;
      }).join('\n');
    }

    publishPreview(team, trigger) {
      const app = window.EclipseApp;
      if (!app?.authManager?.isAdmin() || this.isLegacySample(team)) return;
      const dialog = document.createElement('dialog');
      dialog.className = 'roster-profile-dialog';
      dialog.setAttribute('aria-labelledby', 'scoutPublishTitle');
      const bans = (team.priorityBans || []).slice(0, 6).map(item => String(item.heroName || item).slice(0, 80));
      const matches = this.dataStore.getMatches().sort((a, b) => String(b.date).localeCompare(a.date));
      dialog.innerHTML = `<form>
        <h3 id="scoutPublishTitle">Briefingga chiqarish</h3>
        <p>Jamoadoshlar tanlangan matn, banlar va match havolasini ko‘radi.</p>
        <label>Sarlavha<input name="title" class="form-input" maxlength="140" required value="${this.escape(('Raqib rejasi · ' + team.name).slice(0, 140))}"></label>
        <label>Kuzatuv<textarea name="summary" class="form-input" maxlength="500" rows="4" required>${this.escape(String(team.counterNotes || '').slice(0, 500))}</textarea></label>
        ${bans.length ? `<fieldset><legend>Taklif qilingan banlar</legend>${bans.map((ban, index) => `<label><input type="checkbox" name="ban" value="${index}"> ${this.escape(ban)}</label>`).join('')}</fieldset>` : ''}
        <label>Manba match<select name="match" class="form-select"><option value="">Tanlanmagan</option>
          ${matches.map(match => `<option value="${this.escape(match.id)}">${this.escape(match.date)} · ${this.escape(match.sourceBattleId || match.id)}</option>`).join('')}
        </select></label>
        <p role="status"></p>
        <div class="settings-actions"><button type="button" class="btn btn-secondary" data-cancel>Bekor qilish</button><button type="submit" class="btn btn-primary">Nashr qilish</button></div>
      </form>`;
      document.body.append(dialog);
      dialog.addEventListener('close', () => { dialog.remove(); if (trigger.isConnected) trigger.focus(); });
      dialog.querySelector('[data-cancel]').onclick = () => dialog.close();
      dialog.querySelector('form').onsubmit = async event => {
        event.preventDefault();
        if (!app.authManager.isAdmin()) return;
        const form = event.currentTarget;
        const submit = form.querySelector('[type="submit"]');
        if (submit.disabled) return;
        submit.disabled = true;
        const fields = new FormData(form);
        try {
          await app.briefingManager.request('POST', { action: 'addInsight', insight: {
            title: fields.get('title'), summary: fields.get('summary'), matchId: fields.get('match'),
            reasons: fields.getAll('ban').map(index => 'Taklif qilingan ban · ' + bans[Number(index)]), status: 'approved'
          } }, true);
          dialog.close();
          app.navigate('briefing');
        } catch (error) {
          form.querySelector('[role="status"]').textContent = error.message;
          submit.disabled = false;
        }
      };
      dialog.showModal();
    }

    bindEvents(container) {
      const modal = container.querySelector('#scoutModal');
      const openBtn = container.querySelector('#openAddScoutModalBtn');
      const closeBtn = container.querySelector('#scoutModalCloseBtn');
      const cancelBtn = container.querySelector('#scoutModalCancelBtn');
      const form = container.querySelector('#scoutForm');
      const searchInput = container.querySelector('#scoutingSearchInput');
      const grid = container.querySelector('#scoutingCardsGrid');

      // Search filter
      if (searchInput) {
        searchInput.addEventListener('input', () => {
          const q = searchInput.value.toLowerCase().trim();
          if (!q) {
            grid.innerHTML = this.renderTeamCards(this.teams);
            return;
          }
          const filtered = this.teams.filter(t => {
            const matchName = t.name.toLowerCase().includes(q);
            const matchTag = (t.tag || '').toLowerCase().includes(q);
            const matchHeroes = (t.signaturePicks || []).some(p => (p.heroName || p).toLowerCase().includes(q));
            return matchName || matchTag || matchHeroes;
          });
          grid.innerHTML = this.renderTeamCards(filtered);
        });
      }

      // Open Add Modal
      if (openBtn && modal) {
        openBtn.addEventListener('click', () => {
          form.reset();
          container.querySelector('#scoutEvidenceReview').hidden = true;
          container.querySelector('#scoutFormError').textContent = '';
          container.querySelector('#scoutEditId').value = '';
          container.querySelector('#scoutModalTitle').innerHTML = '<i class="fa-solid fa-shield-halved" style="color:var(--primary);"></i> Raqib Jamoani Kiritish';
          if (typeof modal.showModal === 'function') modal.showModal();
          else modal.setAttribute('open', '');
        });
      }

      // Close modal
      const closeModal = () => {
        if (!modal) return;
        if (typeof modal.close === 'function') modal.close();
        else modal.removeAttribute('open');
      };
      if (closeBtn) closeBtn.addEventListener('click', closeModal);
      if (cancelBtn) cancelBtn.addEventListener('click', closeModal);
      if (modal) {
        modal.addEventListener('click', e => {
          if (e.target === modal) closeModal();
        });
      }

      // Handle card buttons (H2H, Edit, Delete)
      grid.addEventListener('click', e => {
        try {
          const publish = e.target.closest('[data-publish-scout]');
          if (publish) {
            const team = this.teams.find(row => row.id === publish.dataset.publishScout);
            if (team) this.publishPreview(team, publish);
            return;
          }
          const winBtn = e.target.closest('[data-h2h-win]');
          if (winBtn) {
            const id = winBtn.dataset.h2hWin;
            this.recordH2H(id, true);
            this.render();
            window.showToast?.('G‘alaba qayd etildi!', 'success');
            return;
          }

          const lossBtn = e.target.closest('[data-h2h-loss]');
          if (lossBtn) {
            const id = lossBtn.dataset.h2hLoss;
            this.recordH2H(id, false);
            this.render();
            window.showToast?.('Mag‘lubiyat qayd etildi.', 'info');
            return;
          }

          const deleteBtn = e.target.closest('[data-delete-team]');
          if (deleteBtn) {
            const id = deleteBtn.dataset.deleteTeam;
            if (confirm('Ushbu raqib ma’lumotlarini o‘chirishni tasdiqlaysizmi?')) {
              this.deleteTeam(id);
              this.render();
              window.showToast?.('Raqib jamoa o‘chirildi.', 'info');
            }
            return;
          }

          const editBtn = e.target.closest('[data-edit-team]');
          if (editBtn) {
            const id = editBtn.dataset.editTeam;
            const team = this.teams.find(t => t.id === id);
            if (!team || !modal) return;

            container.querySelector('#scoutEditId').value = team.id;
            container.querySelector('#scoutEvidenceReview').hidden = !this.isLegacySample(team);
            container.querySelector('#scoutConfirmEvidence').checked = false;
            container.querySelector('#scoutFormError').textContent = '';
            container.querySelector('#scoutName').value = team.name;
            container.querySelector('#scoutTag').value = team.tag || '';
            container.querySelector('#scoutTier').value = team.tier || '';
            container.querySelector('#scoutRegion').value = team.region || 'Uzbekistan';
            container.querySelector('#scoutSignatures').value = (team.signaturePicks || []).map(p => p.heroName || p).join(', ');
            container.querySelector('#scoutBans').value = (team.priorityBans || []).map(b => b.heroName || b).join(', ');
            container.querySelector('#scoutNotes').value = team.counterNotes || '';
            container.querySelector('#scoutWins').value = team.h2h?.wins || 0;
            container.querySelector('#scoutLosses').value = team.h2h?.losses || 0;

            container.querySelector('#scoutModalTitle').innerHTML = '<i class="fa-solid fa-pen-to-square" style="color:var(--primary);"></i> Raqib Ma’lumotlarini Tahrirlash';

            if (typeof modal.showModal === 'function') modal.showModal();
            else modal.setAttribute('open', '');
          }
        } catch (_) { window.showToast?.('Saqlash bajarilmadi. Oldingi yozuvlar saqlandi.', 'error'); }
      });

      // Submit Form
      if (form) {
        form.addEventListener('submit', e => {
          e.preventDefault();
          const editId = container.querySelector('#scoutEditId').value;
          const name = container.querySelector('#scoutName').value.trim();
          const tag = container.querySelector('#scoutTag').value.trim();
          const tier = container.querySelector('#scoutTier').value;
          const region = container.querySelector('#scoutRegion').value.trim();
          const signaturesRaw = container.querySelector('#scoutSignatures').value;
          const bansRaw = container.querySelector('#scoutBans').value;
          const counterNotes = container.querySelector('#scoutNotes').value.trim();
          const wins = Number(container.querySelector('#scoutWins').value) || 0;
          const losses = Number(container.querySelector('#scoutLosses').value) || 0;

          const signaturePicks = signaturesRaw
            .split(',')
            .map(s => s.trim())
            .filter(Boolean)
            .map(name => ({ heroName: name, role: 'Flex', note: 'Signature pick', danger: 'high' }));

          const priorityBans = bansRaw
            .split(',')
            .map(b => b.trim())
            .filter(Boolean)
            .map(name => ({ heroName: name, reason: 'Priority 1st ban' }));

          try {
            if (editId) {
              this.updateTeam(editId, {
                name,
                tag,
                tier,
                region,
                signaturePicks,
                priorityBans,
                counterNotes,
                h2h: { wins, losses }
              }, { confirmEvidence: container.querySelector('#scoutConfirmEvidence').checked });
              window.showToast?.('Raqib ma’lumotlari yangilandi!', 'success');
            } else {
              this.addTeam({
                name,
                tag,
                tier,
                region,
                signaturePicks,
                priorityBans,
                counterNotes,
                wins,
                losses
              });
              window.showToast?.('Yangi raqib jamoa qo‘shildi!', 'success');
            }

            closeModal();
            this.render();
          } catch (_) { container.querySelector('#scoutFormError').textContent = 'Saqlash bajarilmadi. Kiritilgan ma’lumotlar formda qoldi.'; }
        });
      }
    }
  }

  window.ScoutingManager = ScoutingManager;
})();
