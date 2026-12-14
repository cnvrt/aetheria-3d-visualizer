import { Sequencer, WorkletSynthesizer } from 'spessasynth_lib';

const DEFAULT_SOUNDFONT_URL =
  'https://raw.githubusercontent.com/wrightflyer/SF2_SoundFonts/master/GeneralUser%20GS%20v1.471.sf2';
const LOCAL_WORKLET_URL = '/spessasynth_processor.min.js';
const CDN_WORKLET_URL =
  'https://cdn.jsdelivr.net/npm/spessasynth_lib@4.4.10/dist/spessasynth_processor.min.js';

export class MidiPlayer {
  private ctx: AudioContext;
  private destination: AudioNode;
  private onStatus?: (msg: string) => void;
  private onStateChange?: () => void;

  private synth: WorkletSynthesizer | null = null;
  private seq: Sequencer | null = null;
  private workletLoaded = false;
  private soundFontReady = false;
  private initPromise: Promise<void> | null = null;

  private loaded = false;
  private busy = false;
  private totalDuration = 0;
  private trackName = 'No MIDI selected';
  private statusMessage = 'Ready. Upload MIDI or paste a URL.';

  constructor(
    ctx: AudioContext,
    destination: AudioNode,
    onStatus?: (msg: string) => void,
    onStateChange?: () => void
  ) {
    this.ctx = ctx;
    this.destination = destination;
    this.onStatus = onStatus;
    this.onStateChange = onStateChange;
  }

  private setStatus(msg: string): void {
    this.statusMessage = msg;
    this.onStatus?.(msg);
  }

  public getStatus(): string {
    return this.statusMessage;
  }

  public getTrackName(): string {
    return this.trackName;
  }

  public isLoaded(): boolean {
    return this.loaded;
  }

  public isBusy(): boolean {
    return this.busy;
  }

  public isPlaying(): boolean {
    return this.loaded && !!this.seq && !this.seq.paused && !this.seq.isFinished;
  }

  public getDuration(): number {
    const seqDur = Number(this.seq?.midiData?.duration);
    const dur = seqDur > 0 ? seqDur : this.totalDuration;
    return Number.isFinite(dur) && dur > 0 ? dur : 0;
  }

  public getCurrentTime(): number {
    if (!this.seq) return 0;
    const highRes = Number(this.seq.currentHighResolutionTime);
    const normal = Number(this.seq.currentTime);
    const current = Number.isFinite(highRes) ? highRes : normal;
    return Number.isFinite(current) && current > 0 ? current : 0;
  }

  public getProgress(): { current: number; duration: number; ratio: number } {
    const duration = this.getDuration();
    const current = Math.min(this.getCurrentTime(), duration || this.getCurrentTime());
    return {
      current,
      duration,
      ratio: duration > 0 ? Math.max(0, Math.min(1, current / duration)) : 0,
    };
  }

  private async ensureEngine(skipDefaultSoundFont = false): Promise<void> {
    if (this.initPromise) {
      await this.initPromise;
      if (this.soundFontReady || skipDefaultSoundFont) return;
    }

    const runInit = async () => {
      if (!this.workletLoaded) {
        this.setStatus('Starting SpessaSynth engine...');
        try {
          await this.ctx.audioWorklet.addModule(LOCAL_WORKLET_URL);
        } catch {
          await this.ctx.audioWorklet.addModule(CDN_WORKLET_URL);
        }
        this.workletLoaded = true;
      }

      if (!this.synth) {
        this.synth = new WorkletSynthesizer(this.ctx);
        await this.synth.isReady;
        this.synth.connect(this.destination);

        this.seq = new Sequencer(this.synth);
        this.seq.loopCount = 0;
        this.seq.eventHandler.addEvent('songChange', 'midi-player-duration', (event) => {
          const eventDur = Number(event?.midiData?.duration);
          const seqDur = Number(this.seq?.midiData?.duration);
          this.totalDuration = eventDur > 0 ? eventDur : seqDur > 0 ? seqDur : 0;
          this.onStateChange?.();
        });
      }

      if (!this.soundFontReady && !skipDefaultSoundFont) {
        this.setStatus('Downloading GeneralUser GS SoundFont...');
        const response = await fetch(DEFAULT_SOUNDFONT_URL);
        if (!response.ok) {
          throw new Error(
            `Default SoundFont download failed (${response.status}). Upload an SF2/SF3 SoundFont manually.`
          );
        }
        const soundBuffer = await response.arrayBuffer();
        if (soundBuffer.byteLength < 1_000_000) {
          throw new Error('Invalid SoundFont file.');
        }
        this.setStatus('Installing SoundFont...');
        await this.synth.soundBankManager.addSoundBank(soundBuffer, 'main');
        this.soundFontReady = true;
      }

      if (this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }

      if (this.soundFontReady) {
        this.setStatus('Audio engine ready!');
      }
    };

    this.initPromise = runInit();
    try {
      await this.initPromise;
    } finally {
      this.initPromise = null;
    }
  }

  private waitForSongChange(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.seq) {
        reject(new Error('MIDI sequencer not initialized.'));
        return;
      }
      const seq = this.seq;
      let completed = false;

      const cleanup = () => {
        seq.eventHandler.removeEvent('songChange', 'midi-load-waiter');
      };

      const timeout = window.setTimeout(() => {
        if (completed) return;
        completed = true;
        cleanup();
        reject(new Error('MIDI loading timed out.'));
      }, 45000);

      seq.eventHandler.addEvent('songChange', 'midi-load-waiter', (event) => {
        if (completed) return;
        const eventDur = Number(event?.midiData?.duration);
        const seqDur = Number(seq.midiData?.duration);
        this.totalDuration = eventDur > 0 ? eventDur : seqDur > 0 ? seqDur : 0;

        if (!event?.midiData && this.totalDuration <= 0) {
          return;
        }
        completed = true;
        window.clearTimeout(timeout);
        cleanup();
        resolve();
      });
    });
  }

  public async loadMidiBuffer(buffer: ArrayBuffer, name: string): Promise<void> {
    if (this.busy) {
      throw new Error('MIDI player is currently loading another file.');
    }
    if (!buffer.byteLength) {
      throw new Error('The selected MIDI file is empty.');
    }

    this.busy = true;
    this.loaded = false;
    this.totalDuration = 0;
    this.trackName = name.replace(/\.[^/.]+$/, '');

    try {
      this.setStatus('Preparing MIDI player...');
      await this.ensureEngine(false);
      await this.ctx.resume();

      if (this.seq && !this.seq.paused) {
        this.seq.pause();
      }

      const midiBuffer = buffer.slice(0);
      this.setStatus('Loading MIDI data...');
      const songReady = this.waitForSongChange();
      this.seq!.loadNewSongList([{ binary: midiBuffer, fileName: name }]);
      await songReady;

      const actualDur = Number(this.seq?.midiData?.duration);
      if (actualDur > 0 && Number.isFinite(actualDur)) {
        this.totalDuration = actualDur;
      }
      if (this.totalDuration <= 0) {
        throw new Error('MIDI loaded but its duration could not be read.');
      }

      this.loaded = true;
      this.seq!.currentTime = 0;
      await this.ctx.resume();
      this.seq!.play();

      this.setStatus(`Playing: ${name}`);
      this.onStateChange?.();
    } catch (err) {
      this.loaded = false;
      const msg = err instanceof Error ? err.message : String(err);
      this.setStatus(`Error: ${msg}`);
      this.onStateChange?.();
      throw err;
    } finally {
      this.busy = false;
    }
  }

  public async loadMidiFile(file: File): Promise<void> {
    const buffer = await file.arrayBuffer();
    await this.loadMidiBuffer(buffer, file.name);
  }

  public async loadMidiUrl(rawUrl: string): Promise<void> {
    const trimmed = rawUrl.trim();
    if (!trimmed) {
      throw new Error('Please paste a direct MIDI URL.');
    }

    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new Error('Invalid URL format. Include https://...');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Only http:// or https:// MIDI links are supported.');
    }

    if (this.busy) {
      throw new Error('MIDI player is currently busy.');
    }

    this.setStatus('Downloading MIDI file...');
    let response: Response;
    try {
      response = await fetch(trimmed);
    } catch {
      throw new Error('Could not download MIDI URL (check link & CORS permission).');
    }

    if (!response.ok) {
      throw new Error(`HTTP error ${response.status}`);
    }
    const buffer = await response.arrayBuffer();
    if (!buffer.byteLength) {
      throw new Error('Empty MIDI file.');
    }

    let name = 'Online MIDI.mid';
    try {
      const seg = decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() || '');
      if (seg) name = seg;
    } catch {
      // Keep fallback name
    }

    await this.loadMidiBuffer(buffer, name);
  }

  public async loadSoundFontFile(file: File): Promise<void> {
    const buffer = await file.arrayBuffer();
    if (!buffer.byteLength) {
      throw new Error('SoundFont file is empty.');
    }
    this.setStatus('Loading custom SoundFont...');
    await this.ensureEngine(true);
    await this.synth!.soundBankManager.addSoundBank(buffer, 'main');
    this.soundFontReady = true;
    this.setStatus(`Custom SoundFont loaded: ${file.name}`);
  }

  public async play(): Promise<void> {
    if (!this.loaded || !this.seq) return;
    await this.ctx.resume();
    if (this.seq.isFinished || this.getCurrentTime() >= this.getDuration()) {
      this.seq.currentTime = 0;
    }
    this.seq.play();
    this.setStatus(`Playing: ${this.trackName}`);
    this.onStateChange?.();
  }

  public pause(): void {
    if (!this.seq) return;
    if (!this.seq.paused) {
      this.seq.pause();
      if (this.loaded) {
        this.setStatus('Paused.');
      }
      this.onStateChange?.();
    }
  }

  public async togglePlayPause(): Promise<boolean> {
    if (!this.loaded || !this.seq) {
      throw new Error('Load a MIDI file or URL first.');
    }
    if (this.seq.paused || this.seq.isFinished) {
      await this.play();
    } else {
      this.pause();
    }
    return this.isPlaying();
  }

  public stop(): void {
    if (!this.loaded || !this.seq) return;
    this.seq.pause();
    this.seq.currentTime = 0;
    this.setStatus('Stopped.');
    this.onStateChange?.();
  }

  public async restart(): Promise<void> {
    if (!this.loaded || !this.seq) return;
    await this.ctx.resume();
    this.seq.pause();
    this.seq.currentTime = 0;
    this.seq.play();
    this.setStatus(`Playing: ${this.trackName}`);
    this.onStateChange?.();
  }

  public async seek(ratio: number): Promise<void> {
    if (!this.loaded || !this.seq) return;
    const duration = this.getDuration();
    if (duration <= 0) return;

    const wasPlaying = !this.seq.paused && !this.seq.isFinished;
    const target = Math.max(0, Math.min(duration, ratio * duration));
    this.seq.currentTime = target;

    if (wasPlaying && this.seq.paused) {
      await this.ctx.resume();
      this.seq.play();
    }
    this.onStateChange?.();
  }

  public dispose(): void {
    if (this.seq) {
      this.seq.pause();
      this.seq = null;
    }
    if (this.synth) {
      try {
        this.synth.disconnect(this.destination);
      } catch {
        // Ignore already disconnected nodes
      }
      this.synth = null;
    }
    this.loaded = false;
  }
}
