import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { AudioFrameData, EffectiveQuality, PaletteConfig } from '../types/visualizer';

const PYLON_COUNT_PER_SIDE = 12;
const TOTAL_PYLONS = PYLON_COUNT_PER_SIDE * 2;

export class EnvironmentStage {
  private scene: THREE.Scene;
  private skyMesh: THREE.Mesh;
  private skyMat: THREE.ShaderMaterial;
  private reflector: Reflector;
  private floorOverlay: THREE.Mesh;
  private floorOverlayMat: THREE.ShaderMaterial;
  private pylonMesh: THREE.InstancedMesh;
  private pylonMat: THREE.ShaderMaterial;
  private envRT: THREE.WebGLRenderTarget;

  private hemiLight: THREE.HemisphereLight;
  private coreLight: THREE.PointLight;
  private upperLight: THREE.PointLight;
  private leftRimLight: THREE.PointLight;
  private rightRimLight: THREE.PointLight;

  private cPrimary = new THREE.Color('#0066ff');
  private cSecondary = new THREE.Color('#00f5ff');
  private cAccent = new THREE.Color('#8b2eff');
  private cHighlight = new THREE.Color('#ff00cc');
  private cFog = new THREE.Color('#020208');
  private cFloor = new THREE.Color('#282c48');
  private tmpColor = new THREE.Color();
  private showFloorMirror = true;
  private currentQuality: EffectiveQuality = 'high';

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer, initialPalette: PaletteConfig) {
    this.scene = scene;
    this.cPrimary.set(initialPalette.primary);
    this.cSecondary.set(initialPalette.secondary);
    this.cAccent.set(initialPalette.accent);
    this.cHighlight.set(initialPalette.highlight);
    this.cFog.set(initialPalette.fog);
    this.cFloor.set(initialPalette.floorTint);

    scene.background = this.cFog.clone();
    scene.fog = new THREE.FogExp2(this.cFog.getHex(), 0.0135);

    // 1. Procedural PMREM environment map for metallic obsidian reflections
    this.envRT = this.createNeonEnvironmentMap(renderer);
    scene.environment = this.envRT.texture;

    // 2. Deep cosmic radial sky dome
    const skyGeo = new THREE.SphereGeometry(98, 32, 24);
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uEnergy: { value: 0.2 },
        uBeat: { value: 0 },
        uPrimary: { value: this.cPrimary.clone() },
        uAccent: { value: this.cAccent.clone() },
        uHighlight: { value: this.cHighlight.clone() },
        uFog: { value: this.cFog.clone() },
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorldDir;
        void main() {
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uEnergy;
        uniform float uBeat;
        uniform vec3 uPrimary;
        uniform vec3 uAccent;
        uniform vec3 uHighlight;
        uniform vec3 uFog;
        varying vec3 vWorldDir;

        void main() {
          float h = clamp(vWorldDir.y * 0.5 + 0.5, 0.0, 1.0);
          float horizon = exp(-abs(vWorldDir.y) * 5.8);
          float wave = sin(vWorldDir.x * 3.5 + uTime * 0.25) * cos(vWorldDir.z * 3.5 - uTime * 0.2);
          vec3 nebula = mix(uPrimary, uAccent, 0.5 + 0.5 * wave);
          nebula = mix(nebula, uHighlight, smoothstep(0.3, 0.9, abs(vWorldDir.x)) * 0.35);

          vec3 col = uFog;
          col += nebula * horizon * (0.08 + uEnergy * 0.16 + uBeat * 0.09);
          col += uPrimary * smoothstep(0.0, 0.5, h) * 0.015;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.skyMesh = new THREE.Mesh(skyGeo, this.skyMat);
    this.skyMesh.layers.set(1);
    scene.add(this.skyMesh);

    // 3. Realistic mirror stage floor (Reflector)
    const floorGeo = new THREE.PlaneGeometry(92, 92);
    this.reflector = new Reflector(floorGeo, {
      clipBias: 0.003,
      textureWidth: 512,
      textureHeight: 512,
      color: 0x3b405e,
      multisample: 0,
    });
    this.reflector.rotation.x = -Math.PI / 2;
    this.reflector.position.y = -4.2;
    scene.add(this.reflector);

    // 4. Glossy wet-floor radial tech grid + edge void fade overlay
    const overlayGeo = new THREE.PlaneGeometry(92, 92);
    this.floorOverlayMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uBass: { value: 0.2 },
        uBeat: { value: 0 },
        uEnergy: { value: 0.2 },
        uPrimary: { value: this.cPrimary.clone() },
        uSecondary: { value: this.cSecondary.clone() },
        uHighlight: { value: this.cHighlight.clone() },
        uFog: { value: this.cFog.clone() },
      },
      vertexShader: /* glsl */ `
        varying vec2 vWorldXZ;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldXZ = wp.xz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uBass;
        uniform float uBeat;
        uniform float uEnergy;
        uniform vec3 uPrimary;
        uniform vec3 uSecondary;
        uniform vec3 uHighlight;
        uniform vec3 uFog;
        varying vec2 vWorldXZ;

        void main() {
          float r = length(vWorldXZ);
          float angle = atan(vWorldXZ.y, vWorldXZ.x);

          // Concentric precision stage rings
          float ringFreq = fract(r * 0.35);
          float ringLine = smoothstep(0.025, 0.0, abs(ringFreq - 0.5)) * smoothstep(28.0, 4.0, r);

          // Radial tech spoke lines (24 sectors)
          float spoke = abs(sin(angle * 12.0));
          float spokeLine = smoothstep(0.992, 0.999, spoke) * smoothstep(3.5, 9.0, r) * smoothstep(30.0, 10.0, r);

          // Traveling bass reflection pulse ripple
          float rippleWave = sin(r * 1.15 - uTime * 3.8);
          float ripple = smoothstep(0.86, 1.0, rippleWave) * (0.12 + uBass * 0.35 + uBeat * 0.4) * smoothstep(26.0, 3.0, r);

          vec3 gridCol = mix(uPrimary, uSecondary, 0.5 + 0.5 * sin(r * 0.2 - uTime));
          gridCol = mix(gridCol, uHighlight, smoothstep(0.4, 1.0, uBeat) * 0.45);

          vec3 glow = gridCol * (ringLine * (0.28 + uEnergy * 0.45) + spokeLine * 0.22 + ripple * 0.42);

          // Dark obsidian glaze in center, smoothly fading to opaque deep black at outer rim
          float edgeFade = smoothstep(14.0, 40.0, r);
          float baseDarkness = mix(0.42, 1.0, edgeFade);

          vec3 finalCol = mix(uFog * 0.6, uFog, edgeFade) + glow * (1.0 - edgeFade * 0.85);
          float alpha = clamp(baseDarkness + length(glow) * 0.35, 0.0, 1.0);
          gl_FragColor = vec4(finalCol, alpha);
        }
      `,
    });
    this.floorOverlay = new THREE.Mesh(overlayGeo, this.floorOverlayMat);
    this.floorOverlay.rotation.x = -Math.PI / 2;
    this.floorOverlay.position.y = -4.185;
    scene.add(this.floorOverlay);

    // 5. Perspective Horizon Stage Light Pylons (24 monoliths)
    const pylonGeo = new THREE.BoxGeometry(0.28, 12.0, 0.55);
    const pylonIndexAttr = new Float32Array(TOTAL_PYLONS);
    const pylonSideAttr = new Float32Array(TOTAL_PYLONS);

    this.pylonMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uMid: { value: 0.2 },
        uBass: { value: 0.2 },
        uBeat: { value: 0 },
        uDrop: { value: 0.2 },
        uPrimary: { value: this.cPrimary.clone() },
        uSecondary: { value: this.cSecondary.clone() },
        uHighlight: { value: this.cHighlight.clone() },
      },
      vertexShader: /* glsl */ `
        attribute float aIndex;
        attribute float aSide;
        varying vec2 vUv;
        varying float vIndex;
        varying float vSide;
        varying vec3 vNormalView;
        void main() {
          vUv = uv;
          vIndex = aIndex;
          vSide = aSide;
          vNormalView = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uMid;
        uniform float uBass;
        uniform float uBeat;
        uniform float uDrop;
        uniform vec3 uPrimary;
        uniform vec3 uSecondary;
        uniform vec3 uHighlight;
        varying vec2 vUv;
        varying float vIndex;
        varying float vSide;
        varying vec3 vNormalView;

        void main() {
          float wave = 0.5 + 0.5 * sin(vIndex * 0.65 - uTime * 3.4);
          float energyMask = smoothstep(0.0, 0.92, 0.3 + uMid * 0.55 + uBass * 0.35 + wave * 0.25);
          float strip = smoothstep(0.45, 0.0, abs(vUv.x - 0.5));
          float verticalFade = smoothstep(0.0, 0.12, vUv.y) * smoothstep(1.0, 0.35, vUv.y);

          vec3 neon = mix(uPrimary, uSecondary, wave);
          neon = mix(neon, uHighlight, step(0.5, fract(vIndex * 0.5)) * (0.25 + uDrop * 0.45));

          float glow = strip * verticalFade * energyMask * (0.55 + uBeat * 0.85 + uDrop * 0.5);
          vec3 baseObsidian = vec3(0.02, 0.025, 0.05) + abs(vNormalView.z) * 0.03 * uPrimary;
          vec3 col = baseObsidian + neon * glow * 1.45;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    this.pylonMesh = new THREE.InstancedMesh(pylonGeo, this.pylonMat, TOTAL_PYLONS);
    const dummy = new THREE.Object3D();
    let idx = 0;
    for (let side = -1; side <= 1; side += 2) {
      for (let i = 0; i < PYLON_COUNT_PER_SIDE; i++) {
        const z = -6.5 - i * 3.5;
        const x = side * (11.5 + i * 0.72);
        const hScale = 0.72 + (i / PYLON_COUNT_PER_SIDE) * 0.75;
        dummy.position.set(x, -4.2 + 6.0 * hScale, z);
        dummy.scale.set(1, hScale, 1);
        dummy.rotation.set(0, side * -0.18, 0);
        dummy.updateMatrix();
        this.pylonMesh.setMatrixAt(idx, dummy.matrix);
        pylonIndexAttr[idx] = i;
        pylonSideAttr[idx] = side;
        idx++;
      }
    }
    pylonGeo.setAttribute('aIndex', new THREE.InstancedBufferAttribute(pylonIndexAttr, 1));
    pylonGeo.setAttribute('aSide', new THREE.InstancedBufferAttribute(pylonSideAttr, 1));
    this.pylonMesh.instanceMatrix.needsUpdate = true;
    scene.add(this.pylonMesh);

    // 6. Physically inspired dynamic stage lights
    this.hemiLight = new THREE.HemisphereLight(0x1f3bff, 0x05030a, 0.45);
    scene.add(this.hemiLight);

    this.coreLight = new THREE.PointLight(this.cSecondary.getHex(), 18, 42, 1.5);
    this.coreLight.position.set(0, 0.2, 0);
    scene.add(this.coreLight);

    this.upperLight = new THREE.PointLight(this.cHighlight.getHex(), 12, 46, 1.6);
    this.upperLight.position.set(0, 7.5, -2);
    scene.add(this.upperLight);

    this.leftRimLight = new THREE.PointLight(this.cPrimary.getHex(), 10, 44, 1.5);
    this.leftRimLight.position.set(-12, 2.5, -4);
    scene.add(this.leftRimLight);

    this.rightRimLight = new THREE.PointLight(this.cAccent.getHex(), 10, 44, 1.5);
    this.rightRimLight.position.set(12, 2.5, -4);
    scene.add(this.rightRimLight);
  }

  private createNeonEnvironmentMap(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();

    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0x03030c);

    const panelGeo = new THREE.PlaneGeometry(14, 6);
    const makePanel = (color: number, intensity: number, pos: [number, number, number], lookAt: [number, number, number]) => {
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(color).multiplyScalar(intensity),
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(panelGeo, mat);
      mesh.position.set(...pos);
      mesh.lookAt(...lookAt);
      envScene.add(mesh);
    };

    makePanel(0x00f5ff, 3.5, [0, 12, -10], [0, 0, 0]);
    makePanel(0xff00cc, 3.2, [-14, 5, 4], [0, 0, 0]);
    makePanel(0x0066ff, 3.4, [14, 5, 4], [0, 0, 0]);
    makePanel(0x8b2eff, 2.8, [0, -8, 10], [0, 0, 0]);

    const rt = pmrem.fromScene(envScene, 0.04);
    pmrem.dispose();
    return rt;
  }

  public setQuality(quality: EffectiveQuality): void {
    this.currentQuality = quality;
    if (quality === 'perf') {
      this.reflector.visible = false;
    } else {
      this.reflector.visible = this.showFloorMirror;
      const size = quality === 'ultra' ? 768 : 512;
      this.reflector.getRenderTarget().setSize(size, size);
    }
  }

  public setStageMode(showFloor: boolean, showPylons: boolean): void {
    this.showFloorMirror = showFloor;
    this.reflector.visible = showFloor && this.currentQuality !== 'perf';
    this.floorOverlay.visible = showFloor;
    this.pylonMesh.visible = showPylons;
  }

  public update(dt: number, elapsed: number, audio: AudioFrameData, palette: PaletteConfig): void {
    const lerpRate = Math.min(1, dt * 3.0);
    this.cPrimary.lerp(this.tmpColor.set(palette.primary), lerpRate);
    this.cSecondary.lerp(this.tmpColor.set(palette.secondary), lerpRate);
    this.cAccent.lerp(this.tmpColor.set(palette.accent), lerpRate);
    this.cHighlight.lerp(this.tmpColor.set(palette.highlight), lerpRate);
    this.cFog.lerp(this.tmpColor.set(palette.fog), lerpRate);
    this.cFloor.lerp(this.tmpColor.set(palette.floorTint), lerpRate);

    (this.scene.background as THREE.Color).copy(this.cFog);
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.copy(this.cFog);
      this.scene.fog.density = 0.0125 + (1 - audio.dropFactor) * 0.0025;
    }

    this.skyMat.uniforms.uTime.value = elapsed;
    this.skyMat.uniforms.uEnergy.value = audio.energy;
    this.skyMat.uniforms.uBeat.value = audio.beatIntensity;
    this.skyMat.uniforms.uPrimary.value.copy(this.cPrimary);
    this.skyMat.uniforms.uAccent.value.copy(this.cAccent);
    this.skyMat.uniforms.uHighlight.value.copy(this.cHighlight);
    this.skyMat.uniforms.uFog.value.copy(this.cFog);

    this.floorOverlayMat.uniforms.uTime.value = elapsed;
    this.floorOverlayMat.uniforms.uBass.value = audio.bass;
    this.floorOverlayMat.uniforms.uBeat.value = audio.beatIntensity;
    this.floorOverlayMat.uniforms.uEnergy.value = audio.energy;
    this.floorOverlayMat.uniforms.uPrimary.value.copy(this.cPrimary);
    this.floorOverlayMat.uniforms.uSecondary.value.copy(this.cSecondary);
    this.floorOverlayMat.uniforms.uHighlight.value.copy(this.cHighlight);
    this.floorOverlayMat.uniforms.uFog.value.copy(this.cFog);

    this.pylonMat.uniforms.uTime.value = elapsed;
    this.pylonMat.uniforms.uMid.value = audio.mid;
    this.pylonMat.uniforms.uBass.value = audio.bass;
    this.pylonMat.uniforms.uBeat.value = audio.beatIntensity;
    this.pylonMat.uniforms.uDrop.value = audio.dropFactor;
    this.pylonMat.uniforms.uPrimary.value.copy(this.cPrimary);
    this.pylonMat.uniforms.uSecondary.value.copy(this.cSecondary);
    this.pylonMat.uniforms.uHighlight.value.copy(this.cHighlight);

    // Reactive point lights
    this.coreLight.color.copy(this.cSecondary).lerp(this.cHighlight, audio.beatIntensity * 0.35);
    this.coreLight.intensity = 14 + audio.bass * 26 + audio.beatIntensity * 22;

    this.upperLight.color.copy(this.cHighlight);
    this.upperLight.intensity = 8 + audio.treble * 18 + audio.dropFactor * 10;

    this.leftRimLight.color.copy(this.cPrimary);
    this.leftRimLight.intensity = 8 + audio.mid * 16;

    this.rightRimLight.color.copy(this.cAccent);
    this.rightRimLight.intensity = 8 + audio.highMid * 16;
  }

  public dispose(): void {
    this.skyMesh.geometry.dispose();
    this.skyMat.dispose();
    this.reflector.geometry.dispose();
    this.reflector.dispose();
    this.floorOverlay.geometry.dispose();
    this.floorOverlayMat.dispose();
    this.pylonMesh.geometry.dispose();
    this.pylonMat.dispose();
    this.envRT.dispose();
  }
}
