import * as THREE from 'three';
import { AudioFrameData, PaletteConfig } from '../types/visualizer';

const WAVE_SEGMENTS = 256;
const SHOCKWAVE_POOL_SIZE = 8;

interface ShockwaveSlot {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  active: boolean;
  age: number;
  duration: number;
  tiltX: number;
  tiltZ: number;
  isFloor: boolean;
}

interface WaveformRibbon {
  mesh: THREE.Mesh;
  geometry: THREE.BufferGeometry;
  positions: Float32Array;
  mat: THREE.ShaderMaterial;
  baseRadius: number;
  ampScale: number;
  phaseShift: number;
}

export class WaveformsAndRings {
  private group = new THREE.Group();
  private ribbons: WaveformRibbon[] = [];
  private energyRings: { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; baseScale: number; speedX: number; speedY: number }[] = [];
  private shockwaves: ShockwaveSlot[] = [];
  private nextShockIdx = 0;

  private cPrimary = new THREE.Color('#0066ff');
  private cSecondary = new THREE.Color('#00f5ff');
  private cAccent = new THREE.Color('#8b2eff');
  private cHighlight = new THREE.Color('#ff00cc');
  private tmpColor = new THREE.Color();
  private showRibbons = true;
  private showEnergyRings = true;
  private showShockwaves = true;

  constructor(scene: THREE.Scene, initialPalette: PaletteConfig) {
    this.cPrimary.set(initialPalette.primary);
    this.cSecondary.set(initialPalette.secondary);
    this.cAccent.set(initialPalette.accent);
    this.cHighlight.set(initialPalette.highlight);

    // 1. Dual 3D Circular Oscilloscope Waveform Ribbons (triangle strips, never thin 1px lines)
    this.ribbons.push(this.createWaveformRibbon(6.95, 0.16, 1.35, 0.24, -0.18, 0.0, true));
    this.ribbons.push(this.createWaveformRibbon(7.65, 0.13, 1.15, -0.24, 0.2, Math.PI * 0.5, false));

    // 2. Dynamic Breathing Gyroscopic Energy Rings
    const ringSpecs = [
      { radius: 3.25, tube: 0.042, rotX: 0.72, rotZ: 0.35, speedX: 0.36, speedY: 0.52, isAccent: false },
      { radius: 4.05, tube: 0.036, rotX: -0.68, rotZ: -0.42, speedX: -0.28, speedY: 0.44, isAccent: true },
      { radius: 8.85, tube: 0.055, rotX: Math.PI * 0.48, rotZ: 0.12, speedX: 0.12, speedY: -0.25, isAccent: false },
    ];

    for (const spec of ringSpecs) {
      const geo = new THREE.TorusGeometry(spec.radius, spec.tube, 20, 140);
      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uBass: { value: 0.2 },
          uBeat: { value: 0 },
          uColorA: { value: (spec.isAccent ? this.cHighlight : this.cSecondary).clone() },
          uColorB: { value: (spec.isAccent ? this.cAccent : this.cPrimary).clone() },
        },
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          varying vec3 vNormalView;
          varying vec3 vViewDir;
          void main() {
            vUv = uv;
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vNormalView = normalize(normalMatrix * normal);
            vViewDir = normalize(-mv.xyz);
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          uniform float uBass;
          uniform float uBeat;
          uniform vec3 uColorA;
          uniform vec3 uColorB;
          varying vec2 vUv;
          varying vec3 vNormalView;
          varying vec3 vViewDir;

          void main() {
            float flow = 0.5 + 0.5 * sin(vUv.x * 6.28318 * 4.0 - uTime * 3.8);
            float pulse = pow(max(0.0001, flow), 2.2);
            float ndotv = clamp(dot(normalize(vNormalView), normalize(vViewDir)), 0.0, 1.0);
            float fresnel = pow(max(0.0001, 1.0 - ndotv), 1.5);
            vec3 col = mix(uColorB, uColorA, pulse);
            col = mix(col, vec3(0.95, 0.99, 1.0), pulse * 0.25);
            float intensity = 0.48 + uBass * 0.65 + uBeat * 0.65 + pulse * 0.35;
            gl_FragColor = vec4(col * intensity, clamp(0.32 + pulse * 0.38 + fresnel * 0.22, 0.0, 0.85));
          }
        `,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.set(spec.rotX, 0, spec.rotZ);
      this.group.add(mesh);
      this.energyRings.push({
        mesh,
        mat,
        baseScale: 1.0,
        speedX: spec.speedX,
        speedY: spec.speedY,
      });
    }

    // 3. Bass-Triggered 3D Shockwave Pool (8 reusable radial rings)
    const shockGeo = new THREE.RingGeometry(0.75, 1.0, 96);
    for (let i = 0; i < SHOCKWAVE_POOL_SIZE; i++) {
      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uProgress: { value: 1.0 },
          uAlpha: { value: 0.0 },
          uColorInner: { value: this.cSecondary.clone() },
          uColorOuter: { value: this.cHighlight.clone() },
        },
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          varying vec3 vPos;
          void main() {
            vUv = uv;
            vPos = position;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uProgress;
          uniform float uAlpha;
          uniform vec3 uColorInner;
          uniform vec3 uColorOuter;
          varying vec2 vUv;
          varying vec3 vPos;

          void main() {
            float r = length(vPos.xy);
            float t = clamp((r - 0.75) / 0.25, 0.0, 1.0);
            float ringShape = max(0.0001, sin(t * 3.14159265));
            float angle = atan(vPos.y, vPos.x);
            float shimmer = 0.82 + 0.18 * sin(angle * 16.0 + uProgress * 10.0);

            vec3 col = mix(uColorOuter, uColorInner, t);
            float alpha = pow(ringShape, 1.4) * uAlpha * shimmer;
            gl_FragColor = vec4(col * 1.25, clamp(alpha, 0.0, 0.85));
          }
        `,
      });
      const mesh = new THREE.Mesh(shockGeo, mat);
      mesh.visible = false;
      this.group.add(mesh);
      this.shockwaves.push({
        mesh,
        mat,
        active: false,
        age: 0,
        duration: 1.15,
        tiltX: 0,
        tiltZ: 0,
        isFloor: i % 2 === 0,
      });
    }

    scene.add(this.group);
  }

  private createWaveformRibbon(
    radius: number,
    halfWidth: number,
    ampScale: number,
    tiltX: number,
    tiltZ: number,
    phaseShift: number,
    isPrimary: boolean
  ): WaveformRibbon {
    const vertCount = (WAVE_SEGMENTS + 1) * 2;
    const positions = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const indices: number[] = [];

    for (let i = 0; i <= WAVE_SEGMENTS; i++) {
      const u = i / WAVE_SEGMENTS;
      uvs[i * 4 + 0] = u;
      uvs[i * 4 + 1] = 0;
      uvs[i * 4 + 2] = u;
      uvs[i * 4 + 3] = 1;
      if (i < WAVE_SEGMENTS) {
        const a = i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        indices.push(a, b, c, b, d, c);
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geometry.setIndex(indices);

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uEnergy: { value: 0.2 },
        uBeat: { value: 0 },
        uColorCore: { value: (isPrimary ? this.cSecondary : this.cHighlight).clone() },
        uColorEdge: { value: (isPrimary ? this.cPrimary : this.cAccent).clone() },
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
        uniform float uEnergy;
        uniform float uBeat;
        uniform vec3 uColorCore;
        uniform vec3 uColorEdge;
        varying vec2 vUv;

        void main() {
          float centerGlow = clamp(1.0 - abs(vUv.y - 0.5) * 2.0, 0.0001, 1.0);
          float core = pow(centerGlow, 1.6);
          float pulse = 0.78 + 0.22 * sin(vUv.x * 6.28318 * 6.0 - uTime * 5.0);
          vec3 col = mix(uColorEdge, uColorCore, core);
          col = mix(col, vec3(0.95, 1.0, 1.0), pow(centerGlow, 4.0) * 0.45);
          float strength = (0.75 + uEnergy * 0.55 + uBeat * 0.55) * pulse;
          gl_FragColor = vec4(col * strength, core * 0.78);
        }
      `,
    });

    const mesh = new THREE.Mesh(geometry, mat);
    mesh.rotation.set(tiltX, 0, tiltZ);
    this.group.add(mesh);

    // Initialize positions cleanly
    for (let i = 0; i <= WAVE_SEGMENTS; i++) {
      const a = (i / WAVE_SEGMENTS) * Math.PI * 2;
      const x = Math.cos(a) * radius;
      const z = Math.sin(a) * radius;
      positions[i * 6 + 0] = x;
      positions[i * 6 + 1] = -halfWidth;
      positions[i * 6 + 2] = z;
      positions[i * 6 + 3] = x;
      positions[i * 6 + 4] = halfWidth;
      positions[i * 6 + 5] = z;
    }

    return { mesh, geometry, positions, mat, baseRadius: radius, ampScale, phaseShift };
  }

  private triggerShockwave(audio: AudioFrameData): void {
    const slot = this.shockwaves[this.nextShockIdx];
    this.nextShockIdx = (this.nextShockIdx + 1) % SHOCKWAVE_POOL_SIZE;

    slot.active = true;
    slot.age = 0;
    slot.duration = 1.05 + (1 - audio.dropFactor) * 0.25;
    slot.mesh.visible = true;

    if (slot.isFloor) {
      slot.mesh.position.set(0, -4.05, 0);
      slot.mesh.rotation.set(-Math.PI / 2, 0, 0);
    } else {
      slot.mesh.position.set(0, 0, 0);
      slot.tiltX = (Math.random() - 0.5) * 1.1;
      slot.tiltZ = (Math.random() - 0.5) * 1.1;
      slot.mesh.rotation.set(-Math.PI / 2 + slot.tiltX, 0, slot.tiltZ);
    }
    slot.mesh.scale.setScalar(1.4);
  }

  public setModeVisibility(showRibbons: boolean, showEnergyRings: boolean, showShockwaves: boolean): void {
    this.showRibbons = showRibbons;
    this.showEnergyRings = showEnergyRings;
    this.showShockwaves = showShockwaves;
    for (const r of this.ribbons) {
      r.mesh.visible = showRibbons;
    }
    for (const ring of this.energyRings) {
      ring.mesh.visible = showEnergyRings;
    }
    if (!showShockwaves) {
      for (const slot of this.shockwaves) {
        slot.active = false;
        slot.mesh.visible = false;
      }
    }
  }

  public update(dt: number, elapsed: number, audio: AudioFrameData, palette: PaletteConfig): void {
    if (!this.showRibbons && !this.showEnergyRings && !this.showShockwaves) {
      return;
    }

    const lerpRate = Math.min(1, dt * 3.0);
    this.cPrimary.lerp(this.tmpColor.set(palette.primary), lerpRate);
    this.cSecondary.lerp(this.tmpColor.set(palette.secondary), lerpRate);
    this.cAccent.lerp(this.tmpColor.set(palette.accent), lerpRate);
    this.cHighlight.lerp(this.tmpColor.set(palette.highlight), lerpRate);

    // 1. Update dual 3D waveform ribbons
    if (this.showRibbons) {
    const halfWidthBase = 0.055 + audio.energy * 0.045;
    for (let rIdx = 0; rIdx < this.ribbons.length; rIdx++) {
      const r = this.ribbons[rIdx];
      const waveLen = audio.waveform.length;
      const pos = r.positions;
      const hw = halfWidthBase * (rIdx === 0 ? 1.15 : 0.9);

      for (let i = 0; i <= WAVE_SEGMENTS; i++) {
        const segNorm = (i % WAVE_SEGMENTS) / WAVE_SEGMENTS;
        const wIdx = Math.floor(segNorm * waveLen) % waveLen;
        // Blend ends smoothly so closed ring never shows a seam
        const seamSmooth = Math.sin(segNorm * Math.PI);
        const rawSample = audio.waveform[wIdx] * (0.6 + 0.4 * seamSmooth);

        const angle = segNorm * Math.PI * 2 + elapsed * (rIdx === 0 ? 0.22 : -0.18) + r.phaseShift;
        const radialOffset = rawSample * r.ampScale * (0.45 + audio.bass * 0.85);
        const yWave = rawSample * r.ampScale * 0.95 + Math.sin(angle * 4.0 + elapsed * 2.5) * 0.16;

        const rad = r.baseRadius + radialOffset;
        const x = Math.cos(angle) * rad;
        const z = Math.sin(angle) * rad;

        const base = i * 6;
        pos[base + 0] = x;
        pos[base + 1] = yWave - hw;
        pos[base + 2] = z;
        pos[base + 3] = x;
        pos[base + 4] = yWave + hw;
        pos[base + 5] = z;
      }

      r.geometry.attributes.position.needsUpdate = true;
      r.mat.uniforms.uTime.value = elapsed;
      r.mat.uniforms.uEnergy.value = audio.energy;
      r.mat.uniforms.uBeat.value = audio.beatIntensity;
      if (rIdx === 0) {
        r.mat.uniforms.uColorCore.value.copy(this.cSecondary);
        r.mat.uniforms.uColorEdge.value.copy(this.cPrimary);
      } else {
        r.mat.uniforms.uColorCore.value.copy(this.cHighlight);
        r.mat.uniforms.uColorEdge.value.copy(this.cAccent);
      }
    }
    }

    // 2. Dynamic breathing energy rings
    if (this.showEnergyRings) {
    for (let i = 0; i < this.energyRings.length; i++) {
      const ring = this.energyRings[i];
      const breathe = 1.0 + audio.bass * (0.14 + i * 0.03) + audio.beatIntensity * 0.12;
      ring.mesh.scale.setScalar(breathe);
      ring.mesh.rotation.x += dt * ring.speedX * (0.6 + audio.sectionEnergy * 0.9);
      ring.mesh.rotation.y += dt * ring.speedY * (0.6 + audio.mid * 0.9);

      ring.mat.uniforms.uTime.value = elapsed;
      ring.mat.uniforms.uBass.value = audio.bass;
      ring.mat.uniforms.uBeat.value = audio.beatIntensity;
      if (i === 1) {
        ring.mat.uniforms.uColorA.value.copy(this.cHighlight);
        ring.mat.uniforms.uColorB.value.copy(this.cAccent);
      } else {
        ring.mat.uniforms.uColorA.value.copy(this.cSecondary);
        ring.mat.uniforms.uColorB.value.copy(this.cPrimary);
      }
    }
    }

    // 3. Shockwaves on beat triggers
    if (this.showShockwaves) {
    if (audio.beatTriggered) {
      this.triggerShockwave(audio);
    }

    for (const slot of this.shockwaves) {
      if (!slot.active) continue;
      slot.age += dt;
      const p = slot.age / slot.duration;
      if (p >= 1.0) {
        slot.active = false;
        slot.mesh.visible = false;
        continue;
      }

      const easeOut = 1.0 - Math.pow(1.0 - p, 2.4);
      const maxScale = slot.isFloor ? 19.5 : 13.5;
      slot.mesh.scale.setScalar(1.4 + easeOut * maxScale);
      slot.mat.uniforms.uProgress.value = p;
      slot.mat.uniforms.uAlpha.value = Math.pow(1.0 - p, 1.55) * (0.72 + audio.dropFactor * 0.28);
      slot.mat.uniforms.uColorInner.value.copy(this.cSecondary);
      slot.mat.uniforms.uColorOuter.value.copy(this.cHighlight);
    }
    }
  }

  public dispose(): void {
    for (const r of this.ribbons) {
      r.geometry.dispose();
      r.mat.dispose();
    }
    for (const ring of this.energyRings) {
      ring.mesh.geometry.dispose();
      ring.mat.dispose();
    }
    for (const slot of this.shockwaves) {
      slot.mat.dispose();
    }
    if (this.shockwaves[0]) {
      this.shockwaves[0].mesh.geometry.dispose();
    }
  }
}
