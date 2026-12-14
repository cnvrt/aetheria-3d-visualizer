import * as THREE from 'three';
import { AudioFrameData, EffectiveQuality, PaletteConfig } from '../types/visualizer';

const VORTEX_PARTICLE_COUNT = 22000;
const SPARKLE_STREAK_COUNT = 3200;

export class ParticleSystem {
  private vortexPoints: THREE.Points;
  private vortexMat: THREE.ShaderMaterial;

  private sparkleMesh: THREE.InstancedMesh;
  private sparkleMat: THREE.ShaderMaterial;

  private cPrimary = new THREE.Color('#0066ff');
  private cSecondary = new THREE.Color('#00f5ff');
  private cAccent = new THREE.Color('#8b2eff');
  private cHighlight = new THREE.Color('#ff00cc');
  private tmpColor = new THREE.Color();

  private vortexTime = 0;

  constructor(scene: THREE.Scene, initialPalette: PaletteConfig) {
    this.cPrimary.set(initialPalette.primary);
    this.cSecondary.set(initialPalette.secondary);
    this.cAccent.set(initialPalette.accent);
    this.cHighlight.set(initialPalette.highlight);

    // 1. GPU-Accelerated Primary Neon Vortex Field (22,000 particles)
    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array(VORTEX_PARTICLE_COUNT * 3);
    const orbitRadius = new Float32Array(VORTEX_PARTICLE_COUNT);
    const angle = new Float32Array(VORTEX_PARTICLE_COUNT);
    const height = new Float32Array(VORTEX_PARTICLE_COUNT);
    const speed = new Float32Array(VORTEX_PARTICLE_COUNT);
    const size = new Float32Array(VORTEX_PARTICLE_COUNT);
    const colorIdx = new Float32Array(VORTEX_PARTICLE_COUNT);
    const randomSeed = new Float32Array(VORTEX_PARTICLE_COUNT);

    for (let i = 0; i < VORTEX_PARTICLE_COUNT; i++) {
      // Layered distribution: dense inner orbital halo + deep outer cosmos
      const band = Math.random();
      const r =
        band < 0.48
          ? 4.2 + Math.pow(Math.random(), 1.3) * 10.5
          : 12.0 + Math.random() * 28.0;
      const a = Math.random() * Math.PI * 2;
      const h = (Math.random() - 0.5) * (band < 0.48 ? 7.5 : 18.0) + 1.5;

      orbitRadius[i] = r;
      angle[i] = a;
      height[i] = h;
      speed[i] = (0.14 + Math.random() * 0.35) * (8.0 / (r + 3.0));
      size[i] = 1.4 + Math.pow(Math.random(), 2.2) * 3.8;
      colorIdx[i] = Math.random();
      randomSeed[i] = Math.random() * 100.0;

      positions[i * 3 + 0] = Math.cos(a) * r;
      positions[i * 3 + 1] = h;
      positions[i * 3 + 2] = Math.sin(a) * r;
    }

    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aOrbitRadius', new THREE.BufferAttribute(orbitRadius, 1));
    geo.setAttribute('aAngle', new THREE.BufferAttribute(angle, 1));
    geo.setAttribute('aHeight', new THREE.BufferAttribute(height, 1));
    geo.setAttribute('aSpeed', new THREE.BufferAttribute(speed, 1));
    geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    geo.setAttribute('aColorIdx', new THREE.BufferAttribute(colorIdx, 1));
    geo.setAttribute('aRandom', new THREE.BufferAttribute(randomSeed, 1));

    this.vortexMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uVortexPhase: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
        uBass: { value: 0.2 },
        uMid: { value: 0.2 },
        uTreble: { value: 0.2 },
        uBeat: { value: 0 },
        uEnergy: { value: 0.2 },
        uPrimary: { value: this.cPrimary.clone() },
        uSecondary: { value: this.cSecondary.clone() },
        uAccent: { value: this.cAccent.clone() },
        uHighlight: { value: this.cHighlight.clone() },
      },
      vertexShader: /* glsl */ `
        attribute float aOrbitRadius;
        attribute float aAngle;
        attribute float aHeight;
        attribute float aSpeed;
        attribute float aSize;
        attribute float aColorIdx;
        attribute float aRandom;

        uniform float uTime;
        uniform float uVortexPhase;
        uniform float uPixelRatio;
        uniform float uBass;
        uniform float uMid;
        uniform float uTreble;
        uniform float uBeat;
        uniform float uEnergy;

        varying float vColorIdx;
        varying float vAlpha;
        varying float vSparkle;

        void main() {
          vColorIdx = aColorIdx;

          float theta = aAngle + uVortexPhase * aSpeed;
          // Radial expansion pulse from bass & beats
          float wavePulse = sin(aOrbitRadius * 0.45 - uTime * 3.2) * (0.4 + uBass * 1.45);
          float r = aOrbitRadius + wavePulse + uBeat * 0.85 * (10.0 / (aOrbitRadius + 4.0));

          // Curl-like harmonic turbulence driven by mids
          float curlX = sin(aHeight * 0.45 + uTime * 1.4 + aRandom) * (0.35 + uMid * 1.4);
          float curlY = cos(theta * 3.0 + uTime * 1.6 + aRandom) * (0.3 + uMid * 1.25);
          float curlZ = sin(theta * 2.0 - uTime * 1.2 + aRandom) * (0.35 + uMid * 1.4);

          vec3 pos = vec3(
            cos(theta) * r + curlX,
            max(-3.8, aHeight + curlY),
            sin(theta) * r + curlZ
          );

          vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
          float dist = max(2.0, -mvPosition.z);

          float twinkle = 0.65 + 0.35 * sin(uTime * 5.2 + aRandom * 3.7);
          vSparkle = mix(1.0, twinkle, 0.35 + uTreble * 0.65);

          float pSize = aSize * (0.85 + uTreble * 0.45 + uBeat * 0.35) * vSparkle;
          gl_PointSize = clamp(pSize * uPixelRatio * (32.0 / dist), 1.0, 13.0);
          vAlpha = smoothstep(74.0, 14.0, dist) * (0.14 + uEnergy * 0.22 + uBeat * 0.15);

          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uPrimary;
        uniform vec3 uSecondary;
        uniform vec3 uAccent;
        uniform vec3 uHighlight;
        varying float vColorIdx;
        varying float vAlpha;
        varying float vSparkle;

        void main() {
          vec2 uv = gl_PointCoord - vec2(0.5);
          float d = length(uv) * 2.0;
          if (d > 1.0) discard;

          float core = exp(-d * d * 9.0);
          float halo = pow(max(0.0001, 1.0 - d), 2.4) * 0.36;
          float intensity = core + halo;

          vec3 col = mix(uPrimary, uSecondary, smoothstep(0.0, 0.35, vColorIdx));
          col = mix(col, uAccent, smoothstep(0.35, 0.7, vColorIdx));
          col = mix(col, uHighlight, smoothstep(0.7, 1.0, vColorIdx));
          col = mix(col, vec3(0.95, 0.99, 1.0), core * 0.32);

          gl_FragColor = vec4(col * intensity * (0.72 + vSparkle * 0.28), intensity * vAlpha);
        }
      `,
    });

    this.vortexPoints = new THREE.Points(geo, this.vortexMat);
    this.vortexPoints.layers.set(1);
    scene.add(this.vortexPoints);

    // 2. High-Frequency Sparkling Dust & Light Trails (3,200 instanced streaks)
    const streakGeo = new THREE.PlaneGeometry(0.034, 0.46);
    const sRadius = new Float32Array(SPARKLE_STREAK_COUNT);
    const sAngle = new Float32Array(SPARKLE_STREAK_COUNT);
    const sHeight = new Float32Array(SPARKLE_STREAK_COUNT);
    const sSpeed = new Float32Array(SPARKLE_STREAK_COUNT);
    const sColor = new Float32Array(SPARKLE_STREAK_COUNT);
    const sPhase = new Float32Array(SPARKLE_STREAK_COUNT);

    for (let i = 0; i < SPARKLE_STREAK_COUNT; i++) {
      sRadius[i] = 4.6 + Math.random() * 20.0;
      sAngle[i] = Math.random() * Math.PI * 2;
      sHeight[i] = (Math.random() - 0.35) * 11.5;
      sSpeed[i] = 0.35 + Math.random() * 0.95;
      sColor[i] = Math.random();
      sPhase[i] = Math.random() * 60.0;
    }

    streakGeo.setAttribute('aRadius', new THREE.InstancedBufferAttribute(sRadius, 1));
    streakGeo.setAttribute('aAngle', new THREE.InstancedBufferAttribute(sAngle, 1));
    streakGeo.setAttribute('aHeight', new THREE.InstancedBufferAttribute(sHeight, 1));
    streakGeo.setAttribute('aSpeed', new THREE.InstancedBufferAttribute(sSpeed, 1));
    streakGeo.setAttribute('aColor', new THREE.InstancedBufferAttribute(sColor, 1));
    streakGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(sPhase, 1));

    this.sparkleMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uTreble: { value: 0.2 },
        uHighMid: { value: 0.2 },
        uBeat: { value: 0 },
        uSecondary: { value: this.cSecondary.clone() },
        uHighlight: { value: this.cHighlight.clone() },
      },
      vertexShader: /* glsl */ `
        attribute float aRadius;
        attribute float aAngle;
        attribute float aHeight;
        attribute float aSpeed;
        attribute float aColor;
        attribute float aPhase;

        uniform float uTime;
        uniform float uTreble;
        uniform float uHighMid;
        uniform float uBeat;

        varying vec2 vUv;
        varying float vColor;
        varying float vSpark;

        void main() {
          vUv = uv;
          vColor = aColor;

          float theta = aAngle + uTime * aSpeed * (0.28 + uHighMid * 0.75);
          float r = aRadius + sin(uTime * 1.8 + aPhase) * 0.55;
          float y = max(-3.6, aHeight + cos(uTime * 1.3 + aPhase) * 0.75);

          vec3 center = vec3(cos(theta) * r, y, sin(theta) * r);
          // Tangent direction along orbital motion
          vec3 tangent = normalize(vec3(-sin(theta), 0.18 * sin(aPhase + uTime), cos(theta)));
          vec3 side = normalize(cross(tangent, vec3(0.0, 1.0, 0.0)));

          float lenScale = 0.55 + uTreble * 2.2 + uBeat * 0.9;
          float widthScale = 0.65 + uTreble * 0.7;
          vec3 worldPos = center + side * (position.x * widthScale) + tangent * (position.y * lenScale);

          float flicker = pow(max(0.0001, sin(uTime * 8.5 + aPhase * 5.0)), 3.0);
          vSpark = (0.06 + uTreble * 0.55 + uHighMid * 0.25) * (0.25 + flicker * 0.85);

          gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uSecondary;
        uniform vec3 uHighlight;
        varying vec2 vUv;
        varying float vColor;
        varying float vSpark;

        void main() {
          float dx = abs(vUv.x - 0.5) * 2.0;
          float dy = abs(vUv.y - 0.5) * 2.0;
          float shape = smoothstep(1.0, 0.0, dx) * smoothstep(1.0, 0.0, dy);
          vec3 col = mix(uSecondary, uHighlight, step(0.45, vColor));
          col = mix(col, vec3(1.0), shape * 0.28);
          gl_FragColor = vec4(col * shape * (0.75 + vSpark * 0.95), shape * clamp(vSpark, 0.0, 0.65));
        }
      `,
    });

    this.sparkleMesh = new THREE.InstancedMesh(streakGeo, this.sparkleMat, SPARKLE_STREAK_COUNT);
    const identity = new THREE.Matrix4();
    for (let i = 0; i < SPARKLE_STREAK_COUNT; i++) {
      this.sparkleMesh.setMatrixAt(i, identity);
    }
    this.sparkleMesh.instanceMatrix.needsUpdate = true;
    this.sparkleMesh.frustumCulled = false;
    this.sparkleMesh.layers.set(1);
    scene.add(this.sparkleMesh);
  }

  public setQuality(quality: EffectiveQuality): void {
    const drawCount =
      quality === 'ultra' ? 18000 : quality === 'high' ? 10000 : 5500;
    this.vortexPoints.geometry.setDrawRange(0, drawCount);
    this.sparkleMesh.count =
      quality === 'ultra' ? 2400 : quality === 'high' ? 1400 : 800;
  }

  public update(
    dt: number,
    elapsed: number,
    audio: AudioFrameData,
    palette: PaletteConfig,
    pixelRatio: number
  ): void {
    const lerpRate = Math.min(1, dt * 3.0);
    this.cPrimary.lerp(this.tmpColor.set(palette.primary), lerpRate);
    this.cSecondary.lerp(this.tmpColor.set(palette.secondary), lerpRate);
    this.cAccent.lerp(this.tmpColor.set(palette.accent), lerpRate);
    this.cHighlight.lerp(this.tmpColor.set(palette.highlight), lerpRate);

    this.vortexTime += dt * (0.45 + audio.sectionEnergy * 1.45 + audio.dropFactor * 0.55);

    this.vortexMat.uniforms.uTime.value = elapsed;
    this.vortexMat.uniforms.uVortexPhase.value = this.vortexTime;
    this.vortexMat.uniforms.uPixelRatio.value = pixelRatio;
    this.vortexMat.uniforms.uBass.value = audio.bass;
    this.vortexMat.uniforms.uMid.value = audio.mid;
    this.vortexMat.uniforms.uTreble.value = audio.treble;
    this.vortexMat.uniforms.uBeat.value = audio.beatIntensity;
    this.vortexMat.uniforms.uEnergy.value = audio.energy;
    this.vortexMat.uniforms.uPrimary.value.copy(this.cPrimary);
    this.vortexMat.uniforms.uSecondary.value.copy(this.cSecondary);
    this.vortexMat.uniforms.uAccent.value.copy(this.cAccent);
    this.vortexMat.uniforms.uHighlight.value.copy(this.cHighlight);

    this.sparkleMat.uniforms.uTime.value = elapsed;
    this.sparkleMat.uniforms.uTreble.value = audio.treble;
    this.sparkleMat.uniforms.uHighMid.value = audio.highMid;
    this.sparkleMat.uniforms.uBeat.value = audio.beatIntensity;
    this.sparkleMat.uniforms.uSecondary.value.copy(this.cSecondary);
    this.sparkleMat.uniforms.uHighlight.value.copy(this.cHighlight);
  }

  public dispose(): void {
    this.vortexPoints.geometry.dispose();
    this.vortexMat.dispose();
    this.sparkleMesh.geometry.dispose();
    this.sparkleMat.dispose();
  }
}
