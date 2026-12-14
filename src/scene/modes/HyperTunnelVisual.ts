import * as THREE from 'three';
import { AudioFrameData, PaletteConfig } from '../../types/visualizer';

const RING_COUNT = 28;
const TUNNEL_DEPTH = 96;
const Z_NEAR = 14;
const RAIL_COUNT = 16;

interface WarpRing {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  z: number;
  index: number;
}

export class HyperTunnelVisual {
  private group = new THREE.Group();
  private rings: WarpRing[] = [];
  private railsMesh: THREE.InstancedMesh;
  private railsMat: THREE.ShaderMaterial;
  private beaconMesh: THREE.Mesh;
  private beaconMat: THREE.ShaderMaterial;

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

    // 1. 28 Concentric Audio Warp Rings
    const ringGeo = new THREE.TorusGeometry(6.2, 0.085, 12, 96);
    for (let i = 0; i < RING_COUNT; i++) {
      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uBass: { value: 0.2 },
          uMid: { value: 0.2 },
          uTreble: { value: 0.2 },
          uBeat: { value: 0 },
          uDepthFade: { value: 1 },
          uRingIdx: { value: i / RING_COUNT },
          uPrimary: { value: this.cPrimary.clone() },
          uSecondary: { value: this.cSecondary.clone() },
          uHighlight: { value: this.cHighlight.clone() },
        },
        vertexShader: /* glsl */ `
          uniform float uTime;
          uniform float uBass;
          uniform float uMid;
          uniform float uTreble;
          uniform float uRingIdx;
          varying vec2 vUv;
          varying float vWave;

          void main() {
            vUv = uv;
            float angle = uv.x * 6.2831853;
            float harmonic = sin(angle * 6.0 + uTime * 3.2 + uRingIdx * 12.0) * (0.25 + uMid * 0.95)
                           + cos(angle * 12.0 - uTime * 4.6) * (0.1 + uTreble * 0.55);
            vWave = harmonic;
            vec3 radial = normalize(vec3(position.x, position.y, 0.0));
            vec3 pos = position + radial * (harmonic + uBass * 0.55);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uTime;
          uniform float uBeat;
          uniform float uDepthFade;
          uniform float uRingIdx;
          uniform vec3 uPrimary;
          uniform vec3 uSecondary;
          uniform vec3 uHighlight;
          varying vec2 vUv;
          varying float vWave;

          void main() {
            float pulse = 0.5 + 0.5 * sin(vUv.x * 6.28318 * 4.0 - uTime * 4.0 + uRingIdx * 6.0);
            vec3 col = mix(uPrimary, uSecondary, pulse);
            col = mix(col, uHighlight, smoothstep(0.25, 0.95, abs(vWave)) * 0.7 + uBeat * 0.25);
            float strength = (0.65 + uBeat * 0.75 + pulse * 0.35) * uDepthFade;
            gl_FragColor = vec4(col * strength, clamp(0.85 * uDepthFade, 0.0, 0.92));
          }
        `,
      });
      const mesh = new THREE.Mesh(ringGeo, mat);
      const z = Z_NEAR - (i / RING_COUNT) * TUNNEL_DEPTH;
      mesh.position.z = z;
      this.group.add(mesh);
      this.rings.push({ mesh, mat, z, index: i });
    }

    // 2. 16 Longitudinal Neon Speed Rails
    const railGeo = new THREE.BoxGeometry(0.06, 0.06, TUNNEL_DEPTH);
    const railPhase = new Float32Array(RAIL_COUNT);
    for (let i = 0; i < RAIL_COUNT; i++) {
      railPhase[i] = i / RAIL_COUNT;
    }
    railGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(railPhase, 1));

    this.railsMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uTreble: { value: 0.2 },
        uBeat: { value: 0 },
        uSecondary: { value: this.cSecondary.clone() },
        uHighlight: { value: this.cHighlight.clone() },
      },
      vertexShader: /* glsl */ `
        attribute float aPhase;
        varying vec2 vUv;
        varying float vPhase;
        varying float vZ;
        void main() {
          vUv = uv;
          vPhase = aPhase;
          vec4 wp = instanceMatrix * vec4(position, 1.0);
          vZ = wp.z;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uTreble;
        uniform float uBeat;
        uniform vec3 uSecondary;
        uniform vec3 uHighlight;
        varying vec2 vUv;
        varying float vPhase;
        varying float vZ;
        void main() {
          float streak = pow(max(0.0001, 0.5 + 0.5 * sin(vZ * 0.32 + uTime * 11.0 + vPhase * 12.0)), 4.0);
          float fade = smoothstep(-85.0, -20.0, vZ) * smoothstep(16.0, 2.0, vZ);
          vec3 col = mix(uSecondary, uHighlight, step(0.5, fract(vPhase * 8.0)));
          float glow = (0.18 + streak * (0.75 + uTreble * 1.1 + uBeat * 0.7)) * fade;
          gl_FragColor = vec4(col * glow, clamp(glow, 0.0, 0.85));
        }
      `,
    });

    this.railsMesh = new THREE.InstancedMesh(railGeo, this.railsMat, RAIL_COUNT);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < RAIL_COUNT; i++) {
      const a = (i / RAIL_COUNT) * Math.PI * 2;
      const rad = 7.15;
      dummy.position.set(Math.cos(a) * rad, Math.sin(a) * rad, Z_NEAR - TUNNEL_DEPTH * 0.5);
      dummy.rotation.set(0, 0, a);
      dummy.updateMatrix();
      this.railsMesh.setMatrixAt(i, dummy.matrix);
    }
    this.railsMesh.instanceMatrix.needsUpdate = true;
    this.group.add(this.railsMesh);

    // 3. Distant Singularity Beacon
    const beaconGeo = new THREE.IcosahedronGeometry(3.2, 3);
    this.beaconMat = new THREE.ShaderMaterial({
      uniforms: {
        uBass: { value: 0.2 },
        uBeat: { value: 0 },
        uSecondary: { value: this.cSecondary.clone() },
        uHighlight: { value: this.cHighlight.clone() },
      },
      vertexShader: /* glsl */ `
        varying vec3 vNormalView;
        varying vec3 vViewDir;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vNormalView = normalize(normalMatrix * normal);
          vViewDir = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uBass;
        uniform float uBeat;
        uniform vec3 uSecondary;
        uniform vec3 uHighlight;
        varying vec3 vNormalView;
        varying vec3 vViewDir;
        void main() {
          float ndotv = clamp(dot(normalize(vNormalView), normalize(vViewDir)), 0.0, 1.0);
          float fresnel = pow(max(0.0001, 1.0 - ndotv), 1.8);
          vec3 col = mix(uSecondary, uHighlight, fresnel);
          gl_FragColor = vec4(col * (0.9 + uBass * 0.8 + uBeat * 0.8), 1.0);
        }
      `,
    });
    this.beaconMesh = new THREE.Mesh(beaconGeo, this.beaconMat);
    this.beaconMesh.position.set(0, 0, -76);
    this.group.add(this.beaconMesh);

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

    const speed = 13.0 + audio.sectionEnergy * 22.0 + audio.dropFactor * 14.0 + audio.beatIntensity * 8.0;
    const zMin = Z_NEAR - TUNNEL_DEPTH;

    for (let i = 0; i < RING_COUNT; i++) {
      const r = this.rings[i];
      r.z += dt * speed;
      if (r.z > Z_NEAR) {
        r.z -= TUNNEL_DEPTH;
      }

      const depthNorm = (r.z - zMin) / TUNNEL_DEPTH; // 0 far .. 1 near
      const fade = Math.sin(Math.min(1, Math.max(0, depthNorm)) * Math.PI);
      const swayX = Math.sin(r.z * 0.06 + elapsed * 1.1) * (0.8 + audio.mid * 0.9);
      const swayY = Math.cos(r.z * 0.055 + elapsed * 0.95) * (0.6 + audio.bass * 0.7);

      r.mesh.position.set(swayX, swayY, r.z);
      r.mesh.rotation.z = elapsed * 0.25 * (i % 2 === 0 ? 1 : -1) + i * 0.15;
      r.mesh.scale.setScalar(1.0 + audio.beatIntensity * 0.09);

      r.mat.uniforms.uTime.value = elapsed;
      r.mat.uniforms.uBass.value = audio.bass;
      r.mat.uniforms.uMid.value = audio.mid;
      r.mat.uniforms.uTreble.value = audio.treble;
      r.mat.uniforms.uBeat.value = audio.beatIntensity;
      r.mat.uniforms.uDepthFade.value = fade;
      r.mat.uniforms.uPrimary.value.copy(this.cPrimary);
      r.mat.uniforms.uSecondary.value.copy(this.cSecondary);
      r.mat.uniforms.uHighlight.value.copy(this.cHighlight);
    }

    this.railsMat.uniforms.uTime.value = elapsed;
    this.railsMat.uniforms.uTreble.value = audio.treble;
    this.railsMat.uniforms.uBeat.value = audio.beatIntensity;
    this.railsMat.uniforms.uSecondary.value.copy(this.cSecondary);
    this.railsMat.uniforms.uHighlight.value.copy(this.cHighlight);

    this.beaconMesh.scale.setScalar(1.0 + audio.subBass * 0.35 + audio.beatIntensity * 0.28);
    this.beaconMesh.rotation.y += dt * 0.8;
    this.beaconMat.uniforms.uBass.value = audio.bass;
    this.beaconMat.uniforms.uBeat.value = audio.beatIntensity;
    this.beaconMat.uniforms.uSecondary.value.copy(this.cSecondary);
    this.beaconMat.uniforms.uHighlight.value.copy(this.cHighlight);
  }

  public dispose(): void {
    for (const r of this.rings) {
      r.mat.dispose();
    }
    this.rings[0]?.mesh.geometry.dispose();
    this.railsMesh.geometry.dispose();
    this.railsMat.dispose();
    this.beaconMesh.geometry.dispose();
    this.beaconMat.dispose();
  }
}
