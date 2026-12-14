import { AudioFrameData, MusicSection } from '../types/visualizer';

const BAR_COUNT = 128;
const WAVE_COUNT = 256;
const HISTORY_SIZE = 45;
const BEAT_COOLDOWN_MS = 220;

export class AudioAnalyzer {
  private analyser: AnalyserNode | null = null;
  private freqBytes: Uint8Array = new Uint8Array(1024);
  private timeFloat: Float32Array = new Float32Array(2048);

  private bins = new Float32Array(BAR_COUNT);
  private waveform = new Float32Array(WAVE_COUNT);

  private bassHistory = new Float32Array(HISTORY_SIZE);
  private historyIdx = 0;
  private historyFilled = false;
  private lastBeatMs = 0;
  private beatIntervals: number[] = [];

  private subBass = 0;
  private bass = 0;
  private lowMid = 0;
  private mid = 0;
  private highMid = 0;
  private treble = 0;
  private energy = 0;
  private rawBass = 0;

  private beatIntensity = 0;
  private beatCount = 0;
  private bpm = 126;
  private sectionEnergy = 0.25;
  private dropFactor = 0.2;
  private standbyClock = 0;

  private logBinStarts = new Int32Array(BAR_COUNT);
  private logBinEnds = new Int32Array(BAR_COUNT);

  constructor() {
    this.computeLogBinMapping(48000, 2048);
  }

  public attachAnalyser(analyser: AnalyserNode, sampleRate: number): void {
    this.analyser = analyser;
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.65;

    const binCount = analyser.frequencyBinCount;
    this.freqBytes = new Uint8Array(binCount);
    this.timeFloat = new Float32Array(analyser.fftSize);
    this.computeLogBinMapping(sampleRate, analyser.fftSize);
  }

  private computeLogBinMapping(sampleRate: number, fftSize: number): void {
    const nyquist = sampleRate * 0.5;
    const binCount = fftSize * 0.5;
    const minFreq = 32;
    const maxFreq = Math.min(15500, nyquist * 0.92);
    const ratio = maxFreq / minFreq;

    for (let i = 0; i < BAR_COUNT; i++) {
      const f0 = minFreq * Math.pow(ratio, i / BAR_COUNT);
      const f1 = minFreq * Math.pow(ratio, (i + 1) / BAR_COUNT);
      const b0 = Math.max(0, Math.min(binCount - 1, Math.floor((f0 / nyquist) * binCount)));
      const b1 = Math.max(b0 + 1, Math.min(binCount, Math.ceil((f1 / nyquist) * binCount)));
      this.logBinStarts[i] = b0;
      this.logBinEnds[i] = b1;
    }
  }

  public update(
    dt: number,
    isPlaying: boolean,
    explicitSection?: MusicSection,
    explicitBpm?: number
  ): AudioFrameData {
    const dtScale = Math.min(3, Math.max(0.25, dt * 60));

    if (!isPlaying || !this.analyser) {
      return this.updateStandby(dt, dtScale);
    }

    // Cast buffers to satisfy strict TypeScript ArrayBufferView typing across DOM lib versions
    this.analyser.getByteFrequencyData(this.freqBytes as Uint8Array<ArrayBuffer>);
    this.analyser.getFloatTimeDomainData(this.timeFloat as Float32Array<ArrayBuffer>);

    // 1. Log-mapped spectrum bins with asymmetric attack/release smoothing
    const attack = Math.min(1, 0.56 * dtScale);
    const release = Math.min(1, 0.14 * dtScale);

    for (let i = 0; i < BAR_COUNT; i++) {
      const start = this.logBinStarts[i];
      const end = this.logBinEnds[i];
      let sum = 0;
      let peak = 0;
      for (let b = start; b < end; b++) {
        const v = this.freqBytes[b] / 255;
        sum += v;
        if (v > peak) peak = v;
      }
      const avg = sum / Math.max(1, end - start);
      // Slight high-frequency perceptual lift so highs sparkle vibrantly
      const freqLift = 0.92 + (i / BAR_COUNT) * 0.36;
      const target = Math.min(1, (avg * 0.65 + peak * 0.35) * freqLift);
      const cur = this.bins[i];
      this.bins[i] = cur + (target - cur) * (target > cur ? attack : release);
    }

    // 2. Downsample waveform cleanly to 256 samples
    const step = this.timeFloat.length / WAVE_COUNT;
    for (let i = 0; i < WAVE_COUNT; i++) {
      const idx = Math.floor(i * step);
      const targetW = Math.max(-1, Math.min(1, this.timeFloat[idx] * 1.45));
      this.waveform[i] += (targetW - this.waveform[i]) * Math.min(1, 0.6 * dtScale);
    }

    // 3. Band aggregations across the 128 log bars
    const rawSub = this.bandAverage(0, 12);
    const rawBassVal = this.bandAverage(10, 28);
    const rawLowMid = this.bandAverage(28, 48);
    const rawMid = this.bandAverage(48, 76);
    const rawHighMid = this.bandAverage(76, 102);
    const rawTreble = this.bandAverage(102, 128);

    this.rawBass = Math.min(1, rawSub * 0.55 + rawBassVal * 0.55);

    this.subBass = this.smoothBand(this.subBass, rawSub, 0.65, 0.16, dtScale);
    this.bass = this.smoothBand(this.bass, rawBassVal, 0.62, 0.15, dtScale);
    this.lowMid = this.smoothBand(this.lowMid, rawLowMid, 0.52, 0.15, dtScale);
    this.mid = this.smoothBand(this.mid, rawMid, 0.52, 0.16, dtScale);
    this.highMid = this.smoothBand(this.highMid, rawHighMid, 0.55, 0.18, dtScale);
    this.treble = this.smoothBand(this.treble, rawTreble, 0.6, 0.2, dtScale);

    const instantEnergy =
      this.subBass * 0.26 +
      this.bass * 0.24 +
      this.mid * 0.24 +
      this.highMid * 0.14 +
      this.treble * 0.12;
    this.energy = this.smoothBand(this.energy, instantEnergy, 0.45, 0.12, dtScale);

    // 4. Adaptive beat detection
    const avgBass = this.pushBassHistory(this.rawBass);
    const nowMs = performance.now();
    let beatTriggered = false;

    if (
      this.historyFilled &&
      this.rawBass > avgBass * 1.26 &&
      this.rawBass > 0.24 &&
      nowMs - this.lastBeatMs > BEAT_COOLDOWN_MS
    ) {
      beatTriggered = true;
      this.beatCount++;
      this.beatIntensity = Math.min(1, 0.72 + this.rawBass * 0.4);

      const deltaMs = nowMs - this.lastBeatMs;
      if (this.lastBeatMs > 0 && deltaMs > 280 && deltaMs < 1100) {
        const instBpm = 60000 / deltaMs;
        const normalizedBpm = instBpm < 85 ? instBpm * 2 : instBpm > 170 ? instBpm * 0.5 : instBpm;
        this.beatIntervals.push(normalizedBpm);
        if (this.beatIntervals.length > 8) this.beatIntervals.shift();
        const meanBpm =
          this.beatIntervals.reduce((acc, v) => acc + v, 0) / this.beatIntervals.length;
        this.bpm = Math.round(this.bpm * 0.7 + meanBpm * 0.3);
      }
      this.lastBeatMs = nowMs;
    } else {
      this.beatIntensity *= Math.pow(0.86, dtScale);
      if (this.beatIntensity < 0.005) this.beatIntensity = 0;
    }

    if (explicitBpm) {
      this.bpm = explicitBpm;
    }

    // 5. Smooth section energy & drop factor
    const sectionRate = Math.min(1, dt * 0.65);
    this.sectionEnergy += (this.energy - this.sectionEnergy) * sectionRate;

    const section = explicitSection ?? this.inferSection(this.energy, this.sectionEnergy);
    const targetDrop =
      section === 'drop'
        ? 1.0
        : section === 'buildup'
          ? 0.55
          : section === 'breakdown'
            ? 0.25
            : 0.15;
    this.dropFactor += (targetDrop - this.dropFactor) * Math.min(1, dt * 1.2);

    return {
      bins: this.bins,
      waveform: this.waveform,
      subBass: this.subBass,
      bass: this.bass,
      lowMid: this.lowMid,
      mid: this.mid,
      highMid: this.highMid,
      treble: this.treble,
      energy: this.energy,
      rawBass: this.rawBass,
      beatTriggered,
      beatIntensity: this.beatIntensity,
      beatCount: this.beatCount,
      bpm: this.bpm,
      section,
      sectionEnergy: this.sectionEnergy,
      dropFactor: this.dropFactor,
      isPlaying: true,
      isStandby: false,
    };
  }

  private updateStandby(dt: number, dtScale: number): AudioFrameData {
    this.standbyClock += dt;
    const t = this.standbyClock;

    for (let i = 0; i < BAR_COUNT; i++) {
      const n = i / BAR_COUNT;
      const wave1 = Math.sin(n * Math.PI * 4 - t * 1.6) * 0.5 + 0.5;
      const wave2 = Math.cos(n * Math.PI * 7 + t * 1.1) * 0.5 + 0.5;
      const envelope = 0.14 + 0.18 * (1 - n * 0.45);
      const target = Math.min(0.45, (wave1 * 0.6 + wave2 * 0.4) * envelope);
      this.bins[i] += (target - this.bins[i]) * Math.min(1, 0.12 * dtScale);
    }

    for (let i = 0; i < WAVE_COUNT; i++) {
      const a = (i / WAVE_COUNT) * Math.PI * 2;
      const w =
        Math.sin(a * 3 + t * 1.8) * 0.18 +
        Math.cos(a * 5 - t * 2.4) * 0.09;
      this.waveform[i] += (w - this.waveform[i]) * Math.min(1, 0.15 * dtScale);
    }

    const pulse = (Math.sin(t * 1.8) * 0.5 + 0.5) * 0.22 + 0.08;
    this.subBass += (pulse - this.subBass) * 0.08;
    this.bass += (pulse * 0.9 - this.bass) * 0.08;
    this.lowMid += (0.16 - this.lowMid) * 0.08;
    this.mid += ((0.18 + Math.sin(t * 1.1) * 0.06) - this.mid) * 0.08;
    this.highMid += (0.14 - this.highMid) * 0.08;
    this.treble += ((0.14 + Math.cos(t * 2.3) * 0.06) - this.treble) * 0.08;
    this.energy += (0.18 - this.energy) * 0.06;
    this.rawBass = pulse;
    this.beatIntensity *= Math.pow(0.9, dtScale);
    this.sectionEnergy += (0.18 - this.sectionEnergy) * 0.04;
    this.dropFactor += (0.14 - this.dropFactor) * 0.04;

    return {
      bins: this.bins,
      waveform: this.waveform,
      subBass: this.subBass,
      bass: this.bass,
      lowMid: this.lowMid,
      mid: this.mid,
      highMid: this.highMid,
      treble: this.treble,
      energy: this.energy,
      rawBass: this.rawBass,
      beatTriggered: false,
      beatIntensity: this.beatIntensity,
      beatCount: this.beatCount,
      bpm: 126,
      section: 'standby',
      sectionEnergy: this.sectionEnergy,
      dropFactor: this.dropFactor,
      isPlaying: false,
      isStandby: true,
    };
  }

  private bandAverage(start: number, end: number): number {
    let sum = 0;
    for (let i = start; i < end; i++) {
      sum += this.bins[i];
    }
    return sum / Math.max(1, end - start);
  }

  private smoothBand(
    current: number,
    target: number,
    attack: number,
    release: number,
    dtScale: number
  ): number {
    const rate = Math.min(1, (target > current ? attack : release) * dtScale);
    return current + (target - current) * rate;
  }

  private pushBassHistory(val: number): number {
    this.bassHistory[this.historyIdx] = val;
    this.historyIdx = (this.historyIdx + 1) % HISTORY_SIZE;
    if (this.historyIdx === 0) this.historyFilled = true;

    const len = this.historyFilled ? HISTORY_SIZE : this.historyIdx;
    if (len === 0) return val;
    let sum = 0;
    for (let i = 0; i < len; i++) {
      sum += this.bassHistory[i];
    }
    return sum / len;
  }

  private inferSection(energy: number, avgEnergy: number): MusicSection {
    if (energy > 0.44 && this.bass > 0.42) return 'drop';
    if (energy > avgEnergy + 0.07 && this.treble > 0.28) return 'buildup';
    if (energy < 0.25) return 'breakdown';
    return 'intro';
  }
}
