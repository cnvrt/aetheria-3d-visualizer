import { VisualizerApp } from '../scene/VisualizerApp';
import {
  AudioFrameData,
  EffectiveQuality,
  PaletteId,
  QualityPreset,
  VisualModeId,
} from '../types/visualizer';

const MIDI_EXTENSIONS = ['.mid', '.midi', '.rmi', '.xmf'];
const SOUNDFONT_EXTENSIONS = ['.sf2', '.sf3', '.sfogg', '.dls'];

const VISUAL_MODES: { id: VisualModeId; label: string }[] = [
  { id: 'crown', label: 'NEON CROWN' },
  { id: 'mesh-sphere', label: 'MESH SPHERE' },
  { id: 'tunnel', label: 'HYPER TUNNEL' },
  { id: 'cyberwave', label: 'CYBER WAVE' },
  { id: 'vishnu', label: 'COSMIC VISHNU' },
  { id: 'mecha', label: 'MECHA WARRIOR' },
  { id: 'dancer', label: 'DANCER GIRL' },
];

export class HudController {
  private app: VisualizerApp;

  private launchOverlay = document.getElementById('launch-overlay')!;
  private btnLaunchSynth = document.getElementById('btn-launch-synth')!;
  private btnLaunchTab = document.getElementById('btn-launch-tab')!;
  private btnLaunchUrl = document.getElementById('btn-launch-url')!;
  private btnLaunchMidi = document.getElementById('btn-launch-midi')!;
  private btnLaunchFile = document.getElementById('btn-launch-file')!;
  private btnLaunchMic = document.getElementById('btn-launch-mic')!;

  private btnPlayPause = document.getElementById('btn-play-pause')!;
  private playIcon = document.getElementById('play-icon')!;
  private tabSynth = document.getElementById('tab-synth')!;
  private tabTab = document.getElementById('tab-tab')!;
  private tabUrl = document.getElementById('tab-url')!;
  private tabMidi = document.getElementById('tab-midi')!;
  private tabMic = document.getElementById('tab-mic')!;
  private btnUploadTrigger = document.getElementById('btn-upload-trigger')!;
  private fileInput = document.getElementById('audio-file-input') as HTMLInputElement;
  private midiFileInput = document.getElementById('midi-file-input') as HTMLInputElement;
  private sfFileInput = document.getElementById('sf-file-input') as HTMLInputElement;

  private urlPopover = document.getElementById('url-popover')!;
  private urlForm = document.getElementById('url-form') as HTMLFormElement;
  private urlInput = document.getElementById('url-input') as HTMLInputElement;
  private btnPopoverTabAudio = document.getElementById('btn-popover-tab-audio')!;

  private midiPopover = document.getElementById('midi-popover')!;
  private btnMidiUpload = document.getElementById('btn-midi-upload')!;
  private btnSfUpload = document.getElementById('btn-sf-upload')!;
  private midiUrlForm = document.getElementById('midi-url-form') as HTMLFormElement;
  private midiUrlInput = document.getElementById('midi-url-input') as HTMLInputElement;
  private midiStatusEl = document.getElementById('midi-status')!;
  private btnMidiStop = document.getElementById('btn-midi-stop') as HTMLButtonElement;
  private btnMidiPlay = document.getElementById('btn-midi-play') as HTMLButtonElement;
  private btnMidiRestart = document.getElementById('btn-midi-restart') as HTMLButtonElement;

  private trackNameEl = document.getElementById('track-name')!;
  private trackTimeEl = document.getElementById('track-time')!;
  private seekBar = document.getElementById('seek-bar')!;
  private seekFill = document.getElementById('seek-fill') as HTMLElement;
  private volumeSlider = document.getElementById('volume-slider') as HTMLInputElement;

  private btnVisualMode = document.getElementById('btn-visual-mode')!;
  private btnCameraMode = document.getElementById('btn-camera-mode')!;
  private btnSettings = document.getElementById('btn-settings')!;
  private btnFullscreen = document.getElementById('btn-fullscreen')!;
  private btnHideHud = document.getElementById('btn-hide-hud')!;
  private hudRestorePill = document.getElementById('hud-restore-pill')!;

  private settingsPopover = document.getElementById('settings-popover')!;
  private mechaAnimGroup = document.getElementById('mecha-anim-group')!;
  private mechaAnimLabel = document.getElementById('mecha-anim-label')!;
  private mechaAnimTrigger = document.getElementById('mecha-anim-trigger')!;
  private mechaAnimMenu = document.getElementById('mecha-anim-menu')!;
  private mechaAnimCurrent = document.getElementById('mecha-anim-current')!;
  private mechaAnimBadge = document.getElementById('mecha-anim-badge')!;
  private qualityBadge = document.getElementById('quality-badge')!;
  private fxSlider = document.getElementById('fx-slider') as HTMLInputElement;
  private fxValue = document.getElementById('fx-value')!;
  private dropOverlay = document.getElementById('drop-overlay')!;
  private statusToast = document.getElementById('status-toast')!;

  private sectionBadge = document.getElementById('section-badge')!;
  private bpmReadout = document.getElementById('bpm-readout')!;
  private meterBass = document.getElementById('meter-bass') as HTMLElement;
  private meterMid = document.getElementById('meter-mid') as HTMLElement;
  private meterHigh = document.getElementById('meter-high') as HTMLElement;

  private hudHidden = false;
  private idleTimer: number | null = null;
  private toastTimer: number | null = null;
  private dragDepth = 0;
  private charAnimSelection: Record<
    'mecha' | 'dancer',
    { anim: string; cat: string; label: string; tag: string }
  > = {
    mecha: { anim: 'auto', cat: 'sync', label: 'AUTO MUSIC SYNC', tag: 'SYNC' },
    dancer: { anim: 'auto', cat: 'sync', label: 'AUTO MUSIC SYNC', tag: 'SYNC' },
  };

  constructor(app: VisualizerApp) {
    this.app = app;
    const audio = this.app.getAudioEngine();
    audio.setOnStateChange(() => this.syncTransportState());
    audio.setOnMidiStatus((msg) => {
      this.midiStatusEl.textContent = msg;
    });
    this.bindEvents();
    this.resetIdleTimer();
  }

  private bindEvents(): void {
    const audio = this.app.getAudioEngine();

    this.btnLaunchSynth.addEventListener('click', () => void this.activateSynth());
    this.btnLaunchTab.addEventListener('click', () => void this.activateTabAudio());
    this.btnLaunchUrl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.openUrlPopover();
    });
    this.btnLaunchMidi.addEventListener('click', (e) => {
      e.stopPropagation();
      this.openMidiPopover();
    });
    this.btnLaunchFile.addEventListener('click', () => this.fileInput.click());
    this.btnLaunchMic.addEventListener('click', () => void this.activateMic());

    this.btnPlayPause.addEventListener('click', async () => {
      try {
        await audio.togglePlayPause();
        this.dismissLaunchOverlay();
        this.syncTransportState();
      } catch (err) {
        this.showToast(this.formatError(err));
      }
    });

    this.tabSynth.addEventListener('click', () => void this.activateSynth());
    this.tabTab.addEventListener('click', () => void this.activateTabAudio());
    this.tabUrl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleUrlPopover();
    });
    this.tabMidi.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleMidiPopover();
    });
    this.tabMic.addEventListener('click', () => void this.activateMic());

    this.btnUploadTrigger.addEventListener('click', () => this.fileInput.click());

    // Direct Audio URL form
    this.urlForm.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.loadAudioUrl(this.urlInput.value);
    });
    this.btnPopoverTabAudio.addEventListener('click', () => {
      this.urlPopover.classList.add('hidden');
      void this.activateTabAudio();
    });

    // MIDI Popover controls
    this.btnMidiUpload.addEventListener('click', () => this.midiFileInput.click());
    this.btnSfUpload.addEventListener('click', () => this.sfFileInput.click());

    this.midiFileInput.addEventListener('change', async () => {
      const file = this.midiFileInput.files?.[0];
      if (!file) return;
      await this.loadMidiFile(file);
      this.midiFileInput.value = '';
    });

    this.sfFileInput.addEventListener('change', async () => {
      const file = this.sfFileInput.files?.[0];
      if (!file) return;
      await this.loadSoundFontFile(file);
      this.sfFileInput.value = '';
    });

    this.midiUrlForm.addEventListener('submit', (e) => {
      e.preventDefault();
      void this.loadMidiUrl(this.midiUrlInput.value);
    });

    this.btnMidiPlay.addEventListener('click', async () => {
      try {
        await audio.togglePlayPause();
        this.syncTransportState();
      } catch (err) {
        this.showToast(this.formatError(err));
      }
    });
    this.btnMidiStop.addEventListener('click', () => {
      audio.stopMidi();
      this.syncTransportState();
    });
    this.btnMidiRestart.addEventListener('click', async () => {
      try {
        await audio.restartMidi();
        this.syncTransportState();
      } catch (err) {
        this.showToast(this.formatError(err));
      }
    });

    this.fileInput.addEventListener('change', async () => {
      const file = this.fileInput.files?.[0];
      if (!file) return;
      await this.loadAudioFile(file);
      this.fileInput.value = '';
    });

    this.seekBar.addEventListener('click', (e) => {
      const mode = audio.getMode();
      if (mode !== 'file' && mode !== 'url' && mode !== 'midi') return;
      const rect = this.seekBar.getBoundingClientRect();
      const ratio = (e.clientX - rect.left) / Math.max(1, rect.width);
      audio.seek(ratio);
    });

    this.volumeSlider.addEventListener('input', () => {
      audio.setVolume(parseFloat(this.volumeSlider.value));
    });

    this.btnVisualMode.addEventListener('click', () => this.cycleVisualMode());
    this.btnCameraMode.addEventListener('click', () => this.toggleCameraMode());

    this.btnSettings.addEventListener('click', (e) => {
      e.stopPropagation();
      this.urlPopover.classList.add('hidden');
      this.midiPopover.classList.add('hidden');
      this.settingsPopover.classList.toggle('hidden');
      this.resetIdleTimer();
    });

    document.addEventListener('click', (e) => {
      const target = e.target as Node;
      if (
        !this.settingsPopover.classList.contains('hidden') &&
        !this.settingsPopover.contains(target) &&
        target !== this.btnSettings
      ) {
        this.settingsPopover.classList.add('hidden');
        this.closeMechaMenu();
      }
      if (
        !this.urlPopover.classList.contains('hidden') &&
        !this.urlPopover.contains(target) &&
        target !== this.tabUrl &&
        target !== this.btnLaunchUrl
      ) {
        this.urlPopover.classList.add('hidden');
      }
      if (
        !this.midiPopover.classList.contains('hidden') &&
        !this.midiPopover.contains(target) &&
        target !== this.tabMidi &&
        target !== this.btnLaunchMidi
      ) {
        this.midiPopover.classList.add('hidden');
      }
    });

    // Visual mode buttons
    document.querySelectorAll<HTMLButtonElement>('.visual-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.visual as VisualModeId;
        this.selectVisualMode(mode);
      });
    });

    this.mechaAnimTrigger.addEventListener('click', (e) => {
      e.stopPropagation();
      const opening = this.mechaAnimMenu.classList.toggle('hidden') === false;
      this.mechaAnimTrigger.setAttribute('aria-expanded', opening ? 'true' : 'false');
    });

    document.querySelectorAll<HTMLButtonElement>('.mecha-anim-option').forEach((opt) => {
      opt.addEventListener('click', () => {
        const anim = opt.dataset.anim || 'auto';
        const cat = opt.dataset.cat || 'sync';
        const label = opt.querySelector('.anim-opt-name')?.textContent || anim;
        const tag = opt.querySelector('.anim-tag')?.textContent || cat.toUpperCase();

        const visualMode = this.app.getSettings().visualMode;
        const charKey: 'mecha' | 'dancer' = visualMode === 'dancer' ? 'dancer' : 'mecha';
        this.charAnimSelection[charKey] = { anim, cat, label, tag };

        if (charKey === 'dancer') {
          this.app.setDancerAnimation(anim);
        } else {
          this.app.setMechaAnimation(anim);
        }

        this.syncCharAnimUi(charKey);
        this.closeMechaMenu();
        this.showToast(`${charKey === 'dancer' ? 'DANCER GIRL' : 'MECHA'} ANIMATION: ${label}`);
      });
    });

    // Palette buttons
    document.querySelectorAll<HTMLButtonElement>('.palette-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.palette as PaletteId;
        this.app.setPalette(id);
        document.querySelectorAll('.palette-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
      });
    });

    // Quality buttons
    document.querySelectorAll<HTMLButtonElement>('.quality-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const quality = btn.dataset.quality as QualityPreset;
        this.app.setQuality(quality);
        document.querySelectorAll('.quality-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        const effective = this.app.getEffectiveQuality();
        const label =
          quality === 'auto'
            ? `AUTO (${effective === 'perf' ? 'SMOOTH' : effective.toUpperCase()})`
            : quality === 'ultra'
              ? 'ULTRA 4K'
              : quality === 'perf'
                ? 'SMOOTH'
                : 'HIGH';
        this.showToast(`RENDER QUALITY: ${label}`);
      });
    });

    this.fxSlider.addEventListener('input', () => {
      const val = parseFloat(this.fxSlider.value);
      this.app.setFxIntensity(val);
      this.fxValue.textContent = `${Math.round(val * 100)}%`;
    });

    this.btnFullscreen.addEventListener('click', () => void this.toggleFullscreen());
    this.btnHideHud.addEventListener('click', () => this.setHudHidden(true));
    this.hudRestorePill.addEventListener('click', () => this.setHudHidden(false));

    // Keyboard shortcuts
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.urlPopover.classList.add('hidden');
        this.midiPopover.classList.add('hidden');
        this.settingsPopover.classList.add('hidden');
        this.closeMechaMenu();
        return;
      }
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.code === 'Space') {
        e.preventDefault();
        void this.btnPlayPause.click();
      } else if (e.key === 'f' || e.key === 'F') {
        void this.toggleFullscreen();
      } else if (e.key === 'h' || e.key === 'H') {
        this.setHudHidden(!this.hudHidden);
      } else if (e.key === 'c' || e.key === 'C') {
        this.toggleCameraMode();
      } else if (e.key === 'v' || e.key === 'V') {
        this.cycleVisualMode();
      }
      this.resetIdleTimer();
    });

    // Drag and Drop Audio / MIDI / SoundFont Upload
    window.addEventListener('dragenter', (e) => {
      e.preventDefault();
      this.dragDepth++;
      this.dropOverlay.classList.remove('hidden');
    });
    window.addEventListener('dragover', (e) => {
      e.preventDefault();
    });
    window.addEventListener('dragleave', (e) => {
      e.preventDefault();
      this.dragDepth = Math.max(0, this.dragDepth - 1);
      if (this.dragDepth === 0) {
        this.dropOverlay.classList.add('hidden');
      }
    });
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      this.dragDepth = 0;
      this.dropOverlay.classList.add('hidden');
      const file = e.dataTransfer?.files?.[0];
      if (!file) return;
      const lower = file.name.toLowerCase();
      if (MIDI_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
        void this.loadMidiFile(file);
      } else if (SOUNDFONT_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
        void this.loadSoundFontFile(file);
      } else {
        void this.loadAudioFile(file);
      }
    });

    // Mouse idle HUD fade
    window.addEventListener('mousemove', () => this.resetIdleTimer());
    window.addEventListener('pointerdown', () => this.resetIdleTimer());
  }

  private openUrlPopover(): void {
    this.settingsPopover.classList.add('hidden');
    this.midiPopover.classList.add('hidden');
    this.urlPopover.classList.remove('hidden');
    this.urlInput.focus();
    this.resetIdleTimer();
  }

  private toggleUrlPopover(): void {
    this.settingsPopover.classList.add('hidden');
    this.midiPopover.classList.add('hidden');
    const opening = this.urlPopover.classList.toggle('hidden') === false;
    if (opening) {
      this.urlInput.focus();
    }
    this.resetIdleTimer();
  }

  private openMidiPopover(): void {
    this.settingsPopover.classList.add('hidden');
    this.urlPopover.classList.add('hidden');
    this.midiPopover.classList.remove('hidden');
    this.resetIdleTimer();
  }

  private toggleMidiPopover(): void {
    this.settingsPopover.classList.add('hidden');
    this.urlPopover.classList.add('hidden');
    this.midiPopover.classList.toggle('hidden');
    this.resetIdleTimer();
  }

  private async activateSynth(): Promise<void> {
    try {
      await this.app.getAudioEngine().startSynth();
      this.dismissLaunchOverlay();
      this.syncTransportState();
    } catch (err) {
      this.showToast(this.formatError(err));
    }
  }

  private async activateTabAudio(): Promise<void> {
    try {
      await this.app.getAudioEngine().startTabAudio();
      this.dismissLaunchOverlay();
      this.syncTransportState();
      this.showToast('TAB AUDIO CAPTURE ACTIVE');
    } catch (err) {
      this.showToast(this.formatError(err));
    }
  }

  private async loadAudioUrl(rawUrl: string): Promise<void> {
    try {
      await this.app.getAudioEngine().loadUrl(rawUrl);
      this.urlPopover.classList.add('hidden');
      this.dismissLaunchOverlay();
      this.syncTransportState();
      this.showToast(`STREAMING: ${this.app.getAudioEngine().getTrackName()}`);
    } catch (err) {
      this.showToast(this.formatError(err));
    }
  }

  private async loadMidiFile(file: File): Promise<void> {
    try {
      this.openMidiPopover();
      await this.app.getAudioEngine().loadMidiFile(file);
      this.dismissLaunchOverlay();
      this.syncTransportState();
      this.showToast(`PLAYING MIDI: ${file.name}`);
    } catch (err) {
      this.showToast(`MIDI error: ${this.formatError(err)}`);
    }
  }

  private async loadMidiUrl(rawUrl: string): Promise<void> {
    try {
      await this.app.getAudioEngine().loadMidiUrl(rawUrl);
      this.dismissLaunchOverlay();
      this.syncTransportState();
      this.showToast(`PLAYING MIDI: ${this.app.getAudioEngine().getTrackName()}`);
    } catch (err) {
      this.showToast(`MIDI URL error: ${this.formatError(err)}`);
    }
  }

  private async loadSoundFontFile(file: File): Promise<void> {
    try {
      this.openMidiPopover();
      await this.app.getAudioEngine().loadSoundFontFile(file);
      this.showToast(`SOUNDFONT LOADED: ${file.name}`);
    } catch (err) {
      this.showToast(`SoundFont error: ${this.formatError(err)}`);
    }
  }

  private async loadAudioFile(file: File): Promise<void> {
    try {
      await this.app.getAudioEngine().loadFile(file);
      this.dismissLaunchOverlay();
      this.syncTransportState();
      this.showToast(`LOADED: ${file.name}`);
    } catch (err) {
      this.showToast(`Could not play audio file: ${this.formatError(err)}`);
    }
  }

  private async activateMic(): Promise<void> {
    try {
      await this.app.getAudioEngine().startMic();
      this.dismissLaunchOverlay();
      this.syncTransportState();
      this.showToast('LIVE MICROPHONE ACTIVE');
    } catch (err) {
      this.showToast(`Microphone unavailable: ${this.formatError(err)}`);
    }
  }

  private dismissLaunchOverlay(): void {
    this.launchOverlay.classList.add('fade-out');
  }

  private syncTransportState(): void {
    const audio = this.app.getAudioEngine();
    const mode = audio.getMode();
    const playing = audio.isPlaying();
    const midiLoaded = audio.isMidiLoaded();

    this.playIcon.textContent = playing ? '❚❚' : '▶';
    this.trackNameEl.textContent = audio.getTrackName();

    this.tabSynth.classList.toggle('active', mode === 'synth');
    this.tabTab.classList.toggle('active', mode === 'tab');
    this.tabUrl.classList.toggle('active', mode === 'url');
    this.tabMidi.classList.toggle('active', mode === 'midi');
    this.btnUploadTrigger.classList.toggle('active', mode === 'file');
    this.tabMic.classList.toggle('active', mode === 'mic');

    this.btnMidiPlay.disabled = !midiLoaded;
    this.btnMidiStop.disabled = !midiLoaded;
    this.btnMidiRestart.disabled = !midiLoaded;
    this.btnMidiPlay.textContent = mode === 'midi' && playing ? '❚❚' : '▶';

    this.resetIdleTimer();
  }

  private syncCharAnimUi(charKey: 'mecha' | 'dancer'): void {
    const sel = this.charAnimSelection[charKey];
    this.mechaAnimLabel.textContent =
      charKey === 'dancer' ? 'DANCER GIRL ANIMATION' : 'MECHA ANIMATION';
    this.mechaAnimMenu.setAttribute(
      'aria-label',
      charKey === 'dancer' ? 'Dancer Girl Animation' : 'Mecha Warrior Animation'
    );
    this.mechaAnimCurrent.textContent = sel.label;
    this.mechaAnimBadge.textContent = sel.tag;
    this.mechaAnimBadge.className = `anim-tag ${sel.cat}`;
    document.querySelectorAll<HTMLButtonElement>('.mecha-anim-option').forEach((o) => {
      const allowed = (o.dataset.chars || 'mecha').split(',');
      o.classList.toggle('hidden', !allowed.includes(charKey));
      o.classList.toggle('active', o.dataset.anim === sel.anim);
    });
  }

  private closeMechaMenu(): void {
    this.mechaAnimMenu.classList.add('hidden');
    this.mechaAnimTrigger.setAttribute('aria-expanded', 'false');
  }

  private selectVisualMode(mode: VisualModeId): void {
    this.app.setVisualMode(mode);
    const meta = VISUAL_MODES.find((m) => m.id === mode) ?? VISUAL_MODES[0];
    this.btnVisualMode.textContent = meta.label;
    document.querySelectorAll<HTMLButtonElement>('.visual-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.visual === mode);
    });
    const isDancer = mode === 'mecha' || mode === 'dancer';
    this.mechaAnimGroup.classList.toggle('hidden', !isDancer);
    if (isDancer) {
      this.syncCharAnimUi(mode);
    } else {
      this.closeMechaMenu();
    }
    this.showToast(`VISUAL MODE: ${meta.label}`);
  }

  public updateQualityBadge(preset: QualityPreset, effective: EffectiveQuality): void {
    const effLabel =
      effective === 'perf' ? 'SMOOTH' : effective === 'ultra' ? 'ULTRA' : 'HIGH';
    this.qualityBadge.textContent = preset === 'auto' ? `AUTO · ${effLabel}` : effLabel;
  }

  public handleModelStatus(msg: string | null): void {
    if (msg) {
      this.statusToast.textContent = msg;
      this.statusToast.classList.remove('hidden');
      if (this.toastTimer !== null) {
        window.clearTimeout(this.toastTimer);
        this.toastTimer = null;
      }
    } else {
      this.statusToast.classList.add('hidden');
    }
  }

  private cycleVisualMode(): void {
    const cur = this.app.getSettings().visualMode;
    const idx = VISUAL_MODES.findIndex((m) => m.id === cur);
    const next = VISUAL_MODES[(idx + 1) % VISUAL_MODES.length];
    this.selectVisualMode(next.id);
  }

  private toggleCameraMode(): void {
    const next = this.app.getSettings().cameraMode === 'cinematic' ? 'orbit' : 'cinematic';
    this.app.setCameraMode(next);
    this.btnCameraMode.textContent = next === 'cinematic' ? 'AUTO CAM' : 'FREE ORBIT';
    this.btnCameraMode.classList.toggle('active', next === 'cinematic');
  }

  private async toggleFullscreen(): Promise<void> {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore fullscreen denial in restricted contexts
    }
  }

  private setHudHidden(hidden: boolean): void {
    this.hudHidden = hidden;
    document.body.classList.toggle('hud-hidden', hidden);
    this.hudRestorePill.classList.toggle('hidden', !hidden);
    if (hidden) {
      this.settingsPopover.classList.add('hidden');
      this.urlPopover.classList.add('hidden');
      this.midiPopover.classList.add('hidden');
    }
  }

  private resetIdleTimer(): void {
    document.body.classList.remove('hud-idle');
    if (this.idleTimer !== null) {
      window.clearTimeout(this.idleTimer);
    }
    this.idleTimer = window.setTimeout(() => {
      const playing = this.app.getAudioEngine().isPlaying();
      const settingsOpen = !this.settingsPopover.classList.contains('hidden');
      const urlOpen = !this.urlPopover.classList.contains('hidden');
      const midiOpen = !this.midiPopover.classList.contains('hidden');
      if (playing && !settingsOpen && !urlOpen && !midiOpen && !this.hudHidden) {
        document.body.classList.add('hud-idle');
      }
    }, 4500);
  }

  private showToast(msg: string): void {
    this.statusToast.textContent = msg;
    this.statusToast.classList.remove('hidden');
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }
    this.toastTimer = window.setTimeout(() => {
      this.statusToast.classList.add('hidden');
    }, 4200);
  }

  public updateTelemetry(audio: AudioFrameData): void {
    this.sectionBadge.textContent = audio.section.toUpperCase();
    this.sectionBadge.dataset.section = audio.section;
    this.bpmReadout.textContent = `${audio.bpm} BPM`;

    this.meterBass.style.width = `${Math.round(Math.min(1, audio.bass * 1.15) * 100)}%`;
    this.meterMid.style.width = `${Math.round(Math.min(1, audio.mid * 1.2) * 100)}%`;
    this.meterHigh.style.width = `${Math.round(Math.min(1, audio.treble * 1.25) * 100)}%`;

    const engine = this.app.getAudioEngine();
    const mode = engine.getMode();
    const prog = engine.getProgress();
    this.seekFill.style.width = `${Math.round(prog.ratio * 1000) / 10}%`;

    if (mode === 'file' || mode === 'midi') {
      this.trackTimeEl.textContent = `${this.formatTime(prog.current)} / ${this.formatTime(prog.duration)}`;
    } else if (mode === 'url') {
      this.trackTimeEl.textContent =
        prog.duration > 0
          ? `${this.formatTime(prog.current)} / ${this.formatTime(prog.duration)}`
          : engine.isPlaying()
            ? 'LIVE STREAM'
            : 'PAUSED';
    } else if (mode === 'tab') {
      this.trackTimeEl.textContent = engine.isPlaying() ? 'TAB AUDIO' : 'STOPPED';
    } else if (mode === 'mic') {
      this.trackTimeEl.textContent = engine.isPlaying() ? 'LIVE INPUT' : 'MUTED';
    } else {
      this.trackTimeEl.textContent = engine.isPlaying() ? audio.section.toUpperCase() : 'STANDBY';
    }
  }

  private formatTime(sec: number): string {
    if (!Number.isFinite(sec) || sec <= 0) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  }

  private formatError(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
  }
}
