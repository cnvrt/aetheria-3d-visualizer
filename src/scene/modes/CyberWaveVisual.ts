import * as THREE from 'three';
import { AudioFrameData, PaletteConfig } from '../../types/visualizer';

const BINS_W = 128;
const HISTORY_H = 64;

export class CyberWaveVisual {
  private group = new THREE.Group();
  private dataBytes = new Uint8Array(BINS_W * HISTORY_H * 4);
  private dataTex: THREE.DataTexture;

  private terrainMesh: THREE.Mesh;
  private terrainMat: THREE.ShaderMaterial;
  private sunMesh: THREE.Mesh;
  private sunMat: THREE.ShaderMaterial;

  private cPrimary = new THREE.Color('#0066ff');
  private cSecondary = new THREE.Color('#00f5ff');
  private cAccent = new THREE.Color('#8b2eff');
  private cHighlight = new THREE.Color('#ff00cc');
  private tmpColor = new THREE.Color();

  constructor(scene: THREE.Scene, initialPalette: PaletteConfig) {
    this.cPrimary.set(initialPalette.primary);
    this.cSecondary.set(initialPalette.secondary);
    this.cAccent.set(initialPalette.accent);
    this.cHighlight.set(initialPalette.highlight);

    // 1. Universal RGBA UnsignedByte DataTexture for scrolling FFT mountain ridges
    this.dataTex = new THREE.DataTexture(
      this.dataBytes,
      BINS_W,
      HISTORY_H,
      THREE.RGBAFormat,
      THREE.UnsignedByteType
    );
    this.dataTex.minFilter = THREE.LinearFilter;
    this.dataTex.magFilter = THREE.LinearFilter;
    this.dataTex.wrapS = THREE.ClampToEdgeWrapping;
    this.dataTex.wrapT = THREE.ClampToEdgeWrapping;
    this.dataTex.needsUpdate = true;

    const terrainGeo = new THREE.PlaneGeometry(46, 46, 96, 64);
    terrainGeo.rotateX(-Math.PI / 2);

    this.terrainMat = new THREE.ShaderMaterial({
      transparent: true,
      uniforms: {
        uSpectrumTex: { value: this.dataTex },
        uTime: { value: 0 },
        uBass: { value: 0.2 },
        uBeat: { value: 0 },
        uPrimary: { value: this.cPrimary.clone() },
        uSecondary: { value: this.cSecondary.clone() },
        uAccent: { value: this.cAccent.clone() },
        uHighlight: { value: this.cHighlight.clone() },
      },
      vertexShader: /* glsl */ `
        uniform sampler2D uSpectrumTex;
        uniform float uBass;
        uniform float uBeat;
        varying vec2 vUv;
        varying float vHeight;
        varying float vCenterDist;

        void main() {
          vUv = uv;
          // Mirror around center valley so mountains rise along both sides and horizon
          float symX = abs(uv.x - 0.5) * 2.0;
          float valleyMask = smoothstep(0.06, 0.36, symX);
          float fft = texture2D(uSpectrumTex, vec2(symX, 1.0 - uv.y)).r;

          float h = fft * (4.8 + uBass * 1.8 + uBeat * 0.9) * (0.25 + valleyMask * 0.95);
          vHeight = h;
          vCenterDist = symX;

          vec3 pos = position;
          pos.y += h;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uBeat;
        uniform vec3 uPrimary;
        uniform vec3 uSecondary;
        uniform vec3 uAccent;
        uniform vec3 uHighlight;
        varying vec2 vUv;
        varying float vHeight;
        varying float vCenterDist;

        void main() {
          // Crisp futuristic wireframe grid lines
          float gx = abs(fract(vUv.x * 48.0 - 0.5) - 0.5) / max(0.0005, fwidth(vUv.x * 48.0));
          float gz = abs(fract(vUv.y * 32.0 - uTime * 2.5 - 0.5) - 0.5) / max(0.0005, fwidth(vUv.y * 32.0));
          float gridLine = 1.0 - min(min(gx, gz), 1.0);

          float crest = clamp(vHeight / 5.2, 0.0, 1.0);
          vec3 gridCol = mix(uPrimary, uSecondary, smoothstep(0.15, 0.7, crest));
          gridCol = mix(gridCol, uHighlight, smoothstep(0.55, 1.0, crest) + uBeat * 0.2);

          vec3 obsidian = vec3(0.015, 0.02, 0.045) + uAccent * crest * 0.14;
          vec3 col = obsidian + gridCol * gridLine * (0.65 + crest * 1.15 + uBeat * 0.35);

          // Smooth fade at far horizon & outer left/right edges
          float edgeFade = smoothstep(1.0, 0.82, vCenterDist) * smoothstep(0.0, 0.14, vUv.y) * smoothstep(1.0, 0.86, vUv.y);
          gl_FragColor = vec4(col, edgeFade);
        }
      `,
    });

    this.terrainMesh = new THREE.Mesh(terrainGeo, this.terrainMat);
    this.terrainMesh.position.set(0, -3.5, -4);
    this.group.add(this.terrainMesh);

    // 2. Towering Sliced Neon Holo-Sun on Horizon
    const sunGeo = new THREE.CircleGeometry(7.2, 64);
    this.sunMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uBass: { value: 0.2 },
        uBeat: { value: 0 },
        uSecondary: { value: this.cSecondary.clone() },
        uAccent: { value: this.cAccent.clone() },
        uHighlight: { value: this.cHighlight.clone() },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uBass;
        uniform float uBeat;
        uniform vec3 uSecondary;
        uniform vec3 uAccent;
        uniform vec3 uHighlight;
        varying vec2 vUv;

        void main() {
          float y = vUv.y;
          // Classic futuristic horizontal scan-slice bands in lower half
          float bandPhase = fract((y - uTime * 0.04) * 11.0);
          float sliceThickness = smoothstep(0.55, 0.05, y) * 0.45;
          float sliceMask = step(sliceThickness, bandPhase);

          vec3 col = mix(uHighlight, uAccent, smoothstep(0.1, 0.55, y));
          col = mix(col, uSecondary, smoothstep(0.55, 0.95, y));

          float r = length(vUv - 0.5) * 2.0;
          float rim = smoothstep(1.0, 0.88, r);
          float glow = 0.72 + uBass * 0.55 + uBeat * 0.5;
          gl_FragColor = vec4(col * glow, rim * sliceMask * 0.88);
        }
      `,
    });
    this.sunMesh = new THREE.Mesh(sunGeo, this.sunMat);
    this.sunMesh.position.set(0, 4.6, -27);
    this.group.add(this.sunMesh);

    this.group.visible = false;
    scene.add(this.group);
  }

  public setVisible(visible: boolean): void {
    this.group.visible = visible;
  }

  public update(dt: number, elapsed: number, audio: AudioFrameData, palette: PaletteConfig): void {
    const lerpRate = Math.min(1, dt * 3.0);
    this.cPrimary.lerp(this.tmpColor.set(palette.primary), lerpRate);
    this.cSecondary.lerp(this.tmpColor.set(palette.secondary), lerpRate);
    this.cAccent.lerp(this.tmpColor.set(palette.accent), lerpRate);
    this.cHighlight.lerp(this.tmpColor.set(palette.highlight), lerpRate);

    // Shift FFT history rows backward by 1 row (zero allocation)
    const rowStride = BINS_W * 4;
    this.dataBytes.copyWithin(rowStride, 0, (HISTORY_H - 1) * rowStride);

    // Write latest 128 frequency bins into row 0
    for (let x = 0; x < BINS_W; x++) {
      const v = Math.min(255, Math.floor(audio.bins[x] * 255));
      const idx = x * 4;
      this.dataBytes[idx] = v;
      this.dataBytes[idx + 1] = v;
      this.dataBytes[idx + 2] = v;
      this.dataBytes[idx + 3] = 255;
    }
    this.dataTex.needsUpdate = true;

    this.terrainMat.uniforms.uTime.value = elapsed;
    this.terrainMat.uniforms.uBass.value = audio.bass;
    this.terrainMat.uniforms.uBeat.value = audio.beatIntensity;
    this.terrainMat.uniforms.uPrimary.value.copy(this.cPrimary);
    this.terrainMat.uniforms.uSecondary.value.copy(this.cSecondary);
    this.terrainMat.uniforms.uAccent.value.copy(this.cAccent);
    this.terrainMat.uniforms.uHighlight.value.copy(this.cHighlight);

    this.sunMesh.scale.setScalar(1.0 + audio.subBass * 0.14 + audio.beatIntensity * 0.1);
    this.sunMat.uniforms.uTime.value = elapsed;
    this.sunMat.uniforms.uBass.value = audio.bass;
    this.sunMat.uniforms.uBeat.value = audio.beatIntensity;
    this.sunMat.uniforms.uSecondary.value.copy(this.cSecondary);
    this.sunMat.uniforms.uAccent.value.copy(this.cAccent);
    this.sunMat.uniforms.uHighlight.value.copy(this.cHighlight);
  }

  public dispose(): void {
    this.dataTex.dispose();
    this.terrainMesh.geometry.dispose();
    this.terrainMat.dispose();
    this.sunMesh.geometry.dispose();
    this.sunMat.dispose();
  }
}
