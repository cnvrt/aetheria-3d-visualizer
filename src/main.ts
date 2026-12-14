import './styles/main.css';
import { VisualizerApp } from './scene/VisualizerApp';
import { HudController } from './ui/HudController';

const container = document.getElementById('canvas-container');
if (!container) {
  throw new Error('Missing #canvas-container root element');
}

let hud: HudController | null = null;

const app = new VisualizerApp(
  container,
  (audio) => {
    hud?.updateTelemetry(audio);
  },
  (msg) => {
    hud?.handleModelStatus(msg);
  },
  (preset, effective) => {
    hud?.updateQualityBadge(preset, effective);
  }
);

hud = new HudController(app);
hud.updateQualityBadge(app.getSettings().quality, app.getEffectiveQuality());

window.addEventListener('beforeunload', () => {
  app.dispose();
});
