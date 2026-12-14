import { MusicSection } from '../types/visualizer';

const BPM = 126;
const SIXTEENTH_DURATION = 60 / BPM / 4; // ~0.119s
const LOOKAHEAD_SECONDS = 0.14;
const SCHEDULER_INTERVAL_MS = 25;

// Progression in F# minor: F#m -> Dmaj7 -> A -> E
const CHORD_ROOTS = [46.25, 36.71, 55.0, 41.2]; // F#1, D1, A1, E1
const CHORD_VOICINGS = [
  [185.0, 220.0, 277.18, 369.99], // F#m
  [146.83, 220.0, 277.18, 369.99], // Dmaj7
  [220.0, 277.18, 329.63, 440.0], // A
  [164.81, 207.65, 246.94, 329.63], // E
];
const ARP_PATTERNS = [
  [369.99, 440.0, 554.37, 739.99, 554.37, 440.0, 659.25, 554.37],
  [293.66, 440.0, 554.37, 739.99, 554.37, 440.0, 587.33, 440.0],
  [440.0, 554.37, 659.25, 880.0, 659.25, 554.37, 880.0, 659.25],
  [329.63, 415.3, 493.88, 659.25, 493.88, 415.3, 739.99, 659.25],
];

// 20-bar cycle: intro (4) -> buildup (4) -> drop (8) -> breakdown (4)
const TOTAL_BARS = 20;
const STEPS_PER_BAR = 16;
const TOTAL_STEPS = TOTAL_BARS * STEPS_PER_BAR;

export class FestivalSynth {
  private ctx: AudioContext;
  private destination: AudioNode;
  private synthBus: GainNode;
  private delayLeft: DelayNode;
  private delayRight: DelayNode;
  private noiseBuffer: AudioBuffer;

  private timerId: number | null = null;
  private nextStepTime = 0;
  private currentStep = 0;
  private running = false;

  constructor(ctx: AudioContext, destination: AudioNode) {
    this.ctx = ctx;
    this.destination = destination;

    this.synthBus = ctx.createGain();
    this.synthBus.gain.value = 0.85;
    this.synthBus.connect(this.destination);

    // Stereo ping-pong delay for leads & arps
    this.delayLeft = ctx.createDelay(1.0);
    this.delayRight = ctx.createDelay(1.0);
    this.delayLeft.delayTime.value = SIXTEENTH_DURATION * 3;
    this.delayRight.delayTime.value = SIXTEENTH_DURATION * 4;

    const fbLeft = ctx.createGain();
    const fbRight = ctx.createGain();
    fbLeft.gain.value = 0.34;
    fbRight.gain.value = 0.34;

    const delayFilter = ctx.createBiquadFilter();
    delayFilter.type = 'lowpass';
    delayFilter.frequency.value = 3400;

    const merger = ctx.createChannelMerger(2);
    this.delayLeft.connect(fbLeft);
    fbLeft.connect(this.delayRight);
    this.delayRight.connect(fbRight);
    fbRight.connect(delayFilter);
    delayFilter.connect(this.delayLeft);

    const delayWet = ctx.createGain();
    delayWet.gain.value = 0.28;
    this.delayLeft.connect(merger, 0, 0);
    this.delayRight.connect(merger, 0, 1);
    merger.connect(delayWet);
    delayWet.connect(this.synthBus);

    // Pre-generate 1.5s white noise buffer for hats, snares, and risers
    const bufferSize = Math.floor(ctx.sampleRate * 1.5);
    this.noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }
  }

  public start(resetToIntro = false): void {
    if (resetToIntro) {
      this.currentStep = 0;
    }
    if (this.running) return;
    this.running = true;
    this.nextStepTime = this.ctx.currentTime + 0.05;
    this.timerId = window.setInterval(() => this.scheduler(), SCHEDULER_INTERVAL_MS);
  }

  public pause(): void {
    this.running = false;
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  public stop(): void {
    this.pause();
    this.currentStep = 0;
  }

  public getBpm(): number {
    return BPM;
  }

  public getCurrentSection(): MusicSection {
    if (!this.running) return 'standby';
    return this.getSectionForStep(this.currentStep);
  }

  public getCycleProgress(): number {
    return (this.currentStep % TOTAL_STEPS) / TOTAL_STEPS;
  }

  private getSectionForStep(step: number): MusicSection {
    const bar = Math.floor((step % TOTAL_STEPS) / STEPS_PER_BAR);
    if (bar < 4) return 'intro';
    if (bar < 8) return 'buildup';
    if (bar < 16) return 'drop';
    return 'breakdown';
  }

  private scheduler(): void {
    if (!this.running) return;
    while (this.nextStepTime < this.ctx.currentTime + LOOKAHEAD_SECONDS) {
      this.scheduleStep(this.currentStep, this.nextStepTime);
      this.nextStepTime += SIXTEENTH_DURATION;
      this.currentStep = (this.currentStep + 1) % TOTAL_STEPS;
    }
  }

  private scheduleStep(step: number, time: number): void {
    const bar = Math.floor(step / STEPS_PER_BAR);
    const stepInBar = step % STEPS_PER_BAR;
    const section = this.getSectionForStep(step);
    const chordIdx = bar % CHORD_ROOTS.length;
    const rootFreq = CHORD_ROOTS[chordIdx];
    const chord = CHORD_VOICINGS[chordIdx];
    const arp = ARP_PATTERNS[chordIdx];

    // 1. Pads at start of each bar
    if (stepInBar === 0) {
      const padCutoff =
        section === 'intro'
          ? 750 + bar * 180
          : section === 'buildup'
            ? 1400 + (bar - 4) * 550
            : section === 'drop'
              ? 3800
              : 1700;
      const padGain = section === 'drop' ? 0.11 : 0.16;
      this.triggerPad(chord, time, SIXTEENTH_DURATION * 16, padCutoff, padGain);
    }

    // 2. Kick drum
    if (section === 'drop') {
      if (stepInBar % 4 === 0) {
        this.triggerKick(time, 1.0);
      }
    } else if (section === 'intro' && bar >= 2 && stepInBar % 4 === 0) {
      this.triggerKick(time, 0.55);
    } else if (section === 'buildup') {
      const buildBar = bar - 4;
      if (buildBar < 2 && stepInBar % 4 === 0) {
        this.triggerKick(time, 0.72);
      } else if (buildBar === 2 && stepInBar % 2 === 0) {
        this.triggerKick(time, 0.68);
      } else if (buildBar === 3) {
        this.triggerKick(time, 0.45 + (stepInBar / 16) * 0.45);
      }
    }

    // 3. Rolling bassline
    if (section === 'drop') {
      // Sidechain-pumped rolling 16ths (skip beat 0 for clean kick punch)
      if (stepInBar % 4 !== 0) {
        const octaveBoost = stepInBar % 4 === 2 ? 2 : 1;
        this.triggerBass(rootFreq * octaveBoost, time, SIXTEENTH_DURATION * 0.88, 0.34, 1500);
      } else {
        this.triggerBass(rootFreq, time + 0.03, SIXTEENTH_DURATION * 0.65, 0.18, 800);
      }
    } else if (section === 'intro' && stepInBar % 4 === 2) {
      this.triggerBass(rootFreq, time, SIXTEENTH_DURATION * 1.6, 0.2, 500);
    } else if (section === 'breakdown' && stepInBar % 8 === 0) {
      this.triggerBass(rootFreq, time, SIXTEENTH_DURATION * 5.0, 0.22, 420);
    }

    // 4. Supersaw stabs in drop
    if (section === 'drop' && (stepInBar === 0 || stepInBar === 3 || stepInBar === 6 || stepInBar === 10 || stepInBar === 12)) {
      this.triggerSupersawStab(chord, time, SIXTEENTH_DURATION * 1.4, 0.16);
    }

    // 5. Crystalline arpeggio / lead
    if (section === 'intro' && stepInBar % 2 === 0) {
      const note = arp[(stepInBar / 2) % arp.length];
      this.triggerPluck(note, time, SIXTEENTH_DURATION * 1.8, 0.1, 2200);
    } else if (section === 'buildup') {
      const note = arp[stepInBar % arp.length] * (bar >= 6 ? 2 : 1);
      const buildProg = ((bar - 4) * 16 + stepInBar) / 64;
      this.triggerPluck(note, time, SIXTEENTH_DURATION * 1.1, 0.08 + buildProg * 0.1, 1800 + buildProg * 4200);
    } else if (section === 'drop') {
      if (stepInBar % 2 === 0 || stepInBar === 7 || stepInBar === 15) {
        const note = arp[stepInBar % arp.length] * (stepInBar % 8 === 6 ? 2 : 1);
        this.triggerPluck(note, time, SIXTEENTH_DURATION * 1.3, 0.15, 5800);
      }
    } else if (section === 'breakdown' && stepInBar % 2 === 0) {
      const note = arp[(stepInBar / 2) % arp.length];
      this.triggerPluck(note, time, SIXTEENTH_DURATION * 2.4, 0.12, 2600);
    }

    // 6. Hi-hats & Claps / Buildup Snare Roll
    if (section === 'drop') {
      if (stepInBar % 4 === 2) {
        this.triggerHiHat(time, 0.18, 0.11); // Crisp offbeat open hat
      } else if (stepInBar % 2 === 1) {
        this.triggerHiHat(time, 0.09, 0.045); // 16th tick
      }
      if (stepInBar === 4 || stepInBar === 12) {
        this.triggerSnare(time, 0.24);
      }
    } else if (section === 'buildup') {
      const buildBar = bar - 4;
      const buildProg = (buildBar * 16 + stepInBar) / 64;
      const shouldHit =
        buildBar === 0
          ? stepInBar % 4 === 0
          : buildBar === 1
            ? stepInBar % 2 === 0
            : true;
      if (shouldHit) {
        this.triggerSnare(time, 0.12 + buildProg * 0.22);
      }
      if (stepInBar === 0 && buildBar === 0) {
        this.triggerRiser(time, SIXTEENTH_DURATION * 63);
      }
    } else if (section === 'intro' && bar >= 1 && stepInBar % 4 === 2) {
      this.triggerHiHat(time, 0.06, 0.04);
    }
  }

  private triggerKick(time: number, level: number): void {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(155, time);
    osc.frequency.exponentialRampToValueAtTime(46, time + 0.07);
    osc.frequency.exponentialRampToValueAtTime(36, time + 0.34);

    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(0.95 * level, time + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.38);

    // Subtle click transient for punch
    const click = this.ctx.createOscillator();
    const clickGain = this.ctx.createGain();
    click.type = 'triangle';
    click.frequency.setValueAtTime(900, time);
    click.frequency.exponentialRampToValueAtTime(120, time + 0.025);
    clickGain.gain.setValueAtTime(0.32 * level, time);
    clickGain.gain.exponentialRampToValueAtTime(0.001, time + 0.028);

    osc.connect(gain);
    gain.connect(this.synthBus);
    click.connect(clickGain);
    clickGain.connect(this.synthBus);

    osc.start(time);
    osc.stop(time + 0.4);
    click.start(time);
    click.stop(time + 0.035);
  }

  private triggerBass(freq: number, time: number, dur: number, level: number, cutoff: number): void {
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc2.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, time);
    osc2.frequency.setValueAtTime(freq * 0.998, time);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 3.5;
    filter.frequency.setValueAtTime(cutoff * 1.4, time);
    filter.frequency.exponentialRampToValueAtTime(Math.max(120, cutoff * 0.35), time + dur);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(level, time + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gain);
    gain.connect(this.synthBus);

    osc1.start(time);
    osc2.start(time);
    osc1.stop(time + dur + 0.02);
    osc2.stop(time + dur + 0.02);
  }

  private triggerPad(freqs: number[], time: number, dur: number, cutoff: number, level: number): void {
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 1.4;
    filter.frequency.setValueAtTime(cutoff * 0.75, time);
    filter.frequency.linearRampToValueAtTime(cutoff * 1.15, time + dur);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(level, time + 0.22);
    gain.gain.setValueAtTime(level * 0.9, time + dur - 0.18);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur + 0.08);

    filter.connect(gain);
    gain.connect(this.synthBus);

    for (const f of freqs) {
      const oscA = this.ctx.createOscillator();
      const oscB = this.ctx.createOscillator();
      oscA.type = 'sawtooth';
      oscB.type = 'sawtooth';
      oscA.frequency.setValueAtTime(f, time);
      oscB.frequency.setValueAtTime(f * 1.006, time);
      oscA.detune.setValueAtTime(-7, time);
      oscB.detune.setValueAtTime(7, time);
      oscA.connect(filter);
      oscB.connect(filter);
      oscA.start(time);
      oscB.start(time);
      oscA.stop(time + dur + 0.1);
      oscB.stop(time + dur + 0.1);
    }
  }

  private triggerSupersawStab(freqs: number[], time: number, dur: number, level: number): void {
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 2.0;
    filter.frequency.setValueAtTime(5200, time);
    filter.frequency.exponentialRampToValueAtTime(900, time + dur);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(level, time + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

    filter.connect(gain);
    gain.connect(this.synthBus);
    gain.connect(this.delayLeft);

    for (const f of freqs) {
      const oscA = this.ctx.createOscillator();
      const oscB = this.ctx.createOscillator();
      oscA.type = 'sawtooth';
      oscB.type = 'sawtooth';
      oscA.frequency.setValueAtTime(f, time);
      oscB.frequency.setValueAtTime(f, time);
      oscA.detune.setValueAtTime(-14, time);
      oscB.detune.setValueAtTime(14, time);
      oscA.connect(filter);
      oscB.connect(filter);
      oscA.start(time);
      oscB.start(time);
      oscA.stop(time + dur + 0.02);
      oscB.stop(time + dur + 0.02);
    }
  }

  private triggerPluck(freq: number, time: number, dur: number, level: number, cutoff: number): void {
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, time);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 2.8;
    filter.frequency.setValueAtTime(cutoff, time);
    filter.frequency.exponentialRampToValueAtTime(380, time + dur);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(level, time + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.synthBus);
    gain.connect(this.delayLeft);

    osc.start(time);
    osc.stop(time + dur + 0.02);
  }

  private triggerHiHat(time: number, level: number, dur: number): void {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(7500, time);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(level, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.synthBus);

    src.start(time);
    src.stop(time + dur + 0.02);
  }

  private triggerSnare(time: number, level: number): void {
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const bandpass = this.ctx.createBiquadFilter();
    bandpass.type = 'bandpass';
    bandpass.frequency.setValueAtTime(1900, time);
    bandpass.Q.value = 0.85;

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(level, time);
    nGain.gain.exponentialRampToValueAtTime(0.001, time + 0.14);

    const body = this.ctx.createOscillator();
    body.type = 'triangle';
    body.frequency.setValueAtTime(210, time);
    body.frequency.exponentialRampToValueAtTime(115, time + 0.09);

    const bGain = this.ctx.createGain();
    bGain.gain.setValueAtTime(level * 0.7, time);
    bGain.gain.exponentialRampToValueAtTime(0.001, time + 0.1);

    noise.connect(bandpass);
    bandpass.connect(nGain);
    nGain.connect(this.synthBus);

    body.connect(bGain);
    bGain.connect(this.synthBus);

    noise.start(time);
    noise.stop(time + 0.16);
    body.start(time);
    body.stop(time + 0.11);
  }

  private triggerRiser(time: number, dur: number): void {
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    noise.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 3.2;
    filter.frequency.setValueAtTime(240, time);
    filter.frequency.exponentialRampToValueAtTime(7500, time + dur);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.002, time);
    gain.gain.exponentialRampToValueAtTime(0.22, time + dur * 0.92);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.synthBus);

    noise.start(time);
    noise.stop(time + dur + 0.02);
  }
}
