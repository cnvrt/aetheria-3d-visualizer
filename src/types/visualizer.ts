export type AudioSourceMode = 'synth' | 'file' | 'url' | 'midi' | 'tab' | 'mic';

export type MusicSection = 'standby' | 'intro' | 'buildup' | 'drop' | 'breakdown';

export type VisualModeId =
  | 'crown'
  | 'mesh-sphere'
  | 'tunnel'
  | 'cyberwave'
  | 'vishnu'
  | 'mecha'
  | 'dancer';

export type CameraMode = 'cinematic' | 'orbit';

export type EffectiveQuality = 'perf' | 'high' | 'ultra';

export type QualityPreset = 'auto' | EffectiveQuality;

export type PaletteId = 'neon-pulse' | 'cyber-cyan' | 'ultraviolet';

export interface PaletteConfig {
  id: PaletteId;
  name: string;
  primary: string;
  secondary: string;
  accent: string;
  highlight: string;
  fog: string;
  floorTint: string;
}

export interface AudioFrameData {
  /** 128 logarithmically spaced normalized frequency bins [0..1]. */
  bins: Float32Array;
  /** 256 normalized time-domain waveform samples [-1..1]. */
  waveform: Float32Array;
  subBass: number;
  bass: number;
  lowMid: number;
  mid: number;
  highMid: number;
  treble: number;
  energy: number;
  /** Fast-attack unsmoothed bass energy for crisp shockwaves. */
  rawBass: number;
  beatTriggered: boolean;
  /** Exponentially decaying pulse [0..1]. */
  beatIntensity: number;
  beatCount: number;
  bpm: number;
  section: MusicSection;
  /** Slow moving average [0..1] for smooth transitions across sections. */
  sectionEnergy: number;
  /** Smoothly blended [0..1] factor indicating drop intensity. */
  dropFactor: number;
  isPlaying: boolean;
  isStandby: boolean;
}

export interface VisualizerSettings {
  paletteId: PaletteId;
  visualMode: VisualModeId;
  quality: QualityPreset;
  cameraMode: CameraMode;
  fxIntensity: number;
}
