import { AudioFrameData, AudioSourceMode } from '../types/visualizer';
import { AudioAnalyzer } from './AudioAnalyzer';
import { FestivalSynth } from './FestivalSynth';
import { MidiPlayer } from './MidiPlayer';

const STREAMING_SITE_HOSTS = [
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'spotify.com',
  'open.spotify.com',
  'soundcloud.com',
  'www.soundcloud.com',
];

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private analyser: AnalyserNode | null = null;

  private analyzer = new AudioAnalyzer();
  private synth: FestivalSynth | null = null;
  private midiPlayer: MidiPlayer | null = null;

  private audioEl: HTMLAudioElement | null = null;
  private mediaSource: MediaElementAudioSourceNode | null = null;
  private objectUrl: string | null = null;
  private trackName = 'AETHERIA // LIVE SET';

  private micStream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;

  private tabStream: MediaStream | null = null;
  private tabSource: MediaStreamAudioSourceNode | null = null;

  private mode: AudioSourceMode = 'synth';
  private playing = false;
  private volume = 0.8;
  private onStateChange: (() => void) | null = null;
  private onMidiStatus: ((msg: string) => void) | null = null;

  public setOnStateChange(cb: () => void): void {
    this.onStateChange = cb;
  }

  public setOnMidiStatus(cb: (msg: string) => void): void {
    this.onMidiStatus = cb;
  }

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -10;
      this.compressor.knee.value = 12;
      this.compressor.ratio.value = 4;
      this.compressor.attack.value = 0.004;
      this.compressor.release.value = 0.16;

      this.analyser = this.ctx.createAnalyser();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.volume;

      // Decouple analyser from speaker output so TAB / MIC capture never echoes
      this.compressor.connect(this.analyser);
      this.compressor.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this.analyzer.attachAnalyser(this.analyser, this.ctx.sampleRate);
      this.synth = new FestivalSynth(this.ctx, this.compressor);
      this.midiPlayer = new MidiPlayer(
        this.ctx,
        this.compressor,
        (msg) => this.onMidiStatus?.(msg),
        () => {
          if (this.mode === 'midi' && this.midiPlayer) {
            this.playing = this.midiPlayer.isPlaying();
          }
          this.onStateChange?.();
        }
      );
    }
    return this.ctx;
  }

  private ensureAudioElement(ctx: AudioContext): HTMLAudioElement {
    if (!this.audioEl) {
      this.audioEl = new Audio();
      this.audioEl.crossOrigin = 'anonymous';
      this.audioEl.loop = false;
      this.audioEl.addEventListener('ended', () => {
        if (this.mode === 'file' || this.mode === 'url') {
          this.playing = false;
          this.onStateChange?.();
        }
      });
      this.mediaSource = ctx.createMediaElementSource(this.audioEl);
      if (this.compressor) {
        this.mediaSource.connect(this.compressor);
      }
    }
    return this.audioEl;
  }

  public async startSynth(): Promise<void> {
    const ctx = this.ensureContext();
    await ctx.resume();

    this.stopFilePlayback();
    this.midiPlayer?.pause();
    this.stopMic();
    this.stopTabAudio();

    this.mode = 'synth';
    this.trackName = 'AETHERIA // LIVE SET';
    this.synth?.start(false);
    this.playing = true;
  }

  public async loadFile(file: File): Promise<void> {
    const ctx = this.ensureContext();
    await ctx.resume();

    this.synth?.pause();
    this.midiPlayer?.pause();
    this.stopMic();
    this.stopTabAudio();

    const audioEl = this.ensureAudioElement(ctx);
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
    }
    this.objectUrl = URL.createObjectURL(file);
    audioEl.src = this.objectUrl;
    audioEl.currentTime = 0;

    this.mode = 'file';
    this.trackName = file.name.replace(/\.[^/.]+$/, '');
    await audioEl.play();
    this.playing = true;
  }

  public async loadUrl(rawUrl: string): Promise<void> {
    const trimmed = rawUrl.trim();
    if (!trimmed) {
      throw new Error('Please paste a direct audio URL.');
    }

    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new Error('Invalid URL format. Include https://...');
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Only http:// or https:// audio links are supported.');
    }

    const host = parsed.hostname.toLowerCase();
    if (STREAMING_SITE_HOSTS.some((blocked) => host === blocked || host.endsWith(`.${blocked}`))) {
      throw new Error(
        'YouTube/Spotify web links block direct audio access — open it in another tab and click TAB AUDIO!'
      );
    }

    const ctx = this.ensureContext();
    await ctx.resume();

    this.synth?.pause();
    this.midiPlayer?.pause();
    this.stopMic();
    this.stopTabAudio();

    const audioEl = this.ensureAudioElement(ctx);
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }

    audioEl.src = trimmed;
    audioEl.currentTime = 0;

    const lastSegment = decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() || '');
    const cleanName = lastSegment.replace(/\.[^/.]+$/, '').replace(/[-_]+/g, ' ').trim();

    this.mode = 'url';
    this.trackName = cleanName || parsed.hostname;
    try {
      await audioEl.play();
      this.playing = true;
    } catch {
      this.playing = false;
      throw new Error(
        'Could not stream this URL (CORS blocked or unsupported audio format). Try TAB AUDIO instead.'
      );
    }
  }

  public async loadMidiFile(file: File): Promise<void> {
    const ctx = this.ensureContext();
    await ctx.resume();

    this.synth?.pause();
    this.stopFilePlayback();
    this.stopMic();
    this.stopTabAudio();

    this.mode = 'midi';
    await this.midiPlayer!.loadMidiFile(file);
    this.trackName = this.midiPlayer!.getTrackName();
    this.playing = this.midiPlayer!.isPlaying();
  }

  public async loadMidiUrl(rawUrl: string): Promise<void> {
    const ctx = this.ensureContext();
    await ctx.resume();

    this.synth?.pause();
    this.stopFilePlayback();
    this.stopMic();
    this.stopTabAudio();

    this.mode = 'midi';
    await this.midiPlayer!.loadMidiUrl(rawUrl);
    this.trackName = this.midiPlayer!.getTrackName();
    this.playing = this.midiPlayer!.isPlaying();
  }

  public async loadSoundFontFile(file: File): Promise<void> {
    const ctx = this.ensureContext();
    await ctx.resume();
    await this.midiPlayer!.loadSoundFontFile(file);
  }

  public stopMidi(): void {
    if (this.mode === 'midi') {
      this.midiPlayer?.stop();
      this.playing = false;
    }
  }

  public async restartMidi(): Promise<void> {
    if (this.mode === 'midi' && this.midiPlayer) {
      await this.midiPlayer.restart();
      this.playing = this.midiPlayer.isPlaying();
    }
  }

  public isMidiLoaded(): boolean {
    return this.midiPlayer?.isLoaded() ?? false;
  }

  public getMidiStatus(): string {
    return this.midiPlayer?.getStatus() ?? 'Ready. Upload MIDI or paste a URL.';
  }

  public async startTabAudio(): Promise<void> {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      throw new Error('Tab Audio capture is not supported in this browser.');
    }

    const ctx = this.ensureContext();
    await ctx.resume();

    this.synth?.pause();
    this.midiPlayer?.pause();
    this.stopFilePlayback();
    this.stopMic();
    this.stopTabAudio();

    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      } as MediaTrackConstraints,
    });

    const audioTracks = stream.getAudioTracks();
    if (audioTracks.length === 0) {
      for (const track of stream.getTracks()) {
        track.stop();
      }
      throw new Error('No tab audio shared — pick a browser tab and enable "Also share tab audio".');
    }

    this.tabStream = stream;
    audioTracks[0].addEventListener('ended', () => {
      if (this.tabStream === stream) {
        this.stopTabAudio();
        this.playing = false;
        this.onStateChange?.();
      }
    });

    this.tabSource = ctx.createMediaStreamSource(stream);
    if (this.analyser) {
      this.tabSource.connect(this.analyser);
    }

    this.mode = 'tab';
    this.trackName = audioTracks[0].label || 'TAB AUDIO (YOUTUBE / SPOTIFY)';
    this.playing = true;
  }

  public async startMic(): Promise<void> {
    const ctx = this.ensureContext();
    await ctx.resume();

    this.synth?.pause();
    this.midiPlayer?.pause();
    this.stopFilePlayback();
    this.stopTabAudio();
    this.stopMic();

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    this.micStream = stream;
    this.micSource = ctx.createMediaStreamSource(stream);
    if (this.analyser) {
      this.micSource.connect(this.analyser);
    }

    this.mode = 'mic';
    this.trackName = 'LIVE MICROPHONE INPUT';
    this.playing = true;
  }

  public async togglePlayPause(): Promise<boolean> {
    if (this.mode === 'midi' && this.midiPlayer) {
      this.playing = await this.midiPlayer.togglePlayPause();
      return this.playing;
    }

    if (this.mode === 'mic') {
      if (this.playing) {
        this.stopMic();
        this.playing = false;
      } else {
        await this.startMic();
      }
      return this.playing;
    }

    if (this.mode === 'tab') {
      if (this.playing) {
        this.stopTabAudio();
        this.playing = false;
      } else {
        await this.startTabAudio();
      }
      return this.playing;
    }

    if ((this.mode === 'file' || this.mode === 'url') && this.audioEl) {
      const ctx = this.ensureContext();
      await ctx.resume();
      if (this.playing) {
        this.audioEl.pause();
        this.playing = false;
      } else {
        await this.audioEl.play();
        this.playing = true;
      }
      return this.playing;
    }

    // Synth mode
    if (this.playing) {
      this.synth?.pause();
      this.playing = false;
    } else {
      await this.startSynth();
    }
    return this.playing;
  }

  public setVolume(value: number): void {
    this.volume = Math.max(0, Math.min(1, value));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
    }
  }

  public getVolume(): number {
    return this.volume;
  }

  public seek(ratio: number): void {
    if (this.mode === 'midi' && this.midiPlayer) {
      void this.midiPlayer.seek(ratio);
      return;
    }
    if (
      (this.mode === 'file' || this.mode === 'url') &&
      this.audioEl &&
      Number.isFinite(this.audioEl.duration) &&
      this.audioEl.duration > 0
    ) {
      const clamped = Math.max(0, Math.min(1, ratio));
      this.audioEl.currentTime = clamped * this.audioEl.duration;
    }
  }

  public getProgress(): { current: number; duration: number; ratio: number } {
    if (this.mode === 'midi' && this.midiPlayer) {
      return this.midiPlayer.getProgress();
    }
    if ((this.mode === 'file' || this.mode === 'url') && this.audioEl) {
      const dur = Number.isFinite(this.audioEl.duration) ? this.audioEl.duration : 0;
      const cur = this.audioEl.currentTime || 0;
      return {
        current: cur,
        duration: dur,
        ratio: dur > 0 ? cur / dur : 0,
      };
    }
    if (this.mode === 'synth' && this.synth) {
      return {
        current: 0,
        duration: 0,
        ratio: this.synth.getCycleProgress(),
      };
    }
    return { current: 0, duration: 0, ratio: 0 };
  }

  public getMode(): AudioSourceMode {
    return this.mode;
  }

  public getTrackName(): string {
    return this.trackName;
  }

  public isPlaying(): boolean {
    if (this.mode === 'midi' && this.midiPlayer) {
      return this.midiPlayer.isPlaying();
    }
    return this.playing;
  }

  public update(dt: number): AudioFrameData {
    if (this.mode === 'midi' && this.midiPlayer) {
      const midiActive = this.midiPlayer.isPlaying();
      if (midiActive !== this.playing) {
        this.playing = midiActive;
        this.onStateChange?.();
      }
    }

    const explicitSection =
      this.mode === 'synth' && this.playing ? this.synth?.getCurrentSection() : undefined;
    const explicitBpm =
      this.mode === 'synth' && this.playing ? this.synth?.getBpm() : undefined;
    return this.analyzer.update(dt, this.playing, explicitSection, explicitBpm);
  }

  private stopFilePlayback(): void {
    if (this.audioEl) {
      this.audioEl.pause();
    }
  }

  private stopMic(): void {
    if (this.micSource) {
      try {
        this.micSource.disconnect();
      } catch {
        // Ignore already disconnected nodes
      }
      this.micSource = null;
    }
    if (this.micStream) {
      for (const track of this.micStream.getTracks()) {
        track.stop();
      }
      this.micStream = null;
    }
  }

  private stopTabAudio(): void {
    if (this.tabSource) {
      try {
        this.tabSource.disconnect();
      } catch {
        // Ignore already disconnected nodes
      }
      this.tabSource = null;
    }
    if (this.tabStream) {
      for (const track of this.tabStream.getTracks()) {
        track.stop();
      }
      this.tabStream = null;
    }
  }

  public dispose(): void {
    this.synth?.stop();
    this.midiPlayer?.dispose();
    this.stopFilePlayback();
    this.stopMic();
    this.stopTabAudio();
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
