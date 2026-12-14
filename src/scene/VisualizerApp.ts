import * as THREE from 'three';
import { AudioEngine } from '../audio/AudioEngine';
import { DEFAULT_PALETTE_ID, PALETTES } from '../config/palettes';
import {
  AudioFrameData,
  CameraMode,
  EffectiveQuality,
  PaletteId,
  QualityPreset,
  VisualizerSettings,
  VisualModeId,
} from '../types/visualizer';
import { CameraRig } from './CameraRig';
import { CentralSpectrum } from './CentralSpectrum';
import { EnvironmentStage } from './EnvironmentStage';
import { CyberWaveVisual } from './modes/CyberWaveVisual';
import { DancerGirlVisual } from './modes/DancerGirlVisual';
import { HyperTunnelVisual } from './modes/HyperTunnelVisual';
import { MechaWarriorVisual } from './modes/MechaWarriorVisual';
import { MeshSphereVisual } from './modes/MeshSphereVisual';
import { VishnuSphereVisual } from './modes/VishnuSphereVisual';
import { ParticleSystem } from './ParticleSystem';
import { PostProcessing } from './PostProcessing';
import { VolumetricsAndGeometry } from './VolumetricsAndGeometry';
import { WaveformsAndRings } from './WaveformsAndRings';

export class VisualizerApp {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private audioEngine: AudioEngine;

  private stage: EnvironmentStage;
  private spectrum: CentralSpectrum;
  private meshSphereVisual: MeshSphereVisual;
  private tunnelVisual: HyperTunnelVisual;
  private cyberWaveVisual: CyberWaveVisual;
  private vishnuVisual: VishnuSphereVisual;
  private mechaVisual: MechaWarriorVisual;
  private dancerVisual: DancerGirlVisual;
  private waveforms: WaveformsAndRings;
  private particles: ParticleSystem;
  private volumetrics: VolumetricsAndGeometry;
  private postProcessing: PostProcessing;
  private cameraRig: CameraRig;

  private settings: VisualizerSettings = {
    paletteId: DEFAULT_PALETTE_ID,
    visualMode: 'crown',
    quality: 'auto',
    cameraMode: 'cinematic',
    fxIntensity: 1.0,
  };

  private effectiveQuality: EffectiveQuality = 'high';
  private isSoftwareGpu = false;
  private autoDprScale = 1.0;

  // Adaptive FPS governor state
  private fpsFrames = 0;
  private fpsTimeSum = 0;
  private goodStreak = 0;
  private qualityCooldown = 4.0;

  private animFrameId: number | null = null;
  private lastTimeMs = performance.now();
  private elapsed = 0;
  private pixelRatio = 1;
  private resizeObserver: ResizeObserver;
  private telemetryCallback: ((audio: AudioFrameData) => void) | null = null;
  private modelStatusCallback: ((msg: string | null) => void) | null = null;
  private qualityChangeCallback:
    | ((preset: QualityPreset, effective: EffectiveQuality) => void)
    | null = null;
  private telemetryAccum = 0;

  constructor(
    container: HTMLElement,
    onTelemetry?: (audio: AudioFrameData) => void,
    onModelStatus?: (msg: string | null) => void,
    onQualityChange?: (preset: QualityPreset, effective: EffectiveQuality) => void
  ) {
    this.container = container;
    this.telemetryCallback = onTelemetry ?? null;
    this.modelStatusCallback = onModelStatus ?? null;
    this.qualityChangeCallback = onQualityChange ?? null;

    const width = Math.max(1, container.clientWidth || window.innerWidth);
    const height = Math.max(1, container.clientHeight || window.innerHeight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });

    this.effectiveQuality = this.detectInitialQuality();
    this.pixelRatio = this.computePixelRatio();
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(width, height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.audioEngine = new AudioEngine();
    const initialPalette = PALETTES[this.settings.paletteId];

    this.cameraRig = new CameraRig(this.renderer.domElement, width / height);
    this.stage = new EnvironmentStage(this.scene, this.renderer, initialPalette);
    this.spectrum = new CentralSpectrum(this.scene, initialPalette);
    this.meshSphereVisual = new MeshSphereVisual(this.scene, initialPalette);
    this.tunnelVisual = new HyperTunnelVisual(this.scene, initialPalette);
    this.cyberWaveVisual = new CyberWaveVisual(this.scene, initialPalette);
    this.vishnuVisual = new VishnuSphereVisual(this.scene, initialPalette, (msg) =>
      this.modelStatusCallback?.(msg)
    );
    this.mechaVisual = new MechaWarriorVisual(this.scene, initialPalette, (msg) =>
      this.modelStatusCallback?.(msg)
    );
    this.dancerVisual = new DancerGirlVisual(this.scene, initialPalette, (msg) =>
      this.modelStatusCallback?.(msg)
    );
    this.waveforms = new WaveformsAndRings(this.scene, initialPalette);
    this.particles = new ParticleSystem(this.scene, initialPalette);
    this.volumetrics = new VolumetricsAndGeometry(this.scene, initialPalette);
    this.postProcessing = new PostProcessing(
      this.renderer,
      this.scene,
      this.cameraRig.camera,
      width,
      height,
      this.pixelRatio
    );

    this.applyEffectiveQuality(this.effectiveQuality);
    this.applyVisualMode(this.settings.visualMode);
    this.qualityChangeCallback?.(this.settings.quality, this.effectiveQuality);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);
    window.addEventListener('resize', this.handleResize);

    this.startLoop();
  }

  private detectInitialQuality(): EffectiveQuality {
    try {
      const gl = this.renderer.getContext();
      const debugExt = gl.getExtension('WEBGL_debug_renderer_info');
      if (debugExt) {
        const rendererStr = String(
          gl.getParameter(debugExt.UNMASKED_RENDERER_WEBGL) || ''
        ).toLowerCase();
        if (
          rendererStr.includes('swiftshader') ||
          rendererStr.includes('llvmpipe') ||
          rendererStr.includes('microsoft basic')
        ) {
          this.isSoftwareGpu = true;
          return 'perf';
        }
      }
    } catch {
      // Ignore WebGL debug extension denial
    }

    const cores = navigator.hardwareConcurrency || 8;
    const mem = (navigator as unknown as { deviceMemory?: number }).deviceMemory || 8;
    if (cores <= 4 || mem <= 4) {
      return 'perf';
    }
    return 'high';
  }

  private computePixelRatio(): number {
    const native = window.devicePixelRatio || 1;
    if (this.effectiveQuality === 'perf') {
      return Math.min(native, 1.0) * this.autoDprScale;
    }
    if (this.effectiveQuality === 'ultra') {
      return Math.min(native, 2.0);
    }
    return Math.min(native, 1.5);
  }

  private handleResize = (): void => {
    const width = Math.max(1, this.container.clientWidth || window.innerWidth);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.pixelRatio = this.computePixelRatio();
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(width, height);
    this.cameraRig.setAspect(width / height);
    this.postProcessing.setSize(width, height, this.pixelRatio);
  };

  public getAudioEngine(): AudioEngine {
    return this.audioEngine;
  }

  public getSettings(): VisualizerSettings {
    return { ...this.settings };
  }

  public getEffectiveQuality(): EffectiveQuality {
    return this.effectiveQuality;
  }

  public setPalette(paletteId: PaletteId): void {
    this.settings.paletteId = paletteId;
  }

  public setVisualMode(mode: VisualModeId): void {
    this.settings.visualMode = mode;
    this.applyVisualMode(mode);
  }

  public setMechaAnimation(animMode: string): void {
    this.mechaVisual.setAnimationMode(animMode);
  }

  public setDancerAnimation(animMode: string): void {
    this.dancerVisual.setAnimationMode(animMode);
  }

  private applyVisualMode(mode: VisualModeId): void {
    this.spectrum.setVisible(mode === 'crown');
    this.meshSphereVisual.setVisible(mode === 'mesh-sphere');
    this.tunnelVisual.setVisible(mode === 'tunnel');
    this.cyberWaveVisual.setVisible(mode === 'cyberwave');
    this.vishnuVisual.setVisible(mode === 'vishnu');
    this.mechaVisual.setVisible(mode === 'mecha');
    this.dancerVisual.setVisible(mode === 'dancer');

    if (mode === 'crown') {
      this.waveforms.setModeVisibility(true, true, true);
      this.stage.setStageMode(true, true);
      this.volumetrics.setStageVisibility(true, true);
    } else if (mode === 'mesh-sphere') {
      this.waveforms.setModeVisibility(false, true, true);
      this.stage.setStageMode(true, true);
      this.volumetrics.setStageVisibility(true, true);
    } else if (mode === 'vishnu' || mode === 'mecha' || mode === 'dancer') {
      this.waveforms.setModeVisibility(false, false, true);
      this.stage.setStageMode(true, true);
      this.volumetrics.setStageVisibility(true, true);
    } else if (mode === 'tunnel') {
      this.waveforms.setModeVisibility(false, false, false);
      this.stage.setStageMode(false, false);
      this.volumetrics.setStageVisibility(false, false);
    } else {
      this.waveforms.setModeVisibility(false, false, false);
      this.stage.setStageMode(false, true);
      this.volumetrics.setStageVisibility(true, true);
    }

    this.cameraRig.setVisualMode(mode);
  }

  public setCameraMode(mode: CameraMode): void {
    this.settings.cameraMode = mode;
    this.cameraRig.setMode(mode);
  }

  public setFxIntensity(value: number): void {
    this.settings.fxIntensity = value;
    this.postProcessing.setFxIntensity(value);
  }

  public setQuality(quality: QualityPreset): void {
    this.settings.quality = quality;
    this.autoDprScale = 1.0;
    this.fpsFrames = 0;
    this.fpsTimeSum = 0;
    this.goodStreak = 0;
    this.qualityCooldown = 4.0;

    if (quality === 'auto') {
      this.effectiveQuality = this.detectInitialQuality();
    } else {
      this.effectiveQuality = quality;
    }

    this.applyEffectiveQuality(this.effectiveQuality);
    this.handleResize();
    this.qualityChangeCallback?.(this.settings.quality, this.effectiveQuality);
  }

  private applyEffectiveQuality(quality: EffectiveQuality): void {
    this.stage.setQuality(quality);
    this.particles.setQuality(quality);
    this.postProcessing.setQuality(quality);
  }

  private evaluateAutoQuality(rawDt: number): void {
    if (this.settings.quality !== 'auto') return;
    if (rawDt > 0.25) return; // Ignore tab resume spikes
    if (!this.vishnuVisual.isLoaded() || !this.mechaVisual.isLoaded() || !this.dancerVisual.isLoaded()) return;

    if (this.qualityCooldown > 0) {
      this.qualityCooldown = Math.max(0, this.qualityCooldown - rawDt);
      return;
    }

    this.fpsFrames++;
    this.fpsTimeSum += rawDt;
    if (this.fpsTimeSum < 2.5) return;

    const avgFps = this.fpsFrames / this.fpsTimeSum;
    this.fpsFrames = 0;
    this.fpsTimeSum = 0;

    if (avgFps < 44) {
      this.goodStreak = 0;
      if (this.effectiveQuality === 'ultra') {
        this.effectiveQuality = 'high';
        this.applyEffectiveQuality('high');
        this.handleResize();
        this.qualityCooldown = 8.0;
        this.qualityChangeCallback?.('auto', this.effectiveQuality);
      } else if (this.effectiveQuality === 'high') {
        this.effectiveQuality = 'perf';
        this.applyEffectiveQuality('perf');
        this.handleResize();
        this.qualityCooldown = 10.0;
        this.qualityChangeCallback?.('auto', this.effectiveQuality);
      } else if (avgFps < 34 && this.autoDprScale > 0.85) {
        this.autoDprScale = 0.85;
        this.handleResize();
        this.qualityCooldown = 10.0;
      }
    } else if (avgFps >= 57) {
      this.goodStreak++;
      if (this.goodStreak >= 3 && this.effectiveQuality === 'perf' && !this.isSoftwareGpu) {
        this.goodStreak = 0;
        this.autoDprScale = 1.0;
        this.effectiveQuality = 'high';
        this.applyEffectiveQuality('high');
        this.handleResize();
        this.qualityCooldown = 12.0;
        this.qualityChangeCallback?.('auto', this.effectiveQuality);
      }
    } else {
      this.goodStreak = 0;
    }
  }

  private startLoop(): void {
    const tick = (nowMs: number) => {
      this.animFrameId = requestAnimationFrame(tick);
      const rawDt = (nowMs - this.lastTimeMs) / 1000;
      this.lastTimeMs = nowMs;

      if (document.hidden) return;

      this.evaluateAutoQuality(rawDt);

      const dt = Math.min(0.05, Math.max(0.001, rawDt));
      this.elapsed += dt;

      const audio = this.audioEngine.update(dt);
      const palette = PALETTES[this.settings.paletteId];
      const mode = this.settings.visualMode;

      this.cameraRig.update(dt, this.elapsed, audio);
      this.stage.update(dt, this.elapsed, audio, palette);

      if (mode === 'crown') {
        this.spectrum.update(dt, this.elapsed, audio, palette);
      } else if (mode === 'mesh-sphere') {
        this.meshSphereVisual.update(dt, this.elapsed, audio, palette, this.pixelRatio);
      } else if (mode === 'tunnel') {
        this.tunnelVisual.update(dt, this.elapsed, audio, palette);
      } else if (mode === 'cyberwave') {
        this.cyberWaveVisual.update(dt, this.elapsed, audio, palette);
      } else if (mode === 'vishnu') {
        this.vishnuVisual.update(dt, this.elapsed, audio, palette);
      } else if (mode === 'mecha') {
        this.mechaVisual.update(dt, this.elapsed, audio, palette);
      } else if (mode === 'dancer') {
        this.dancerVisual.update(dt, this.elapsed, audio, palette);
      }

      this.waveforms.update(dt, this.elapsed, audio, palette);
      this.particles.update(dt, this.elapsed, audio, palette, this.pixelRatio);
      this.volumetrics.update(dt, this.elapsed, audio, palette, this.cameraRig.camera);
      this.postProcessing.render(this.elapsed, audio);

      if (this.telemetryCallback) {
        this.telemetryAccum += dt;
        if (this.telemetryAccum >= 0.05) {
          this.telemetryAccum = 0;
          this.telemetryCallback(audio);
        }
      }
    };
    this.animFrameId = requestAnimationFrame(tick);
  }

  public dispose(): void {
    if (this.animFrameId !== null) {
      cancelAnimationFrame(this.animFrameId);
    }
    this.resizeObserver.disconnect();
    window.removeEventListener('resize', this.handleResize);
    this.audioEngine.dispose();
    this.stage.dispose();
    this.spectrum.dispose();
    this.meshSphereVisual.dispose();
    this.tunnelVisual.dispose();
    this.cyberWaveVisual.dispose();
    this.vishnuVisual.dispose();
    this.mechaVisual.dispose();
    this.dancerVisual.dispose();
    this.waveforms.dispose();
    this.particles.dispose();
    this.volumetrics.dispose();
    this.postProcessing.dispose();
    this.cameraRig.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
