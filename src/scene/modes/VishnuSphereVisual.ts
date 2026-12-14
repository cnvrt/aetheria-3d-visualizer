import * as THREE from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AudioFrameData, PaletteConfig } from '../../types/visualizer';

const MODEL_URL = '/models/lord-vishnu.glb';
const CONTAINMENT_SHOCKWAVE_COUNT = 4;

interface ContainmentWave {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  active: boolean;
  age: number;
  duration: number;
}

export class VishnuSphereVisual {
  private group = new THREE.Group();
  private modelGroup = new THREE.Group();
  private haloGroup = new THREE.Group();
  private outerChakraGroup = new THREE.Group();
  private innerChakraGroup = new THREE.Group();
  private sphereGroup = new THREE.Group();

  private pedestalRing: THREE.Mesh;
  private pedestalMat: THREE.ShaderMaterial;
  private goldMat: THREE.MeshStandardMaterial;
  private haloRingMat: THREE.MeshStandardMaterial;
  private chakraGemMat: THREE.MeshStandardMaterial;
  private coronaMat: THREE.ShaderMaterial;

  private powerSphereMesh: THREE.Mesh;
  private powerSphereMat: THREE.ShaderMaterial;
  private powerAuraMesh: THREE.Mesh;
  private powerAuraMat: THREE.ShaderMaterial;

  private divineKeyLight: THREE.PointLight;
  private cosmicRimLight: THREE.PointLight;

  private waves: ContainmentWave[] = [];
  private nextWaveIdx = 0;

  private pushStrain = 0;
  private pushVelocity = 0;
  private sphereBaseCenter = new THREE.Vector3(1.85, 0.25, 1.95);
  private spherePos = new THREE.Vector3(1.85, 0.25, 1.95);

  private loadStarted = false;
  private disposed = false;
  private onLoadStatus?: (msg: string | null) => void;

  private tmpColor = new THREE.Color();
  private cPrimary = new THREE.Color('#0066ff');
  private cSecondary = new THREE.Color('#00f5ff');
  private cAccent = new THREE.Color('#8b2eff');
  private cHighlight = new THREE.Color('#ff00cc');

  private disposableGeos: THREE.BufferGeometry[] = [];
  private disposableMats: THREE.Material[] = [];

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

    this.goldMat = new THREE.MeshStandardMaterial({
      color: 0xf9c846,
      emissive: 0x523100,
      emissiveIntensity: 0.65,
      metalness: 0.92,
      roughness: 0.16,
    });
    this.haloRingMat = new THREE.MeshStandardMaterial({
      color: 0xffd55e,
      emissive: 0xff9f1a,
      emissiveIntensity: 1.15,
      metalness: 0.88,
      roughness: 0.16,
    });
    this.chakraGemMat = new THREE.MeshStandardMaterial({
      color: 0x00f5ff,
      emissive: 0xff1e78,
      emissiveIntensity: 1.45,
      metalness: 0.55,
      roughness: 0.12,
    });
    this.disposableMats.push(this.goldMat, this.haloRingMat, this.chakraGemMat);

    // 1. Sacred Golden-Cyan Pedestal Ring on Mirror Floor
    const pedGeo = this.trackGeo(new THREE.RingGeometry(2.15, 3.85, 96));
    this.pedestalMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uBass: { value: 0.2 },
        uBeat: { value: 0 },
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
        uniform vec3 uSecondary;
        uniform vec3 uHighlight;
        varying vec3 vPos;
        void main() {
          float r = length(vPos.xy);
          float angle = atan(vPos.y, vPos.x);
          float ring1 = smoothstep(0.08, 0.0, abs(r - 2.35));
          float ring2 = smoothstep(0.07, 0.0, abs(r - 3.65));
          float petals = smoothstep(0.45, 0.95, sin(angle * 16.0 + uTime * 0.8)) * smoothstep(2.4, 3.0, r) * smoothstep(3.6, 3.1, r);
          vec3 gold = vec3(1.0, 0.78, 0.25);
          vec3 col = mix(gold, uSecondary, 0.35 + 0.25 * sin(angle * 4.0 - uTime));
          col = mix(col, uHighlight, uBeat * 0.35);
          float alpha = (ring1 + ring2 * 0.85 + petals * 0.5) * (0.4 + uBass * 0.45 + uBeat * 0.4);
          gl_FragColor = vec4(col * 1.15, clamp(alpha, 0.0, 0.9));
        }
      `,
    });
    this.disposableMats.push(this.pedestalMat);
    this.pedestalRing = new THREE.Mesh(pedGeo, this.pedestalMat);
    this.pedestalRing.rotation.x = -Math.PI / 2;
    this.pedestalRing.position.y = -4.14;
    this.group.add(this.pedestalRing);

    // 2. Upgraded Celestial Sudarshana Chakra (Solar Corona + 36 Swept Blades + Counter-Rotating Yantra)
    this.coronaMat = this.buildSudarshanaChakra();

    // 3. Cosmic Energy Star / Power Orb beside Lord Vishnu
    const { sphereMesh, sphereMat, auraMesh, auraMat } = this.buildPowerSphere();
    this.powerSphereMesh = sphereMesh;
    this.powerSphereMat = sphereMat;
    this.powerAuraMesh = auraMesh;
    this.powerAuraMat = auraMat;
    this.buildContainmentShockwaves();

    // 4. Dedicated Divine Illumination Lights
    this.divineKeyLight = new THREE.PointLight(0xffd27a, 24, 32, 1.4);
    this.divineKeyLight.position.set(4.0, 3.5, 5.5);
    this.group.add(this.divineKeyLight);

    this.cosmicRimLight = new THREE.PointLight(0x00f5ff, 20, 30, 1.4);
    this.cosmicRimLight.position.set(-4.5, 2.5, -3.5);
    this.group.add(this.cosmicRimLight);

    this.group.add(this.modelGroup);
    this.group.add(this.haloGroup);
    this.group.add(this.sphereGroup);
    this.group.visible = false;
    scene.add(this.group);
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.disposableGeos.push(geo);
    return geo;
  }

  private buildSudarshanaChakra(): THREE.ShaderMaterial {
    this.haloGroup.position.set(0, 0.55, -2.05);

    // Layer A: Outer Animated Solar Flame Corona
    const coronaGeo = this.trackGeo(new THREE.RingGeometry(3.45, 5.25, 96));
    const coronaMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uBass: { value: 0.2 },
        uBeat: { value: 0 },
        uDrop: { value: 0.2 },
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
        uniform float uDrop;
        uniform vec3 uSecondary;
        uniform vec3 uHighlight;
        varying vec3 vPos;

        void main() {
          float r = length(vPos.xy);
          float t = clamp((r - 3.45) / 1.8, 0.0, 1.0);
          float angle = atan(vPos.y, vPos.x);

          // Swirling 18-tongue solar flames + 36 micro-sparks
          float swirl = angle - t * 1.15 - uTime * 1.9;
          float flame1 = 0.5 + 0.5 * sin(swirl * 18.0);
          float flame2 = 0.5 + 0.5 * cos(angle * 36.0 + uTime * 3.4 - t * 3.0);
          float flameShape = pow(max(0.0001, flame1), 1.8) * 0.72 + pow(max(0.0001, flame2), 2.4) * 0.28;

          float radialFade = smoothstep(0.0, 0.14, t) * pow(max(0.0001, 1.0 - t), 1.65);
          float coreRim = smoothstep(0.24, 0.0, t);

          vec3 goldCore = vec3(1.0, 0.92, 0.65);
          vec3 amberFlame = vec3(1.0, 0.55, 0.08);
          vec3 outerTip = mix(amberFlame, uHighlight, 0.25 + uDrop * 0.45);
          vec3 col = mix(goldCore, amberFlame, smoothstep(0.05, 0.45, t));
          col = mix(col, outerTip, smoothstep(0.45, 0.95, t));
          col = mix(col, uSecondary, coreRim * 0.22);

          float intensity = (0.48 + uBass * 0.65 + uBeat * 0.75 + uDrop * 0.25);
          float alpha = clamp((radialFade * (0.35 + flameShape * 0.95) + coreRim * 0.45) * intensity, 0.0, 0.92);
          gl_FragColor = vec4(col * (1.05 + uBeat * 0.55), alpha);
        }
      `,
    });
    this.disposableMats.push(coronaMat);
    const coronaMesh = new THREE.Mesh(coronaGeo, coronaMat);
    coronaMesh.position.z = -0.05;
    this.haloGroup.add(coronaMesh);

    // Layer B: Primary Outer Blade Wheel (Double Rims + 36 Swept Curved Blades + 12 Spokes + Gems)
    const outerRim = new THREE.Mesh(
      this.trackGeo(new THREE.TorusGeometry(3.84, 0.115, 16, 84)),
      this.haloRingMat
    );
    this.outerChakraGroup.add(outerRim);

    const midRim = new THREE.Mesh(
      this.trackGeo(new THREE.TorusGeometry(3.38, 0.058, 12, 72)),
      this.goldMat
    );
    this.outerChakraGroup.add(midRim);

    // Sculpted swept crescent blade profile via ExtrudeGeometry
    const bladeShape = new THREE.Shape();
    bladeShape.moveTo(-0.14, 0);
    bladeShape.quadraticCurveTo(0.02, 0.42, 0.26, 0.78);
    bladeShape.quadraticCurveTo(0.02, 0.58, -0.04, 0.34);
    bladeShape.quadraticCurveTo(-0.08, 0.15, -0.14, 0);

    const bladeGeo = this.trackGeo(
      new THREE.ExtrudeGeometry(bladeShape, {
        depth: 0.06,
        bevelEnabled: true,
        bevelThickness: 0.02,
        bevelSize: 0.018,
        bevelSegments: 2,
      })
    );
    bladeGeo.translate(0, 0, -0.03);

    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      const blade = new THREE.Mesh(bladeGeo, this.haloRingMat);
      blade.position.set(Math.cos(a) * 3.86, Math.sin(a) * 3.86, 0);
      blade.rotation.z = a - Math.PI * 0.5;
      this.outerChakraGroup.add(blade);
    }

    const spokeGeo = this.trackGeo(new THREE.CylinderGeometry(0.035, 0.065, 1.32, 8));
    const gemGeo = this.trackGeo(new THREE.OctahedronGeometry(0.09, 0));
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const spoke = new THREE.Mesh(spokeGeo, this.goldMat);
      spoke.position.set(Math.cos(a) * 3.16, Math.sin(a) * 3.16, 0);
      spoke.rotation.z = a - Math.PI * 0.5;
      this.outerChakraGroup.add(spoke);

      const gem = new THREE.Mesh(gemGeo, this.chakraGemMat);
      gem.scale.set(0.9, 0.9, 0.6);
      gem.position.set(Math.cos(a) * 3.84, Math.sin(a) * 3.84, 0.12);
      this.outerChakraGroup.add(gem);
    }
    this.haloGroup.add(this.outerChakraGroup);

    // Layer C: Counter-Rotating Inner Sacred Geometry Yantra Ring (Shatkona Star + Lotus Filigree)
    const innerRim = new THREE.Mesh(
      this.trackGeo(new THREE.TorusGeometry(2.55, 0.055, 12, 64)),
      this.goldMat
    );
    this.innerChakraGroup.add(innerRim);

    const triBarLen = 2.55 * Math.sqrt(3);
    const triBarGeo = this.trackGeo(new THREE.BoxGeometry(triBarLen, 0.055, 0.06));
    const triApothem = 2.55 * 0.5;

    // Twin interlaced equilateral triangles (6-pointed Shatkona star)
    for (let tri = 0; tri < 2; tri++) {
      const offsetRot = tri === 0 ? 0 : Math.PI;
      for (let edge = 0; edge < 3; edge++) {
        const ea = (edge / 3) * Math.PI * 2 + offsetRot;
        const bar = new THREE.Mesh(triBarGeo, this.haloRingMat);
        bar.position.set(Math.cos(ea) * triApothem, Math.sin(ea) * triApothem, 0);
        bar.rotation.z = ea + Math.PI * 0.5;
        this.innerChakraGroup.add(bar);
      }
    }

    const innerPetalGeo = this.trackGeo(new THREE.ConeGeometry(0.11, 0.38, 4));
    innerPetalGeo.scale(1, 1, 0.35);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const petal = new THREE.Mesh(innerPetalGeo, this.goldMat);
      petal.position.set(Math.cos(a) * 2.74, Math.sin(a) * 2.74, 0);
      petal.rotation.z = a - Math.PI * 0.5;
      this.innerChakraGroup.add(petal);
    }

    this.haloGroup.add(this.innerChakraGroup);
    return coronaMat;
  }

  private buildPowerSphere(): {
    sphereMesh: THREE.Mesh;
    sphereMat: THREE.ShaderMaterial;
    auraMesh: THREE.Mesh;
    auraMat: THREE.ShaderMaterial;
  } {
    this.sphereGroup.position.copy(this.sphereBaseCenter);

    const sphereGeo = this.trackGeo(new THREE.IcosahedronGeometry(0.68, 4));
    const sphereMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uStrain: { value: 0 },
        uBass: { value: 0.2 },
        uBeat: { value: 0 },
        uPrimary: { value: this.cPrimary.clone() },
        uSecondary: { value: this.cSecondary.clone() },
        uAccent: { value: this.cAccent.clone() },
        uHighlight: { value: this.cHighlight.clone() },
      },
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uStrain;
        uniform float uBass;
        varying vec3 vNormalView;
        varying vec3 vViewDir;
        varying float vSpike;

        void main() {
          float w1 = sin(normal.x * 5.5 + uTime * 4.6) * cos(normal.y * 5.2 - uTime * 3.9) * sin(normal.z * 5.4 + uTime * 4.2);
          float w2 = cos(normal.x * 11.0 - uTime * 7.5) * sin(normal.y * 10.5 + uTime * 6.8);
          float spike = w1 * (0.06 + uStrain * 0.26 + uBass * 0.12) + w2 * (0.02 + uStrain * 0.12);
          vSpike = spike;

          vec3 pos = position + normal * spike;
          vec4 mv = modelViewMatrix * vec4(pos, 1.0);
          vNormalView = normalize(normalMatrix * normal);
          vViewDir = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uStrain;
        uniform float uBeat;
        uniform vec3 uPrimary;
        uniform vec3 uSecondary;
        uniform vec3 uAccent;
        uniform vec3 uHighlight;
        varying vec3 vNormalView;
        varying vec3 vViewDir;
        varying float vSpike;

        void main() {
          float ndotv = clamp(dot(normalize(vNormalView), normalize(vViewDir)), 0.0, 1.0);
          float fresnel = pow(max(0.0001, 1.0 - ndotv), 1.9);
          float heat = smoothstep(-0.12, 0.3, vSpike);

          vec3 coreCol = mix(uPrimary, uAccent, 0.45);
          vec3 burstCol = mix(uSecondary, uHighlight, clamp(uStrain * 0.8 + heat * 0.4, 0.0, 1.0));
          vec3 col = mix(coreCol * 0.6, burstCol * (0.9 + uStrain * 0.75 + uBeat * 0.45), clamp(fresnel * 1.1 + heat * 0.5, 0.0, 1.0));
          col += vec3(0.9, 0.98, 1.0) * pow(max(0.0001, fresnel), 3.8) * (0.3 + uStrain * 0.5);

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const sphereMesh = new THREE.Mesh(sphereGeo, sphereMat);
    this.sphereGroup.add(sphereMesh);

    const auraGeo = this.trackGeo(new THREE.IcosahedronGeometry(0.9, 2));
    const auraMat = new THREE.ShaderMaterial({
      wireframe: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uStrain: { value: 0 },
        uSecondary: { value: this.cSecondary.clone() },
        uHighlight: { value: this.cHighlight.clone() },
      },
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uStrain;
        varying float vNoise;
        void main() {
          float n = sin(position.x * 4.0 + uTime * 6.0) * cos(position.y * 4.0 - uTime * 5.0);
          vNoise = n;
          vec3 pos = position + normal * (n * (0.05 + uStrain * 0.22));
          gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uStrain;
        uniform vec3 uSecondary;
        uniform vec3 uHighlight;
        varying float vNoise;
        void main() {
          vec3 col = mix(uSecondary, uHighlight, clamp(uStrain * 0.85 + vNoise * 0.3, 0.0, 1.0));
          float alpha = 0.24 + uStrain * 0.52;
          gl_FragColor = vec4(col * (0.85 + uStrain * 0.8), alpha);
        }
      `,
    });
    const auraMesh = new THREE.Mesh(auraGeo, auraMat);
    this.sphereGroup.add(auraMesh);

    this.disposableMats.push(sphereMat, auraMat);
    return { sphereMesh, sphereMat, auraMesh, auraMat };
  }

  private buildContainmentShockwaves(): void {
    const waveGeo = this.trackGeo(new THREE.RingGeometry(0.75, 1.0, 64));
    for (let i = 0; i < CONTAINMENT_SHOCKWAVE_COUNT; i++) {
      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uAlpha: { value: 0 },
          uColorA: { value: this.cSecondary.clone() },
          uColorB: { value: this.cHighlight.clone() },
        },
        vertexShader: /* glsl */ `
          varying vec3 vPos;
          void main() {
            vPos = position;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uAlpha;
          uniform vec3 uColorA;
          uniform vec3 uColorB;
          varying vec3 vPos;
          void main() {
            float t = clamp((length(vPos.xy) - 0.75) / 0.25, 0.0, 1.0);
            float shape = pow(max(0.0001, sin(t * 3.14159265)), 1.35);
            vec3 col = mix(uColorB, uColorA, t);
            gl_FragColor = vec4(col * 1.15, shape * uAlpha);
          }
        `,
      });
      this.disposableMats.push(mat);
      const mesh = new THREE.Mesh(waveGeo, mat);
      mesh.visible = false;
      this.sphereGroup.add(mesh);
      this.waves.push({
        mesh,
        mat,
        active: false,
        age: 0,
        duration: 0.75,
      });
    }
  }

  private startLoading(): void {
    this.loadStarted = true;
    this.onLoadStatus?.('LOADING LORD VISHNU 3D...');

    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);

    loader.load(
      MODEL_URL,
      (gltf) => {
        if (this.disposed) return;

        const root = gltf.scene;
        const box = new THREE.Box3().setFromObject(root);
        const size = new THREE.Vector3();
        box.getSize(size);

        const targetHeight = 6.8;
        const scale = targetHeight / Math.max(0.001, size.y);
        root.scale.setScalar(scale);

        root.updateMatrixWorld(true);
        const scaledBox = new THREE.Box3().setFromObject(root);
        const scaledCenter = new THREE.Vector3();
        scaledBox.getCenter(scaledCenter);

        root.position.x -= scaledCenter.x;
        root.position.z -= scaledCenter.z;
        root.position.y += -4.12 - scaledBox.min.y;

        root.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const mat of mats) {
              if (mat instanceof THREE.MeshStandardMaterial) {
                mat.envMapIntensity = 1.25;
                mat.needsUpdate = true;
              }
            }
          }
        });

        this.modelGroup.add(root);
        this.onLoadStatus?.(null);
      },
      (progress) => {
        if (this.disposed) return;
        if (progress.total > 0) {
          const pct = Math.min(99, Math.round((progress.loaded / progress.total) * 100));
          this.onLoadStatus?.(`LOADING LORD VISHNU 3D... ${pct}%`);
        }
      },
      (err) => {
        if (this.disposed) return;
        const msg = err instanceof Error ? err.message : String(err);
        this.onLoadStatus?.(`Lord Vishnu model failed to load: ${msg}`);
      }
    );
  }

  public isLoaded(): boolean {
    return !this.loadStarted || this.modelGroup.children.length > 0;
  }

  public setVisible(visible: boolean): void {
    this.group.visible = visible;
    if (visible && !this.loadStarted) {
      this.startLoading();
    }
  }

  public update(dt: number, elapsed: number, audio: AudioFrameData, palette: PaletteConfig): void {
    const lerpRate = Math.min(1, dt * 3.0);
    this.cPrimary.lerp(this.tmpColor.set(palette.primary), lerpRate);
    this.cSecondary.lerp(this.tmpColor.set(palette.secondary), lerpRate);
    this.cAccent.lerp(this.tmpColor.set(palette.accent), lerpRate);
    this.cHighlight.lerp(this.tmpColor.set(palette.highlight), lerpRate);

    if (audio.beatTriggered) {
      this.pushVelocity += 2.6 + audio.rawBass * 3.4 + audio.dropFactor * 2.0;
      const slot = this.waves[this.nextWaveIdx];
      this.nextWaveIdx = (this.nextWaveIdx + 1) % CONTAINMENT_SHOCKWAVE_COUNT;
      slot.active = true;
      slot.age = 0;
      slot.mesh.visible = true;
      slot.mesh.rotation.set(
        (Math.random() - 0.5) * 1.2,
        (Math.random() - 0.5) * 1.2,
        0
      );
    }

    const targetRest = audio.bass * 0.4 + audio.subBass * 0.24 + audio.dropFactor * 0.14;
    const accel = (targetRest - this.pushStrain) * 34.0 - this.pushVelocity * 7.2;
    this.pushVelocity += accel * dt;
    this.pushStrain = Math.max(0, Math.min(1.1, this.pushStrain + this.pushVelocity * dt));

    // Gentle divine levitation on the sculpture
    this.modelGroup.position.y = Math.sin(elapsed * 0.95) * 0.08;

    // Cosmic Power Orb pulse beside the raised hand
    const sphereScale = 0.8 + this.pushStrain * 0.42 + audio.subBass * 0.1;
    const tremorAmp = this.pushStrain * 0.05 + audio.beatIntensity * 0.025;
    this.spherePos.set(
      this.sphereBaseCenter.x + Math.sin(elapsed * 26.0) * tremorAmp,
      this.sphereBaseCenter.y + Math.sin(elapsed * 1.4) * 0.14 + Math.cos(elapsed * 22.0) * tremorAmp,
      this.sphereBaseCenter.z
    );
    this.sphereGroup.position.copy(this.spherePos);
    this.powerSphereMesh.scale.setScalar(sphereScale);
    this.powerAuraMesh.scale.setScalar(sphereScale * (1.05 + this.pushStrain * 0.12));
    this.powerAuraMesh.rotation.y += dt * (0.85 + this.pushStrain * 2.0);
    this.powerAuraMesh.rotation.x -= dt * 0.55;

    this.powerSphereMat.uniforms.uTime.value = elapsed;
    this.powerSphereMat.uniforms.uStrain.value = this.pushStrain;
    this.powerSphereMat.uniforms.uBass.value = audio.bass;
    this.powerSphereMat.uniforms.uBeat.value = audio.beatIntensity;
    this.powerSphereMat.uniforms.uPrimary.value.copy(this.cPrimary);
    this.powerSphereMat.uniforms.uSecondary.value.copy(this.cSecondary);
    this.powerSphereMat.uniforms.uAccent.value.copy(this.cAccent);
    this.powerSphereMat.uniforms.uHighlight.value.copy(this.cHighlight);

    this.powerAuraMat.uniforms.uTime.value = elapsed;
    this.powerAuraMat.uniforms.uStrain.value = this.pushStrain;
    this.powerAuraMat.uniforms.uSecondary.value.copy(this.cSecondary);
    this.powerAuraMat.uniforms.uHighlight.value.copy(this.cHighlight);

    // Upgraded Celestial Sudarshana Chakra counter-rotation & solar corona flare
    const spinRate = 0.65 + audio.sectionEnergy * 1.15 + audio.beatIntensity * 0.95;
    this.outerChakraGroup.rotation.z -= dt * spinRate;
    this.innerChakraGroup.rotation.z += dt * spinRate * 1.35;
    this.haloGroup.scale.setScalar(1.0 + audio.bass * 0.09 + audio.beatIntensity * 0.08);
    this.haloRingMat.emissiveIntensity = 0.9 + audio.energy * 0.8 + audio.beatIntensity * 0.95;
    this.chakraGemMat.emissive.copy(this.cHighlight).lerp(this.cSecondary, audio.beatIntensity * 0.5);
    this.chakraGemMat.emissiveIntensity = 1.1 + audio.treble * 1.4 + audio.beatIntensity * 1.2;

    this.coronaMat.uniforms.uTime.value = elapsed;
    this.coronaMat.uniforms.uBass.value = audio.bass;
    this.coronaMat.uniforms.uBeat.value = audio.beatIntensity;
    this.coronaMat.uniforms.uDrop.value = audio.dropFactor;
    this.coronaMat.uniforms.uSecondary.value.copy(this.cSecondary);
    this.coronaMat.uniforms.uHighlight.value.copy(this.cHighlight);

    this.pedestalMat.uniforms.uTime.value = elapsed;
    this.pedestalMat.uniforms.uBass.value = audio.bass;
    this.pedestalMat.uniforms.uBeat.value = audio.beatIntensity;
    this.pedestalMat.uniforms.uSecondary.value.copy(this.cSecondary);
    this.pedestalMat.uniforms.uHighlight.value.copy(this.cHighlight);

    this.divineKeyLight.intensity = 20 + audio.bass * 16 + audio.beatIntensity * 14;
    this.cosmicRimLight.color.copy(this.cSecondary).lerp(this.cHighlight, audio.beatIntensity * 0.4);
    this.cosmicRimLight.intensity = 16 + audio.energy * 18 + audio.beatIntensity * 16;

    for (const slot of this.waves) {
      if (!slot.active) continue;
      slot.age += dt;
      const p = slot.age / slot.duration;
      if (p >= 1.0) {
        slot.active = false;
        slot.mesh.visible = false;
        continue;
      }
      const ease = 1.0 - Math.pow(1.0 - p, 2.2);
      slot.mesh.scale.setScalar(1.1 + ease * 3.4);
      slot.mat.uniforms.uAlpha.value = Math.pow(1.0 - p, 1.5) * 0.75;
      slot.mat.uniforms.uColorA.value.copy(this.cSecondary);
      slot.mat.uniforms.uColorB.value.copy(this.cHighlight);
    }
  }

  public dispose(): void {
    this.disposed = true;
    for (const g of this.disposableGeos) {
      g.dispose();
    }
    for (const m of this.disposableMats) {
      m.dispose();
    }
    this.modelGroup.traverse((obj) => {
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
