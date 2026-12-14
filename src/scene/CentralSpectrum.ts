import * as THREE from 'three';
import { AudioFrameData, PaletteConfig } from '../types/visualizer';

const BAR_COUNT = 128;
const SPECTRUM_RADIUS = 5.45;

export class CentralSpectrum {
  private group = new THREE.Group();

  private coreMesh: THREE.Mesh;
  private coreMat: THREE.ShaderMaterial;
  private cageMesh: THREE.LineSegments;
  private cageMat: THREE.LineBasicMaterial;

  private barsMesh: THREE.InstancedMesh;
  private barsMat: THREE.ShaderMaterial;
  private barHeightAttr: THREE.InstancedBufferAttribute;
  private barEnergyAttr: THREE.InstancedBufferAttribute;

  private capsMesh: THREE.InstancedMesh;
  private capsMat: THREE.ShaderMaterial;
  private capHeights = new Float32Array(BAR_COUNT);
  private capVelocities = new Float32Array(BAR_COUNT);

  private innerHudRing: THREE.Mesh;
  private outerHudRing: THREE.Mesh;
  private innerHudMat: THREE.ShaderMaterial;
  private outerHudMat: THREE.ShaderMaterial;

  private dummy = new THREE.Object3D();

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

    // 1. Singularity Energy Core
    const coreGeo = new THREE.IcosahedronGeometry(1.68, 5);
    this.coreMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uBass: { value: 0.2 },
        uMid: { value: 0.2 },
        uBeat: { value: 0 },
        uPrimary: { value: this.cPrimary.clone() },
        uSecondary: { value: this.cSecondary.clone() },
        uAccent: { value: this.cAccent.clone() },
        uHighlight: { value: this.cHighlight.clone() },
      },
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uBass;
        uniform float uMid;
        uniform float uBeat;
        varying vec3 vNormalView;
        varying vec3 vViewDir;
        varying float vNoise;

        // Compact 3D harmonic plasma displacement
        float plasma(vec3 p) {
          return sin(p.x * 3.1 + uTime * 2.2) * cos(p.y * 3.4 - uTime * 1.9) * sin(p.z * 3.2 + uTime * 1.7)
               + 0.5 * cos(p.x * 6.5 - uTime * 3.1) * sin(p.y * 6.2 + uTime * 2.7);
        }

        void main() {
          float n = plasma(normal);
          vNoise = n;
          float disp = n * (0.09 + uBass * 0.28 + uMid * 0.14 + uBeat * 0.16);
          vec3 displaced = position + normal * disp;
          vec4 mvPos = modelViewMatrix * vec4(displaced, 1.0);
          vNormalView = normalize(normalMatrix * normal);
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uBass;
        uniform float uBeat;
        uniform vec3 uPrimary;
        uniform vec3 uSecondary;
        uniform vec3 uAccent;
        uniform vec3 uHighlight;
        varying vec3 vNormalView;
        varying vec3 vViewDir;
        varying float vNoise;

        void main() {
          float ndotv = clamp(dot(normalize(vNormalView), normalize(vViewDir)), 0.0, 1.0);
          float fresnel = pow(max(0.0001, 1.0 - ndotv), 2.3);
          float vein = smoothstep(0.1, 0.9, vNoise * 0.5 + 0.5);

          vec3 abyss = uAccent * 0.08 + uPrimary * 0.06;
          vec3 plasmaCol = mix(uPrimary, uSecondary, vein);
          plasmaCol = mix(plasmaCol, uHighlight, fresnel * 0.72 + uBeat * 0.25);

          float hdrBoost = 0.95 + uBass * 0.55 + uBeat * 0.55;
          vec3 col = mix(abyss, plasmaCol * hdrBoost, clamp(fresnel * 1.1 + vein * 0.35, 0.0, 1.0));
          col += vec3(0.75, 0.96, 1.0) * pow(max(0.0001, fresnel), 4.2) * (0.35 + uBeat * 0.45);

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.coreMesh = new THREE.Mesh(coreGeo, this.coreMat);
    this.group.add(this.coreMesh);

    // 2. Counter-rotating geodesic energy cage
    const cageEdges = new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(2.38, 1));
    this.cageMat = new THREE.LineBasicMaterial({
      color: this.cSecondary.clone().multiplyScalar(1.4),
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.cageMesh = new THREE.LineSegments(cageEdges, this.cageMat);
    this.group.add(this.cageMesh);

    // 3. 128-Bar 3D Glowing Circular Spectrum (InstancedMesh)
    const barGeo = new THREE.BoxGeometry(0.145, 1.0, 0.34);
    const heightArr = new Float32Array(BAR_COUNT);
    const energyArr = new Float32Array(BAR_COUNT);
    const phaseArr = new Float32Array(BAR_COUNT);
    for (let i = 0; i < BAR_COUNT; i++) {
      phaseArr[i] = i / BAR_COUNT;
      heightArr[i] = 0.4;
      energyArr[i] = 0.2;
      this.capHeights[i] = 0.55;
    }

    this.barHeightAttr = new THREE.InstancedBufferAttribute(heightArr, 1);
    this.barEnergyAttr = new THREE.InstancedBufferAttribute(energyArr, 1);
    barGeo.setAttribute('aHeight', this.barHeightAttr);
    barGeo.setAttribute('aEnergy', this.barEnergyAttr);
    barGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phaseArr, 1));

    this.barsMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uBeat: { value: 0 },
        uDrop: { value: 0.2 },
        uPrimary: { value: this.cPrimary.clone() },
        uSecondary: { value: this.cSecondary.clone() },
        uAccent: { value: this.cAccent.clone() },
        uHighlight: { value: this.cHighlight.clone() },
      },
      vertexShader: /* glsl */ `
        attribute float aHeight;
        attribute float aEnergy;
        attribute float aPhase;
        varying vec2 vUv;
        varying float vLocalY;
        varying float vEnergy;
        varying float vPhase;
        varying vec3 vNormalView;
        varying vec3 vViewDir;

        void main() {
          vUv = uv;
          vLocalY = position.y + 0.5; // [0..1] bottom to top
          vEnergy = aEnergy;
          vPhase = aPhase;

          vec3 pos = position;
          // Subtle tapered prism toward top tip
          float taper = mix(1.0, 0.72, vLocalY);
          pos.x *= taper;
          pos.z *= taper;

          vec4 mvPos = modelViewMatrix * instanceMatrix * vec4(pos, 1.0);
          vNormalView = normalize(normalMatrix * mat3(instanceMatrix) * normal);
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uBeat;
        uniform float uDrop;
        uniform vec3 uPrimary;
        uniform vec3 uSecondary;
        uniform vec3 uAccent;
        uniform vec3 uHighlight;
        varying vec2 vUv;
        varying float vLocalY;
        varying float vEnergy;
        varying float vPhase;
        varying vec3 vNormalView;
        varying vec3 vViewDir;

        void main() {
          float ndotv = clamp(dot(normalize(vNormalView), normalize(vViewDir)), 0.0, 1.0);
          float fresnel = pow(max(0.0001, 1.0 - ndotv), 2.2);

          // 4-stop neon color arc around the crown
          float arc = fract(vPhase * 2.0 + uTime * 0.04);
          vec3 colA = mix(uPrimary, uSecondary, smoothstep(0.0, 0.45, arc));
          vec3 colB = mix(uAccent, uHighlight, smoothstep(0.45, 1.0, arc));
          vec3 neon = mix(colA, colB, smoothstep(0.35, 0.85, arc));

          // Vertical energy gradient: metallic obsidian core -> vivid HDR neon tip
          float coreCenter = abs(vLocalY - 0.5) * 2.0;
          float tipGlow = smoothstep(0.18, 0.98, coreCenter);

          vec3 obsidian = vec3(0.02, 0.025, 0.055) + neon * fresnel * 0.28;
          float hdrStrength = 0.52 + vEnergy * 1.15 + uBeat * 0.38 + uDrop * 0.22;
          vec3 emissiveTip = neon * tipGlow * hdrStrength;

          // Crisp cyan-white ridge highlight along front face
          float ridge = smoothstep(0.35, 0.0, abs(vUv.x - 0.5)) * tipGlow;
          vec3 hotCore = mix(neon, vec3(0.85, 0.98, 1.0), 0.45) * ridge * (0.22 + vEnergy * 0.55);

          vec3 finalCol = obsidian + emissiveTip + hotCore;
          gl_FragColor = vec4(finalCol, 1.0);
        }
      `,
    });

    this.barsMesh = new THREE.InstancedMesh(barGeo, this.barsMat, BAR_COUNT);
    this.group.add(this.barsMesh);

    // 4. Floating Peak Caps above each bar
    const capGeo = new THREE.BoxGeometry(0.155, 0.055, 0.36);
    capGeo.setAttribute('aEnergy', this.barEnergyAttr);
    capGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phaseArr, 1));
    this.capsMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uBeat: { value: 0 },
        uSecondary: { value: this.cSecondary.clone() },
        uHighlight: { value: this.cHighlight.clone() },
      },
      vertexShader: /* glsl */ `
        attribute float aEnergy;
        attribute float aPhase;
        varying float vEnergy;
        varying float vPhase;
        void main() {
          vEnergy = aEnergy;
          vPhase = aPhase;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uBeat;
        uniform vec3 uSecondary;
        uniform vec3 uHighlight;
        varying float vEnergy;
        varying float vPhase;
        void main() {
          float mixVal = 0.5 + 0.5 * sin(vPhase * 6.28318 * 2.0 + uTime * 1.2);
          vec3 col = mix(uSecondary, uHighlight, mixVal);
          col = mix(col, vec3(1.0), 0.25) * (0.85 + vEnergy * 0.85 + uBeat * 0.45);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.capsMesh = new THREE.InstancedMesh(capGeo, this.capsMat, BAR_COUNT);
    this.group.add(this.capsMesh);

    // 5. Precision Segmented HUD Tech Rings
    const innerRingGeo = new THREE.RingGeometry(4.15, 4.55, 96);
    this.innerHudMat = this.createHudRingMaterial(48.0, 1.0);
    this.innerHudRing = new THREE.Mesh(innerRingGeo, this.innerHudMat);
    this.innerHudRing.rotation.x = -Math.PI / 2;
    this.innerHudRing.position.y = -0.35;
    this.group.add(this.innerHudRing);

    const outerRingGeo = new THREE.RingGeometry(6.35, 6.72, 128);
    this.outerHudMat = this.createHudRingMaterial(72.0, -1.0);
    this.outerHudRing = new THREE.Mesh(outerRingGeo, this.outerHudMat);
    this.outerHudRing.rotation.x = -Math.PI / 2;
    this.outerHudRing.position.y = -0.55;
    this.group.add(this.outerHudRing);

    scene.add(this.group);
  }

  private createHudRingMaterial(tickDensity: number, direction: number): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uMid: { value: 0.2 },
        uTreble: { value: 0.2 },
        uBeat: { value: 0 },
        uTickDensity: { value: tickDensity },
        uDir: { value: direction },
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
        uniform float uMid;
        uniform float uTreble;
        uniform float uBeat;
        uniform float uTickDensity;
        uniform float uDir;
        uniform vec3 uPrimary;
        uniform vec3 uSecondary;
        uniform vec3 uHighlight;
        varying vec3 vPos;

        void main() {
          float angle = atan(vPos.y, vPos.x) + uTime * 0.28 * uDir;
          float ticks = smoothstep(0.62, 0.96, sin(angle * uTickDensity));
          float sector = smoothstep(0.1, 0.9, sin(angle * 3.0 + uTime * uDir * 0.6));
          float r = length(vPos.xy);
          float rim = smoothstep(0.18, 0.0, abs(fract(r * 2.5) - 0.5));

          vec3 col = mix(uPrimary, uSecondary, sector);
          col = mix(col, uHighlight, uBeat * 0.45);
          float alpha = (ticks * 0.48 + rim * 0.32 + sector * 0.12) * (0.35 + uMid * 0.55 + uTreble * 0.4 + uBeat * 0.4);
          gl_FragColor = vec4(col * 1.35, clamp(alpha, 0.0, 0.95));
        }
      `,
    });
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

    // Core animation
    const coreScale = 1.0 + audio.subBass * 0.26 + audio.beatIntensity * 0.16;
    this.coreMesh.scale.setScalar(coreScale);
    this.coreMesh.rotation.y += dt * (0.28 + audio.energy * 0.45);
    this.coreMesh.rotation.x = Math.sin(elapsed * 0.45) * 0.22;

    this.coreMat.uniforms.uTime.value = elapsed;
    this.coreMat.uniforms.uBass.value = audio.bass;
    this.coreMat.uniforms.uMid.value = audio.mid;
    this.coreMat.uniforms.uBeat.value = audio.beatIntensity;
    this.coreMat.uniforms.uPrimary.value.copy(this.cPrimary);
    this.coreMat.uniforms.uSecondary.value.copy(this.cSecondary);
    this.coreMat.uniforms.uAccent.value.copy(this.cAccent);
    this.coreMat.uniforms.uHighlight.value.copy(this.cHighlight);

    // Geodesic wireframe cage
    this.cageMesh.scale.setScalar(1.0 + audio.bass * 0.2 + audio.beatIntensity * 0.12);
    this.cageMesh.rotation.y -= dt * (0.42 + audio.mid * 0.55);
    this.cageMesh.rotation.z += dt * 0.22;
    this.cageMat.color.copy(this.cSecondary).lerp(this.cHighlight, audio.beatIntensity * 0.4).multiplyScalar(1.35 + audio.treble * 0.6);
    this.cageMat.opacity = 0.35 + audio.energy * 0.4 + audio.beatIntensity * 0.25;

    // 128-Bar circular spectrum (bilateral mirrored 64 bands for majestic symmetry)
    const heightArray = this.barHeightAttr.array as Float32Array;
    const energyArray = this.barEnergyAttr.array as Float32Array;
    const crownSpin = elapsed * 0.08;
    const radialBreath = SPECTRUM_RADIUS + audio.subBass * 0.28 + audio.beatIntensity * 0.18;

    for (let i = 0; i < BAR_COUNT; i++) {
      // Bilateral mirror mapping: bin 0 at front/back, mids/highs sweeping symmetrically
      const half = BAR_COUNT / 2;
      const mirrorIdx = i < half ? i : BAR_COUNT - 1 - i;
      const binIdx = Math.min(127, mirrorIdx * 2);
      const val = audio.bins[binIdx];

      const barHeight = 0.42 + Math.pow(val, 1.15) * (4.15 + audio.dropFactor * 1.05) + audio.beatIntensity * 0.28;
      heightArray[i] = barHeight;
      energyArray[i] = val;

      const angle = (i / BAR_COUNT) * Math.PI * 2 + crownSpin;
      const x = Math.cos(angle) * radialBreath;
      const z = Math.sin(angle) * radialBreath;

      // Floating vertical architectural positioning (extends mostly upward + subtle downward stem)
      const yOffset = barHeight * 0.22 - 0.35;
      this.dummy.position.set(x, yOffset, z);
      this.dummy.rotation.set(0, -angle + Math.PI / 2, 0);
      this.dummy.scale.set(1, barHeight, 1);
      this.dummy.updateMatrix();
      this.barsMesh.setMatrixAt(i, this.dummy.matrix);

      // Peak cap gravity physics
      const topY = yOffset + barHeight * 0.5 + 0.14;
      if (topY >= this.capHeights[i]) {
        this.capHeights[i] = topY;
        this.capVelocities[i] = 0;
      } else {
        this.capVelocities[i] += dt * 4.8;
        this.capHeights[i] = Math.max(topY, this.capHeights[i] - this.capVelocities[i] * dt);
      }

      this.dummy.position.set(x, this.capHeights[i], z);
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      this.capsMesh.setMatrixAt(i, this.dummy.matrix);
    }

    this.barsMesh.instanceMatrix.needsUpdate = true;
    this.capsMesh.instanceMatrix.needsUpdate = true;
    this.barHeightAttr.needsUpdate = true;
    this.barEnergyAttr.needsUpdate = true;

    this.barsMat.uniforms.uTime.value = elapsed;
    this.barsMat.uniforms.uBeat.value = audio.beatIntensity;
    this.barsMat.uniforms.uDrop.value = audio.dropFactor;
    this.barsMat.uniforms.uPrimary.value.copy(this.cPrimary);
    this.barsMat.uniforms.uSecondary.value.copy(this.cSecondary);
    this.barsMat.uniforms.uAccent.value.copy(this.cAccent);
    this.barsMat.uniforms.uHighlight.value.copy(this.cHighlight);

    this.capsMat.uniforms.uTime.value = elapsed;
    this.capsMat.uniforms.uBeat.value = audio.beatIntensity;
    this.capsMat.uniforms.uSecondary.value.copy(this.cSecondary);
    this.capsMat.uniforms.uHighlight.value.copy(this.cHighlight);

    // Precision HUD rings
    for (const mat of [this.innerHudMat, this.outerHudMat]) {
      mat.uniforms.uTime.value = elapsed;
      mat.uniforms.uMid.value = audio.mid;
      mat.uniforms.uTreble.value = audio.treble;
      mat.uniforms.uBeat.value = audio.beatIntensity;
      mat.uniforms.uPrimary.value.copy(this.cPrimary);
      mat.uniforms.uSecondary.value.copy(this.cSecondary);
      mat.uniforms.uHighlight.value.copy(this.cHighlight);
    }
    this.innerHudRing.scale.setScalar(1.0 + audio.bass * 0.05);
    this.outerHudRing.scale.setScalar(1.0 + audio.mid * 0.06);
  }

  public dispose(): void {
    this.coreMesh.geometry.dispose();
    this.coreMat.dispose();
    this.cageMesh.geometry.dispose();
    this.cageMat.dispose();
    this.barsMesh.geometry.dispose();
    this.barsMat.dispose();
    this.capsMesh.geometry.dispose();
    this.capsMat.dispose();
    this.innerHudRing.geometry.dispose();
    this.innerHudMat.dispose();
    this.outerHudRing.geometry.dispose();
    this.outerHudMat.dispose();
  }
}
