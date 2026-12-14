import * as THREE from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AudioFrameData, MusicSection, PaletteConfig } from '../../types/visualizer';
import { BEAT_SEC, buildProceduralDanceClips, PROC_BPM } from './ProceduralDances';

const MODEL_URL = '/models/mecha-warrior.glb';

export const MECHA_CURATED_ANIMS = [
  'Proc_Bounce',
  'Proc_ArmPump',
  'Proc_HeadBang',
  'Proc_Robot',
  'Proc_Jump',
  'Proc_ClapStep',
  'Proc_Shuffle',
  'Boom_Dance',
  'All_Night_Dance',
  'You_Groove',
] as const;

export class MechaWarriorVisual {
  private group = new THREE.Group();
  private modelRoot = new THREE.Group();

  private pedestalRing: THREE.Mesh;
  private pedestalMat: THREE.ShaderMaterial;
  private backHalo: THREE.Mesh;
  private backHaloMat: THREE.ShaderMaterial;

  private keyLight: THREE.PointLight;
  private rimLight: THREE.PointLight;

  private mixer: THREE.AnimationMixer | null = null;
  private actions = new Map<string, THREE.AnimationAction>();
  private currentAction: THREE.AnimationAction | null = null;
  private currentClipName = '';
  private selectedAnimMode = 'auto';
  private static readonly AUTO_SETS: Record<MusicSection, string[]> = {
    standby: ['Idle'],
    intro: ['You_Groove', 'Proc_Bounce', 'Proc_ClapStep'],
    buildup: ['Proc_Bounce', 'Proc_ClapStep', 'Proc_Robot', 'Proc_Shuffle'],
    drop: ['Boom_Dance', 'Proc_ArmPump', 'Proc_Jump', 'All_Night_Dance', 'Proc_HeadBang', 'Proc_Shuffle'],
    breakdown: ['Proc_Robot', 'You_Groove'],
  };
  private autoSection: MusicSection | null = null;
  private autoIndex = 0;
  private beatsInClip = 0;

  private loadStarted = false;
  private loaded = false;
  private disposed = false;
  private onLoadStatus?: (msg: string | null) => void;

  private cPrimary = new THREE.Color('#0066ff');
  private cSecondary = new THREE.Color('#00f5ff');
  private cAccent = new THREE.Color('#8b2eff');
  private cHighlight = new THREE.Color('#ff00cc');
  private tmpColor = new THREE.Color();

  constructor(
    scene: THREE.Scene,
    initialPalette: PaletteConfig,
    onLoadStatus?: (msg: string | null) => void
  ) {
    this.onLoadStatus = onLoadStatus;
    this.cPrimary.set(initialPalette.primary);
    this.cSecondary.set(initialPalette.secondary);
    this.cAccent.set(initialPalette.accent);
    this.cHighlight.set(initialPalette.highlight);

    // 1. Glowing Stage Pedestal Ring under Mecha feet
    const pedGeo = new THREE.RingGeometry(1.7, 3.35, 96);
    this.pedestalMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uBass: { value: 0.2 },
        uBeat: { value: 0 },
        uPrimary: { value: this.cPrimary.clone() },
        uSecondary: { value: this.cSecondary.clone() },
        uHighlight: { value: this.cHighlight.clone() },
      },
      vertexShader: /* glsl */ `
        varying vec3 vPos;
        void main() {
          vPos = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uBass;
        uniform float uBeat;
        uniform vec3 uPrimary;
        uniform vec3 uSecondary;
        uniform vec3 uHighlight;
        varying vec3 vPos;

        void main() {
          float r = length(vPos.xy);
          float angle = atan(vPos.y, vPos.x);
          float ring1 = smoothstep(0.08, 0.0, abs(r - 1.85));
          float ring2 = smoothstep(0.07, 0.0, abs(r - 3.15));
          float ticks = smoothstep(0.65, 0.96, sin(angle * 36.0 - uTime * 1.4)) * smoothstep(2.0, 2.5, r) * smoothstep(3.05, 2.6, r);
          vec3 col = mix(uPrimary, uSecondary, 0.5 + 0.5 * sin(angle * 3.0 + uTime * 2.0));
          col = mix(col, uHighlight, uBeat * 0.45);
          float alpha = (ring1 + ring2 * 0.85 + ticks * 0.55) * (0.45 + uBass * 0.5 + uBeat * 0.45);
          gl_FragColor = vec4(col * 1.25, clamp(alpha, 0.0, 0.92));
        }
      `,
    });
    this.pedestalRing = new THREE.Mesh(pedGeo, this.pedestalMat);
    this.pedestalRing.rotation.x = -Math.PI / 2;
    this.pedestalRing.position.y = -4.14;
    this.group.add(this.pedestalRing);

    // 2. Neon Stage Halo Ring behind Mecha
    const haloGeo = new THREE.TorusGeometry(3.25, 0.058, 16, 128);
    this.backHaloMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uMid: { value: 0.2 },
        uBeat: { value: 0 },
        uColorA: { value: this.cSecondary.clone() },
        uColorB: { value: this.cHighlight.clone() },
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
        uniform float uMid;
        uniform float uBeat;
        uniform vec3 uColorA;
        uniform vec3 uColorB;
        varying vec2 vUv;
        void main() {
          float pulse = pow(max(0.0001, 0.5 + 0.5 * sin(vUv.x * 6.28318 * 6.0 - uTime * 4.5)), 2.0);
          vec3 col = mix(uColorA, uColorB, pulse);
          float strength = 0.58 + uMid * 0.75 + uBeat * 0.75;
          gl_FragColor = vec4(col * strength, 0.35 + pulse * 0.5);
        }
      `,
    });
    this.backHalo = new THREE.Mesh(haloGeo, this.backHaloMat);
    this.backHalo.position.set(0, -0.75, -1.75);
    this.group.add(this.backHalo);

    // 3. Dedicated 3-point hero stage lights for metallic armor highlights
    this.keyLight = new THREE.PointLight(0x00f5ff, 20, 26, 1.4);
    this.keyLight.position.set(4.5, 2.2, 5.5);
    this.group.add(this.keyLight);

    this.rimLight = new THREE.PointLight(0xff00cc, 22, 26, 1.4);
    this.rimLight.position.set(-4.5, 2.8, -3.5);
    this.group.add(this.rimLight);

    this.group.add(this.modelRoot);
    this.group.visible = false;
    scene.add(this.group);
  }

  public isLoaded(): boolean {
    return !this.loadStarted || this.loaded;
  }

  public setVisible(visible: boolean): void {
    this.group.visible = visible;
    if (visible && !this.loadStarted) {
      this.startLoading();
    }
  }

  public setAnimationMode(mode: string): void {
    this.selectedAnimMode = mode;
    if (this.loaded && mode !== 'auto') {
      this.playClip(mode, 0.38);
    }
  }

  public getAnimationNames(): string[] {
    return Array.from(this.actions.keys());
  }

  private startLoading(): void {
    this.loadStarted = true;
    this.onLoadStatus?.('LOADING MECHA WARRIOR...');

    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);

    loader.load(
      MODEL_URL,
      (gltf) => {
        if (this.disposed) return;

        const root = gltf.scene;
        // Compute bounding box & normalize height to ~5.75 units seated at y = -4.16
        const box = new THREE.Box3().setFromObject(root);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);

        const targetHeight = 5.75;
        const scale = targetHeight / Math.max(0.001, size.y);
        root.scale.setScalar(scale);

        // Recompute scaled bounds to seat feet cleanly on floor
        root.updateMatrixWorld(true);
        const scaledBox = new THREE.Box3().setFromObject(root);
        const scaledCenter = new THREE.Vector3();
        scaledBox.getCenter(scaledCenter);

        root.position.x -= scaledCenter.x;
        root.position.z -= scaledCenter.z;
        root.position.y += -4.16 - scaledBox.min.y;

        root.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.frustumCulled = false;
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const mat of mats) {
              if (mat instanceof THREE.MeshStandardMaterial) {
                mat.envMapIntensity = 1.45;
                mat.needsUpdate = true;
              }
            }
          }
        });

        this.modelRoot.add(root);

        const KEEP = new Set(['Boom_Dance', 'All_Night_Dance', 'You_Groove', 'Idle']);
        const idleClip = gltf.animations.find((c) => c.name === 'Idle');
        const procClips = buildProceduralDanceClips(root, idleClip);
        this.mixer = new THREE.AnimationMixer(root);
        for (const clip of [...gltf.animations.filter((c) => KEEP.has(c.name)), ...procClips]) {
          this.actions.set(clip.name, this.mixer.clipAction(clip));
        }

        this.loaded = true;
        this.onLoadStatus?.(null);

        if (this.selectedAnimMode !== 'auto') {
          this.playClip(this.selectedAnimMode, 0.2);
        } else {
          this.playClip('Idle', 0.2);
        }
      },
      (progress) => {
        if (this.disposed) return;
        if (progress.total > 0) {
          const pct = Math.min(99, Math.round((progress.loaded / progress.total) * 100));
          this.onLoadStatus?.(`LOADING MECHA WARRIOR... ${pct}%`);
        }
      },
      (err) => {
        if (this.disposed) return;
        const msg = err instanceof Error ? err.message : String(err);
        this.onLoadStatus?.(`Mecha Warrior failed to load: ${msg}`);
      }
    );
  }

  private playClip(name: string, fadeSeconds = 0.45): void {
    if (name === this.currentClipName) return;
    const next = this.actions.get(name) ?? this.actions.values().next().value;
    if (!next) return;

    next.reset();
    next.setEffectiveTimeScale(1);
    next.setEffectiveWeight(1);
    next.play();

    if (this.currentAction && this.currentAction !== next) {
      this.currentAction.crossFadeTo(next, fadeSeconds, true);
    }
    this.currentAction = next;
    this.currentClipName = name;
  }

  public update(dt: number, elapsed: number, audio: AudioFrameData, palette: PaletteConfig): void {
    const lerpRate = Math.min(1, dt * 3.0);
    this.cPrimary.lerp(this.tmpColor.set(palette.primary), lerpRate);
    this.cSecondary.lerp(this.tmpColor.set(palette.secondary), lerpRate);
    this.cAccent.lerp(this.tmpColor.set(palette.accent), lerpRate);
    this.cHighlight.lerp(this.tmpColor.set(palette.highlight), lerpRate);

    if (this.loaded && this.mixer) {
      if (this.selectedAnimMode === 'auto') {
        const set = MechaWarriorVisual.AUTO_SETS[audio.section].filter((n) => this.actions.has(n));
        if (set.length > 0) {
          if (audio.section !== this.autoSection) {
            this.autoSection = audio.section;
            this.autoIndex = 0;
            this.beatsInClip = 0;
            this.playClip(set[0], 0.45);
          } else if (audio.beatTriggered) {
            this.beatsInClip++;
            const limit = this.currentClipName.startsWith('Proc_') ? 8 : 16;
            if (this.beatsInClip >= limit) {
              this.autoIndex = (this.autoIndex + 1) % set.length;
              this.beatsInClip = 0;
              this.playClip(set[this.autoIndex], 0.35);
            }
          }
        }
      } else if (this.currentClipName !== this.selectedAnimMode && this.actions.has(this.selectedAnimMode)) {
        this.playClip(this.selectedAnimMode, 0.35);
      }

      const isProc = this.currentClipName.startsWith('Proc_');
      const targetSpeed = audio.isStandby ? 0.65
        : isProc ? THREE.MathUtils.clamp(audio.bpm / PROC_BPM, 0.6, 1.6)
        : (audio.bpm / 126) * (0.86 + audio.energy * 0.38);
      this.mixer.timeScale += (targetSpeed - this.mixer.timeScale) * Math.min(1, dt * 4.0);
      if (isProc && audio.beatTriggered && this.currentAction) {
        const beatPos = this.currentAction.time / BEAT_SEC;
        this.currentAction.time += (Math.round(beatPos) - beatPos) * 0.5 * BEAT_SEC;
      }
      this.mixer.update(dt);
    }

    this.pedestalMat.uniforms.uTime.value = elapsed;
    this.pedestalMat.uniforms.uBass.value = audio.bass;
    this.pedestalMat.uniforms.uBeat.value = audio.beatIntensity;
    this.pedestalMat.uniforms.uPrimary.value.copy(this.cPrimary);
    this.pedestalMat.uniforms.uSecondary.value.copy(this.cSecondary);
    this.pedestalMat.uniforms.uHighlight.value.copy(this.cHighlight);

    this.backHalo.rotation.z += dt * (0.3 + audio.sectionEnergy * 0.7);
    this.backHalo.scale.setScalar(1.0 + audio.bass * 0.1 + audio.beatIntensity * 0.08);
    this.backHaloMat.uniforms.uTime.value = elapsed;
    this.backHaloMat.uniforms.uMid.value = audio.mid;
    this.backHaloMat.uniforms.uBeat.value = audio.beatIntensity;
    this.backHaloMat.uniforms.uColorA.value.copy(this.cSecondary);
    this.backHaloMat.uniforms.uColorB.value.copy(this.cHighlight);

    this.keyLight.color.copy(this.cSecondary);
    this.keyLight.intensity = 16 + audio.bass * 18 + audio.beatIntensity * 14;
    this.rimLight.color.copy(this.cHighlight);
    this.rimLight.intensity = 18 + audio.treble * 20 + audio.beatIntensity * 16;
  }

  public dispose(): void {
    this.disposed = true;
    this.mixer?.stopAllAction();
    this.pedestalRing.geometry.dispose();
    this.pedestalMat.dispose();
    this.backHalo.geometry.dispose();
    this.backHaloMat.dispose();
    this.modelRoot.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          m.dispose();
        }
      }
    });
  }
}
