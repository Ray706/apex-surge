import { createSeededRandom } from '../utils/random';

/**
 * Hybrid Audio Engine combining CC0 Kenney `.ogg` loops/samples with
 * Web Audio synthesis for RPM harmonics, ability signatures, countdown tones,
 * drift-tier chimes, lap fanfare, and hitstop audio ducking.
 */
export class AudioSystem {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private readonly buffers = new Map<string, AudioBuffer>();
  private engineSrc: AudioBufferSourceNode | null = null;
  private engineGain: GainNode | null = null;
  private skidSrc: AudioBufferSourceNode | null = null;
  private skidGain: GainNode | null = null;
  private ambienceSrc: AudioBufferSourceNode | null = null;
  private ambienceGain: GainNode | null = null;
  private muted = false;
  private duck = 1.0;
  private loading = false;
  private loaded = false;
  private readonly rng = createSeededRandom(5512);

  unlock(): void {
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.72;
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    if (!this.loaded && !this.loading) {
      void this.preloadAssets();
    }
  }

  private async preloadAssets(): Promise<void> {
    if (!this.ctx) return;
    this.loading = true;
    const files: Array<[string, string]> = [
      ['engine', '/assets/audio/engine.ogg'],
      ['skid', '/assets/audio/skid.ogg'],
      ['impact', '/assets/audio/impact.ogg'],
      ['coin', '/assets/audio/coin.ogg'],
      ['boost', '/assets/audio/boost-pop.ogg'],
      ['break', '/assets/audio/break.ogg'],
      ['ambience', '/assets/audio/ambience.ogg'],
    ];
    await Promise.all(
      files.map(async ([key, url]) => {
        try {
          const res = await fetch(url);
          if (!res.ok) return;
          const arr = await res.arrayBuffer();
          const buf = await this.ctx!.decodeAudioData(arr);
          this.buffers.set(key, buf);
        } catch {
          // Graceful fallback to synth-only if decode fails.
        }
      }),
    );
    this.loaded = true;
    this.loading = false;
    this.startLoops();
  }

  private startLoops(): void {
    if (!this.ctx || !this.masterGain) return;
    const engBuf = this.buffers.get('engine');
    if (engBuf && !this.engineSrc) {
      const src = this.ctx.createBufferSource();
      const g = this.ctx.createGain();
      src.buffer = engBuf;
      src.loop = true;
      g.gain.value = 0;
      src.connect(g).connect(this.masterGain);
      src.start();
      this.engineSrc = src;
      this.engineGain = g;
    }
    const skidBuf = this.buffers.get('skid');
    if (skidBuf && !this.skidSrc) {
      const src = this.ctx.createBufferSource();
      const g = this.ctx.createGain();
      src.buffer = skidBuf;
      src.loop = true;
      g.gain.value = 0;
      src.connect(g).connect(this.masterGain);
      src.start();
      this.skidSrc = src;
      this.skidGain = g;
    }
    const ambBuf = this.buffers.get('ambience');
    if (ambBuf && !this.ambienceSrc) {
      const src = this.ctx.createBufferSource();
      const g = this.ctx.createGain();
      src.buffer = ambBuf;
      src.loop = true;
      g.gain.value = 0.08;
      src.connect(g).connect(this.masterGain);
      src.start();
      this.ambienceSrc = src;
      this.ambienceGain = g;
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.72 * this.duck, this.ctx.currentTime, 0.04);
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  setDuck(value: number): void {
    this.duck = value;
    if (this.masterGain && this.ctx && !this.muted) {
      this.masterGain.gain.setTargetAtTime(0.72 * this.duck, this.ctx.currentTime, 0.03);
    }
  }

  updateContinuous(speed: number, drifting: boolean, boosting: boolean, activeRace: boolean): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const ratio = Math.min(1.4, Math.abs(speed) / 44);
    if (this.engineSrc && this.engineGain) {
      const targetGain = activeRace ? 0.14 + ratio * 0.16 + (boosting ? 0.06 : 0) : 0.0;
      const targetRate = 0.68 + ratio * 0.92 + (boosting ? 0.22 : 0);
      this.engineGain.gain.setTargetAtTime(targetGain, now, 0.06);
      this.engineSrc.playbackRate.setTargetAtTime(targetRate, now, 0.06);
    }
    if (this.skidGain && this.skidSrc) {
      const targetSkid = activeRace && drifting && Math.abs(speed) > 12 ? 0.22 : 0.0;
      this.skidGain.gain.setTargetAtTime(targetSkid, now, 0.05);
      this.skidSrc.playbackRate.setTargetAtTime(0.88 + ratio * 0.28, now, 0.06);
    }
    if (this.ambienceGain) {
      this.ambienceGain.gain.setTargetAtTime(activeRace ? 0.06 : 0.1, now, 0.25);
    }
  }

  private playBuffer(key: string, gainVal = 0.5, pitchJitter = 0.08): void {
    if (!this.ctx || !this.masterGain || this.muted || this.ctx.state !== 'running') return;
    const buf = this.buffers.get(key);
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    const g = this.ctx.createGain();
    src.buffer = buf;
    src.playbackRate.value = 1 + (this.rng() - 0.5) * 2 * pitchJitter;
    g.gain.value = gainVal * this.duck;
    src.connect(g).connect(this.masterGain);
    src.start();
  }

  private playTone(
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorType = 'triangle',
    gainVal = 0.18,
    delay = 0,
  ): void {
    if (!this.ctx || !this.masterGain || this.muted || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(30, freqEnd), now + duration);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(gainVal * this.duck, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  playUiClick(): void {
    this.playTone(620, 880, 0.07, 'triangle', 0.12);
  }

  playImpact(intensity = 0.6): void {
    this.playBuffer('impact', 0.28 + intensity * 0.42, 0.12);
    this.playTone(130, 48, 0.14, 'sawtooth', 0.12 * intensity);
  }

  playPickup(): void {
    this.playBuffer('coin', 0.45, 0.06);
    this.playTone(660, 1320, 0.16, 'sine', 0.12, 0.02);
  }

  playBoost(tier = 2): void {
    this.playBuffer('boost', 0.34, 0.08);
    const base = tier === 3 ? 340 : tier === 2 ? 260 : 210;
    this.playTone(base, base * 2.4, 0.28, 'sawtooth', 0.14);
  }

  playDriftTierUp(tier: number): void {
    const f = tier === 3 ? 980 : tier === 2 ? 740 : 520;
    this.playTone(f, f * 1.25, 0.12, 'triangle', 0.14);
  }

  playAbility(specId: number): void {
    if (specId === 0) {
      // Overdrive: rising turbine jetstream.
      this.playTone(180, 920, 0.48, 'sawtooth', 0.2);
      this.playTone(360, 1280, 0.36, 'triangle', 0.15, 0.05);
    } else if (specId === 1) {
      // Phase Blink: sci-fi warp sweep.
      this.playTone(1240, 180, 0.28, 'sine', 0.24);
      this.playTone(220, 1480, 0.22, 'triangle', 0.18, 0.06);
    } else if (specId === 2) {
      // Cryo Drift: crystalline frost chord.
      this.playTone(1046, 1568, 0.34, 'sine', 0.16);
      this.playTone(1318, 1975, 0.38, 'triangle', 0.14, 0.04);
    } else {
      // Shock Slam: heavy sub drop + crunch.
      this.playBuffer('break', 0.65, 0.06);
      this.playTone(160, 38, 0.42, 'sawtooth', 0.32);
    }
  }

  playCountdown(count: number): void {
    if (count > 0) {
      this.playTone(440, 440, 0.18, 'triangle', 0.22);
    } else {
      this.playTone(880, 1174, 0.38, 'triangle', 0.28);
    }
  }

  playLapComplete(isFinal: boolean): void {
    const notes = isFinal ? [523, 659, 784, 1046] : [523, 659, 784];
    notes.forEach((f, idx) => {
      this.playTone(f, f * 1.01, 0.18, 'triangle', 0.16, idx * 0.09);
    });
  }

  playFinish(rank: number): void {
    const chord = rank === 1 ? [523, 659, 784, 1046, 1318] : [440, 554, 659];
    chord.forEach((f, idx) => {
      this.playTone(f, f, 0.42, 'triangle', 0.16, idx * 0.08);
    });
  }

  dispose(): void {
    this.engineSrc?.stop();
    this.skidSrc?.stop();
    this.ambienceSrc?.stop();
    void this.ctx?.close();
    this.ctx = null;
  }
}
