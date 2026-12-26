import { RACERS, getRacerBySpecId, getRacerConfig } from '../config/racers';
import { TRACKS, getTrackConfig } from '../config/tracks';
import type { GameMode, RacerId, RacerSnapshot, TrackConfig, TrackId } from '../config/types';
import { buildTrackSpline } from '../utils/trackSpline';

export interface HudCallbacks {
  onStartRace: () => void;
  onOpenGarage: () => void;
  onOpenTracks: () => void;
  onBackTitle: () => void;
  onSelectRacer: (id: RacerId) => void;
  onSelectTrack: (id: TrackId) => void;
  onPauseToggle: () => void;
  onMuteToggle: () => void;
  onRestart: () => void;
  onTouchChange: (patch: Partial<{ left: boolean; right: boolean; brake: boolean; drift: boolean; ability: boolean; active: boolean }>) => void;
}

interface MinimapBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  scale: number;
  ox: number;
  oz: number;
}

function formatTime(sec: number): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${rem.toFixed(2).padStart(5, '0')}`;
}

function buildTrackSvgPath(track: TrackConfig, w: number, h: number, pad: number): { d: string; bounds: MinimapBounds } {
  const spline = buildTrackSpline(track, 120);
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const sp of spline.samples) {
    minX = Math.min(minX, sp.pos.x);
    maxX = Math.max(maxX, sp.pos.x);
    minZ = Math.min(minZ, sp.pos.z);
    maxZ = Math.max(maxZ, sp.pos.z);
  }
  const spanX = Math.max(1, maxX - minX);
  const spanZ = Math.max(1, maxZ - minZ);
  const scale = Math.min((w - pad * 2) / spanX, (h - pad * 2) / spanZ);
  const ox = (w - spanX * scale) * 0.5;
  const oz = (h - spanZ * scale) * 0.5;

  const toPt = (x: number, z: number): [number, number] => [
    ox + (x - minX) * scale,
    h - (oz + (z - minZ) * scale),
  ];

  const d =
    spline.samples
      .map((sp, i) => {
        const [px, pz] = toPt(sp.pos.x, sp.pos.z);
        return `${i === 0 ? 'M' : 'L'}${px.toFixed(1)},${pz.toFixed(1)}`;
      })
      .join(' ') + ' Z';

  return { d, bounds: { minX, maxX, minZ, maxZ, scale, ox, oz } };
}

export class Hud {
  private readonly root: HTMLElement;
  private readonly cb: HudCallbacks;

  private readonly titleEl: HTMLElement;
  private readonly garageEl: HTMLElement;
  private readonly tracksEl: HTMLElement;
  private readonly hudEl: HTMLElement;
  private readonly pauseEl: HTMLElement;
  private readonly resultsEl: HTMLElement;

  private titleRacerEl!: HTMLElement;
  private titleTrackEl!: HTMLElement;
  private garageInfoEl!: HTMLElement;
  private rosterStripEl!: HTMLElement;
  private trackGridEl!: HTMLElement;

  private posValEl!: HTMLElement;
  private lapValEl!: HTMLElement;
  private timerValEl!: HTMLElement;
  private muteBtnEl!: HTMLButtonElement;
  private minimapPathEl!: SVGPathElement;
  private minimapDots: SVGCircleElement[] = [];
  private minimapBounds: MinimapBounds | null = null;
  private abilityWrapEl!: HTMLElement;
  private abilityRingEl!: SVGCircleElement;
  private abilityPctEl!: HTMLElement;
  private abilityNameEl!: HTMLElement;
  private abilityStatusEl!: HTMLElement;
  private driftScoreEl!: HTMLElement;
  private speedValEl!: HTMLElement;
  private tachoArcEl!: SVGPathElement;
  private driftBars: HTMLElement[] = [];
  private centerBannerEl!: HTMLElement;
  private wrongWayEl!: HTMLElement;
  private resRankEl!: HTMLElement;
  private resTimeEl!: HTMLElement;
  private resBestEl!: HTMLElement;
  private resDriftEl!: HTMLElement;
  private resSubtitleEl!: HTMLElement;

  private bannerTimer = 0;

  constructor(root: HTMLElement, callbacks: HudCallbacks) {
    this.root = root;
    this.cb = callbacks;
    this.root.innerHTML = '';

    this.titleEl = this.buildTitleScreen();
    this.garageEl = this.buildGarageScreen();
    this.tracksEl = this.buildTracksScreen();
    this.hudEl = this.buildRaceHud();
    this.pauseEl = this.buildPauseModal();
    this.resultsEl = this.buildResultsModal();

    this.root.append(
      this.titleEl,
      this.garageEl,
      this.tracksEl,
      this.hudEl,
      this.pauseEl,
      this.resultsEl,
    );
  }

  private buildTitleScreen(): HTMLElement {
    const el = document.createElement('div');
    el.className = 'title-screen';
    el.innerHTML = `
      <div class="title-brand">
        <div class="title-eyebrow">GRAND PRIX DRIFT &amp; ABILITIES</div>
        <h1 class="title-logo">APEX<br/><span>SURGE</span></h1>
        <p class="title-sub">Carve banked hairpins, chain three-tier drift turbos, and unleash racer abilities powered by a Rust/WASM physics core.</p>
      </div>
      <div class="title-bottom">
        <div class="title-actions">
          <button class="btn-primary" data-action="race">RACE NOW</button>
          <button class="btn-secondary" data-action="garage">GARAGE</button>
          <button class="btn-secondary" data-action="tracks">CIRCUITS</button>
        </div>
        <div class="title-selection-pill">
          <div>RACER <strong id="title-racer">VORTEX GT</strong></div>
          <div>CIRCUIT <strong id="title-track">SOLARIS BAY</strong></div>
        </div>
      </div>
    `;
    this.titleRacerEl = el.querySelector('#title-racer')!;
    this.titleTrackEl = el.querySelector('#title-track')!;
    el.querySelector('[data-action="race"]')!.addEventListener('click', () => this.cb.onStartRace());
    el.querySelector('[data-action="garage"]')!.addEventListener('click', () => this.cb.onOpenGarage());
    el.querySelector('[data-action="tracks"]')!.addEventListener('click', () => this.cb.onOpenTracks());
    return el;
  }

  private buildGarageScreen(): HTMLElement {
    const el = document.createElement('div');
    el.className = 'garage-screen hidden';
    el.innerHTML = `
      <div class="panel-header">
        <h2 class="panel-title">GARAGE SHOWROOM</h2>
        <div class="title-actions">
          <button class="btn-secondary" data-action="back">BACK</button>
          <button class="btn-secondary" data-action="tracks">CIRCUITS</button>
          <button class="btn-primary" data-action="race">RACE</button>
        </div>
      </div>
      <div class="garage-body">
        <div class="garage-info" id="garage-info"></div>
        <div class="roster-strip" id="roster-strip"></div>
      </div>
    `;
    this.garageInfoEl = el.querySelector('#garage-info')!;
    this.rosterStripEl = el.querySelector('#roster-strip')!;
    el.querySelector('[data-action="back"]')!.addEventListener('click', () => this.cb.onBackTitle());
    el.querySelector('[data-action="tracks"]')!.addEventListener('click', () => this.cb.onOpenTracks());
    el.querySelector('[data-action="race"]')!.addEventListener('click', () => this.cb.onStartRace());
    return el;
  }

  private buildTracksScreen(): HTMLElement {
    const el = document.createElement('div');
    el.className = 'tracks-screen hidden';
    el.innerHTML = `
      <div class="panel-header">
        <h2 class="panel-title">SELECT CIRCUIT</h2>
        <div class="title-actions">
          <button class="btn-secondary" data-action="back">BACK</button>
          <button class="btn-secondary" data-action="garage">GARAGE</button>
          <button class="btn-primary" data-action="race">LAUNCH RACE</button>
        </div>
      </div>
      <div class="track-grid" id="track-grid"></div>
      <div style="text-align:center;font-size:12px;letter-spacing:0.12em;color:var(--ink-dim);text-transform:uppercase;">
        3 LAPS · BOOST PADS · ABILITY ENERGY ORBS · BANKED CORNERS
      </div>
    `;
    this.trackGridEl = el.querySelector('#track-grid')!;
    el.querySelector('[data-action="back"]')!.addEventListener('click', () => this.cb.onBackTitle());
    el.querySelector('[data-action="garage"]')!.addEventListener('click', () => this.cb.onOpenGarage());
    el.querySelector('[data-action="race"]')!.addEventListener('click', () => this.cb.onStartRace());
    return el;
  }

  private buildRaceHud(): HTMLElement {
    const el = document.createElement('div');
    el.className = 'hud hidden';
    el.innerHTML = `
      <div class="hud-top-left">
        <div class="pos-badge">
          <span class="pos-val" id="hud-pos">P4</span>
          <span class="pos-total">/ 4</span>
        </div>
        <div class="lap-cluster">
          <span class="lap-label">LAP</span>
          <span class="lap-val" id="hud-lap">1 / 3</span>
          <span class="race-timer" id="hud-timer">0:00.00</span>
        </div>
      </div>

      <div class="hud-top-right">
        <div class="hud-icon-row">
          <button class="icon-btn" id="hud-mute" title="Mute Audio (M)">SFX</button>
          <button class="icon-btn" id="hud-pause" title="Pause (P)">II</button>
        </div>
        <div class="minimap-wrap">
          <svg id="hud-minimap" viewBox="0 0 140 120" width="100%" height="100%">
            <path id="minimap-path" fill="none" stroke="rgba(255,255,255,0.28)" stroke-width="5" stroke-linejoin="round"/>
            <path id="minimap-line" fill="none" stroke="#00f0ff" stroke-width="1.5" stroke-linejoin="round"/>
            <circle class="mm-dot" r="4" fill="#ff7d57"/>
            <circle class="mm-dot" r="4" fill="#d966ff"/>
            <circle class="mm-dot" r="4" fill="#48ffcb"/>
            <circle class="mm-dot" r="5.5" fill="#ffffff" stroke="#00f0ff" stroke-width="2"/>
          </svg>
        </div>
      </div>

      <div class="wrong-way-banner hidden" id="hud-wrong-way">WRONG WAY</div>
      <div class="center-banner hidden" id="hud-banner"></div>

      <div class="hud-bottom-left">
        <div class="ability-ring-wrap" id="ability-wrap">
          <svg viewBox="0 0 80 80" width="100%" height="100%">
            <circle cx="40" cy="40" r="33" fill="rgba(8,13,24,0.72)" stroke="rgba(255,255,255,0.16)" stroke-width="6"/>
            <circle id="ability-ring" cx="40" cy="40" r="33" fill="none" stroke="#00f0ff" stroke-width="6"
              stroke-linecap="round" stroke-dasharray="207.3" stroke-dashoffset="207.3"
              transform="rotate(-90 40 40)"/>
          </svg>
          <div class="ability-ring-center">
            <span class="ability-key">E</span>
            <span class="ability-pct" id="ability-pct">0%</span>
          </div>
        </div>
        <div class="ability-meta">
          <span class="ability-name" id="ability-name">OVERDRIVE</span>
          <span class="ability-status" id="ability-status">CHARGING</span>
          <span class="drift-score-pill" id="drift-score">DRIFT 0</span>
        </div>
      </div>

      <div class="hud-bottom-right">
        <div class="drift-bars">
          <div class="drift-bar" data-tier="1"></div>
          <div class="drift-bar" data-tier="2"></div>
          <div class="drift-bar" data-tier="3"></div>
        </div>
        <div class="speed-cluster">
          <svg viewBox="0 0 160 96">
            <path d="M 16 86 A 64 64 0 0 1 144 86" fill="none" stroke="rgba(255,255,255,0.15)" stroke-width="9" stroke-linecap="round"/>
            <path id="tacho-arc" d="M 16 86 A 64 64 0 0 1 144 86" fill="none" stroke="#00f0ff" stroke-width="9" stroke-linecap="round"
              stroke-dasharray="201" stroke-dashoffset="201"/>
          </svg>
          <span class="speed-val" id="hud-speed">0</span>
          <span class="speed-unit">KM/H</span>
        </div>
      </div>

      <div class="hud-controls-hint">
        <span><span class="key-chip">WASD</span> / <span class="key-chip">ARROWS</span> DRIVE</span>
        <span><span class="key-chip">SPACE</span> DRIFT</span>
        <span><span class="key-chip">E</span> ABILITY</span>
        <span><span class="key-chip">R</span> RESTART</span>
      </div>

      <div class="touch-controls" id="touch-controls">
        <div class="touch-group">
          <button class="touch-btn" data-touch="left">◀</button>
          <button class="touch-btn" data-touch="right">▶</button>
        </div>
        <div class="touch-group">
          <button class="touch-btn" data-touch="brake">BRK</button>
          <button class="touch-btn drift" data-touch="drift">DRF</button>
          <button class="touch-btn ability" data-touch="ability">ABL</button>
        </div>
      </div>
    `;

    this.posValEl = el.querySelector('#hud-pos')!;
    this.lapValEl = el.querySelector('#hud-lap')!;
    this.timerValEl = el.querySelector('#hud-timer')!;
    this.muteBtnEl = el.querySelector('#hud-mute')!;
    this.minimapPathEl = el.querySelector('#minimap-path')!;
    this.minimapDots = Array.from(el.querySelectorAll('.mm-dot'));
    this.abilityWrapEl = el.querySelector('#ability-wrap')!;
    this.abilityRingEl = el.querySelector('#ability-ring')!;
    this.abilityPctEl = el.querySelector('#ability-pct')!;
    this.abilityNameEl = el.querySelector('#ability-name')!;
    this.abilityStatusEl = el.querySelector('#ability-status')!;
    this.driftScoreEl = el.querySelector('#drift-score')!;
    this.speedValEl = el.querySelector('#hud-speed')!;
    this.tachoArcEl = el.querySelector('#tacho-arc')!;
    this.driftBars = Array.from(el.querySelectorAll('.drift-bar'));
    this.centerBannerEl = el.querySelector('#hud-banner')!;
    this.wrongWayEl = el.querySelector('#hud-wrong-way')!;

    this.muteBtnEl.addEventListener('click', () => this.cb.onMuteToggle());
    el.querySelector('#hud-pause')!.addEventListener('click', () => this.cb.onPauseToggle());

    const bindTouch = (sel: string, key: 'left' | 'right' | 'brake' | 'drift' | 'ability') => {
      const btn = el.querySelector(sel);
      if (!btn) return;
      const set = (on: boolean) => {
        this.cb.onTouchChange({ [key]: on, active: true });
      };
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        set(true);
      });
      btn.addEventListener('pointerup', () => set(false));
      btn.addEventListener('pointercancel', () => set(false));
      btn.addEventListener('pointerleave', () => set(false));
    };
    bindTouch('[data-touch="left"]', 'left');
    bindTouch('[data-touch="right"]', 'right');
    bindTouch('[data-touch="brake"]', 'brake');
    bindTouch('[data-touch="drift"]', 'drift');
    bindTouch('[data-touch="ability"]', 'ability');

    return el;
  }

  private buildPauseModal(): HTMLElement {
    const el = document.createElement('div');
    el.className = 'modal-backdrop hidden';
    el.innerHTML = `
      <div class="modal-card">
        <h2 class="panel-title" style="margin-bottom:18px;">PAUSED</h2>
        <div class="modal-actions">
          <button class="btn-primary" data-action="resume">RESUME</button>
          <button class="btn-secondary" data-action="restart">RESTART</button>
          <button class="btn-secondary" data-action="garage">GARAGE</button>
          <button class="btn-secondary" data-action="tracks">CIRCUITS</button>
        </div>
      </div>
    `;
    el.querySelector('[data-action="resume"]')!.addEventListener('click', () => this.cb.onPauseToggle());
    el.querySelector('[data-action="restart"]')!.addEventListener('click', () => this.cb.onRestart());
    el.querySelector('[data-action="garage"]')!.addEventListener('click', () => this.cb.onOpenGarage());
    el.querySelector('[data-action="tracks"]')!.addEventListener('click', () => this.cb.onOpenTracks());
    return el;
  }

  private buildResultsModal(): HTMLElement {
    const el = document.createElement('div');
    el.className = 'modal-backdrop hidden';
    el.innerHTML = `
      <div class="modal-card">
        <div class="racer-archetype" id="res-sub">RACE COMPLETE</div>
        <div class="results-rank" id="res-rank">1ST</div>
        <div class="results-grid">
          <div class="results-cell"><span>TOTAL TIME</span><strong id="res-time">0:00.00</strong></div>
          <div class="results-cell"><span>BEST LAP</span><strong id="res-best">0:00.00</strong></div>
          <div class="results-cell"><span>DRIFT PTS</span><strong id="res-drift">0</strong></div>
        </div>
        <div class="modal-actions">
          <button class="btn-primary" data-action="restart">RACE AGAIN</button>
          <button class="btn-secondary" data-action="tracks">NEXT CIRCUIT</button>
          <button class="btn-secondary" data-action="garage">GARAGE</button>
        </div>
      </div>
    `;
    this.resRankEl = el.querySelector('#res-rank')!;
    this.resTimeEl = el.querySelector('#res-time')!;
    this.resBestEl = el.querySelector('#res-best')!;
    this.resDriftEl = el.querySelector('#res-drift')!;
    this.resSubtitleEl = el.querySelector('#res-sub')!;
    el.querySelector('[data-action="restart"]')!.addEventListener('click', () => this.cb.onRestart());
    el.querySelector('[data-action="tracks"]')!.addEventListener('click', () => this.cb.onOpenTracks());
    el.querySelector('[data-action="garage"]')!.addEventListener('click', () => this.cb.onOpenGarage());
    return el;
  }

  setMode(mode: GameMode): void {
    this.titleEl.classList.toggle('hidden', mode !== 'title');
    this.garageEl.classList.toggle('hidden', mode !== 'garage');
    this.tracksEl.classList.toggle('hidden', mode !== 'tracks');
    this.hudEl.classList.toggle('hidden', !(mode === 'countdown' || mode === 'racing' || mode === 'paused' || mode === 'finished'));
    this.pauseEl.classList.toggle('hidden', mode !== 'paused');
    this.resultsEl.classList.toggle('hidden', mode !== 'finished');
  }

  syncSelections(racerId: RacerId, trackId: TrackId): void {
    const racer = getRacerConfig(racerId);
    const track = getTrackConfig(trackId);
    this.root.style.setProperty('--accent', racer.accentColor);
    this.titleRacerEl.textContent = racer.name;
    this.titleTrackEl.textContent = track.name;
    this.abilityNameEl.textContent = racer.ability.name;
    this.abilityRingEl.setAttribute('stroke', racer.ability.color);

    // Update minimap track path.
    const built = buildTrackSvgPath(track, 140, 120, 14);
    this.minimapPathEl.setAttribute('d', built.d);
    const mmLine = this.hudEl.querySelector('#minimap-line');
    mmLine?.setAttribute('d', built.d);
    mmLine?.setAttribute('stroke', track.accentColor);
    this.minimapBounds = built.bounds;

    // Update garage details panel.
    const statRow = (label: string, val: number) => `
      <div class="stat-row">
        <span>${label}</span>
        <div class="stat-track"><div class="stat-fill" style="width:${val}%;background:${racer.accentColor}"></div></div>
        <strong style="text-align:right;font-family:var(--font-display)">${val}</strong>
      </div>`;
    this.garageInfoEl.style.borderLeftColor = racer.accentColor;
    this.garageInfoEl.innerHTML = `
      <div class="racer-archetype" style="color:${racer.accentColor}">${racer.archetype}</div>
      <h3 class="racer-name">${racer.name}</h3>
      ${statRow('SPEED', racer.stats.speed)}
      ${statRow('ACCEL', racer.stats.accel)}
      ${statRow('HANDLING', racer.stats.handling)}
      ${statRow('DRIFT', racer.stats.drift)}
      ${statRow('MASS', racer.stats.mass)}
      <div class="ability-card" style="border-color:${racer.ability.color}55">
        <div class="ability-card-head" style="color:${racer.ability.color}">
          <span>${racer.ability.name}</span>
          <span class="key-chip">E</span>
        </div>
        <p>${racer.ability.tagline}</p>
      </div>
    `;

    this.rosterStripEl.innerHTML = '';
    for (const r of RACERS) {
      const btn = document.createElement('button');
      btn.className = `roster-tab${r.id === racerId ? ' selected' : ''}`;
      btn.style.borderBottomColor = r.id === racerId ? r.accentColor : 'transparent';
      btn.textContent = r.name;
      btn.addEventListener('click', () => this.cb.onSelectRacer(r.id));
      this.rosterStripEl.appendChild(btn);
    }

    // Update track cards with SVG circuit silhouettes.
    this.trackGridEl.innerHTML = '';
    for (const t of TRACKS) {
      const card = document.createElement('button');
      card.className = `track-card${t.id === trackId ? ' selected' : ''}`;
      card.style.setProperty('--card-accent', t.accentColor);
      const svgData = buildTrackSvgPath(t, 260, 118, 16);
      const pips = [1, 2, 3].map((p) => `<span class="diff-pip${p <= t.difficulty ? ' on' : ''}"></span>`).join('');
      card.innerHTML = `
        <span class="track-region">${t.region}</span>
        <div class="track-name">${t.name}</div>
        <svg class="track-svg" viewBox="0 0 260 118">
          <path d="${svgData.d}" fill="none" stroke="rgba(255,255,255,0.14)" stroke-width="10" stroke-linejoin="round"/>
          <path d="${svgData.d}" fill="none" stroke="${t.accentColor}" stroke-width="3.2" stroke-linejoin="round"/>
        </svg>
        <p class="track-desc">${t.tagline}</p>
        <div class="track-meta">
          <span>${t.laps} LAPS</span>
          <div class="diff-pips" aria-label="Difficulty ${t.difficulty} of 3">${pips}</div>
        </div>
      `;
      card.addEventListener('click', () => this.cb.onSelectTrack(t.id));
      this.trackGridEl.appendChild(card);
    }
  }

  setMuted(muted: boolean): void {
    this.muteBtnEl.textContent = muted ? 'OFF' : 'SFX';
    this.muteBtnEl.style.opacity = muted ? '0.6' : '1';
  }

  showBanner(text: string, color = '#ffffff', duration = 1.25): void {
    this.centerBannerEl.textContent = text;
    this.centerBannerEl.style.color = color;
    this.centerBannerEl.classList.remove('hidden');
    this.bannerTimer = duration;
  }

  showResults(player: RacerSnapshot, trackName: string): void {
    const ordinals = ['1ST', '2ND', '3RD', '4TH'];
    this.resRankEl.textContent = ordinals[Math.max(0, Math.min(3, player.rank - 1))];
    this.resSubtitleEl.textContent = `${trackName} · ${player.rank === 1 ? 'VICTORY!' : 'FINISH'}`;
    this.resTimeEl.textContent = formatTime(player.finishTime);
    this.resBestEl.textContent = player.bestLapTime > 0 ? formatTime(player.bestLapTime) : '--:--';
    this.resDriftEl.textContent = `${Math.floor(player.driftScore)}`;
  }

  updateRace(dt: number, racers: readonly RacerSnapshot[], raceTime: number, totalLaps: number): void {
    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) {
        this.centerBannerEl.classList.add('hidden');
      }
    }

    const player = racers.find((r) => r.isPlayer);
    if (!player) return;

    this.posValEl.textContent = `P${player.rank}`;
    this.lapValEl.textContent = `${player.lap} / ${totalLaps}`;
    this.timerValEl.textContent = formatTime(raceTime);

    const kmh = Math.round(Math.abs(player.speed) * 3.8);
    this.speedValEl.textContent = String(kmh);
    const arcLen = 201;
    const speedRatio = Math.min(1, Math.abs(player.speed) / 56);
    this.tachoArcEl.setAttribute('stroke-dashoffset', (arcLen * (1 - speedRatio)).toFixed(1));
    this.tachoArcEl.setAttribute(
      'stroke',
      player.boostTimer > 0 || player.abilityActiveTimer > 0 ? '#ffae2b' : getRacerBySpecId(player.specId).accentColor,
    );

    // Drift tier bars.
    this.driftBars.forEach((bar, idx) => {
      bar.className = 'drift-bar';
      if (player.driftTier >= idx + 1) {
        bar.classList.add(`t${idx + 1}`);
      }
    });

    // Ability ring gauge.
    const circ = 207.3;
    const pct = Math.round(player.abilityCharge * 100);
    this.abilityRingEl.setAttribute('stroke-dashoffset', (circ * (1 - player.abilityCharge)).toFixed(1));
    this.abilityPctEl.textContent = player.abilityActiveTimer > 0 ? 'ON' : `${pct}%`;
    const isReady = player.abilityCharge >= 1.0 && player.abilityActiveTimer <= 0;
    this.abilityWrapEl.classList.toggle('ready', isReady);
    this.abilityStatusEl.textContent =
      player.abilityActiveTimer > 0 ? 'ACTIVE' : isReady ? 'READY — PRESS E' : 'CHARGING';
    this.driftScoreEl.textContent = `DRIFT ${Math.floor(player.driftScore)}`;

    this.wrongWayEl.classList.toggle('hidden', !player.wrongWay);

    // Minimap dots.
    if (this.minimapBounds) {
      const b = this.minimapBounds;
      const toPt = (x: number, z: number): [number, number] => [
        b.ox + (x - b.minX) * b.scale,
        120 - (b.oz + (z - b.minZ) * b.scale),
      ];
      let rivalIdx = 0;
      for (const r of racers) {
        const [px, pz] = toPt(r.x, r.z);
        const dot = r.isPlayer ? this.minimapDots[3] : this.minimapDots[rivalIdx++];
        if (dot) {
          dot.setAttribute('cx', px.toFixed(1));
          dot.setAttribute('cy', pz.toFixed(1));
        }
      }
    }
  }
}
