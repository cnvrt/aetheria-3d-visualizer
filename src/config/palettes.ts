import { PaletteConfig, PaletteId } from '../types/visualizer';

export const PALETTES: Record<PaletteId, PaletteConfig> = {
  'neon-pulse': {
    id: 'neon-pulse',
    name: 'NEON PULSE',
    primary: '#0066ff',
    secondary: '#00f5ff',
    accent: '#8b2eff',
    highlight: '#ff00cc',
    fog: '#020208',
    floorTint: '#282c48',
  },
  'cyber-cyan': {
    id: 'cyber-cyan',
    name: 'CYBER CYAN',
    primary: '#00aaff',
    secondary: '#22ffff',
    accent: '#2c3dff',
    highlight: '#d442ff',
    fog: '#02040b',
    floorTint: '#22314a',
  },
  ultraviolet: {
    id: 'ultraviolet',
    name: 'ULTRAVIOLET',
    primary: '#6f00ff',
    secondary: '#00d9ff',
    accent: '#c300ff',
    highlight: '#ff1f8f',
    fog: '#030109',
    floorTint: '#31234a',
  },
};

export const DEFAULT_PALETTE_ID: PaletteId = 'neon-pulse';
