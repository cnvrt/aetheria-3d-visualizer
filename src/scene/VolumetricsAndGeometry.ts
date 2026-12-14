import * as THREE from 'three';
import { AudioFrameData, PaletteConfig } from '../types/visualizer';

const BEAM_COUNT = 10;
const CONSTRUCT_COUNT = 32;

interface BeamUnit {
  pivot: THREE.Group;
  mat: THREE.ShaderMaterial;
  baseX: number;
  baseZ: number;
  baseYaw: number;
  phase: number;
  isAccent: boolean;
}

interface FloatingConstruct {
  group: THREE.Group;
  edgeMat: THREE.LineBasicMaterial;
  basePos: THREE.Vector3;
  orbitRadius: number;
  orbitAngle: number;
  orbitSpeed: number;
  rotSpeed: THREE.Vector3;
  phase: number;
  isAccent: boolean;
}

export class VolumetricsAndGeometry {
  private group = new THREE.Group();
  private beams: BeamUnit[] = [];
  private haloMesh: THREE.Mesh;
  private haloMat: THREE.ShaderMaterial;
  private constructs: FloatingConstruct[] = [];
  private sharedBodyMat: THREE.MeshStandardMaterial;

  private cPrimary = new THREE.Color('#0066ff');
  private cSecondary = new THREE.Color('#00f5ff');
  private cAccent = new THREE.Color('#8b2eff');
  private cHighlight = new THREE.Color('#ff00cc');
  private tmpColor = new THREE.Color();
  private showBeams = true;
  private showConstructs = true;

  constructor(scene: THREE.Scene, initialPalette: PaletteConfig) {
    this.cPrimary.set(initialPalette.primary);
    this.cSecondary.set(initialPalette.secondary);
    this.cAccent.set(initialPalette.accent);
    this.cHighlight.set(initialPalette.highlight);

    // 1. Sweeping Volumetric Festival Light Beams
    const beamGeo = new THREE.CylinderGeometry(0.16, 3.85, 36, 24, 1, true);
    // Shift apex to origin (0,0,0) and extend upward along +Y
    beamGeo.translate(0, 18, 0);

    for (let i = 0; i < BEAM_COUNT; i++) {
      const t = i / (BEAM_COUNT - 1);
      const arcAngle = (t - 0.5) * Math.PI * 1.15 - Math.PI * 0.5;
      const dist = 16.5 + (i % 2) * 3.5;
      const bx = Math.cos(arcAngle) * dist;
      const bz = Math.sin(arcAngle) * dist;
      const isAccent = i % 2 === 1;

      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uIntensity: { value: 0.25 },
          uColor: { value: (isAccent ? this.cHighlight : this.cSecondary).clone() },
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
          uniform float uIntensity;
          uniform vec3 uColor;
          varying vec2 vUv;
          varying vec3 vNormalView;
          varying vec3 vViewDir;

          void main() {
            // Soft Fresnel edge fade so cone edges never look polygonal (safe pow > 0)
            float viewEdge = clamp(abs(dot(normalize(vNormalView), normalize(vViewDir))), 0.0001, 1.0);
            float softEdge = pow(viewEdge, 1.9);

            // Axial fade: bright near emitter, fading smoothly into upper sky
            float axial = smoothstep(0.0, 0.08, vUv.y) * pow(max(0.0001, 1.0 - vUv.y), 1.65);

            // Fine drifting volumetric dust filaments inside beam
            float dust = 0.78 + 0.22 * sin(vUv.x * 25.13 + uTime * 0.9) * cos(vUv.y * 12.0 - uTime * 1.4);

            float alpha = softEdge * axial * dust * uIntensity;
            gl_FragColor = vec4(uColor * (0.85 + uIntensity * 0.4), clamp(alpha, 0.0, 0.16));
          }
        `,
      });

      const mesh = new THREE.Mesh(beamGeo, mat);
      mesh.layers.set(1);
      const pivot = new THREE.Group();
      pivot.position.set(bx, -4.15, bz);
      pivot.add(mesh);
      this.group.add(pivot);

      this.beams.push({
        pivot,
        mat,
        baseX: bx,
        baseZ: bz,
        baseYaw: Math.atan2(-bx, -bz),
        phase: i * 0.68,
        isAccent,
      });
    }

    // 2. Central Atmospheric Volumetric Halo
    const haloGeo = new THREE.PlaneGeometry(24, 24);
    this.haloMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uBass: { value: 0.2 },
        uBeat: { value: 0 },
        uColorA: { value: this.cPrimary.clone() },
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
        uniform float uBass;
        uniform float uBeat;
        uniform vec3 uColorA;
        uniform vec3 uColorB;
        varying vec2 vUv;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float d = length(p);
          float glow = exp(-d * d * 3.8) * (0.08 + uBass * 0.1 + uBeat * 0.12);
          vec3 col = mix(uColorA, uColorB, smoothstep(0.0, 0.85, d));
          gl_FragColor = vec4(col * 0.8, glow * smoothstep(1.0, 0.2, d));
        }
      `,
    });
    this.haloMesh = new THREE.Mesh(haloGeo, this.haloMat);
    this.haloMesh.layers.set(1);
    this.haloMesh.position.set(0, 0.3, -1.5);
    this.group.add(this.haloMesh);

    // 3. Floating Obsidian Geometric Constructs (32 layered 3D objects)
    this.sharedBodyMat = new THREE.MeshStandardMaterial({
      color: 0x0b0d1a,
      metalness: 0.92,
      roughness: 0.16,
      envMapIntensity: 1.5,
    });

    const baseGeos = [
      new THREE.OctahedronGeometry(0.65, 0),
      new THREE.IcosahedronGeometry(0.58, 0),
      this.createDiamondMonolithGeometry(),
    ];
    const edgeGeos = baseGeos.map((g) => new THREE.EdgesGeometry(g));

    for (let i = 0; i < CONSTRUCT_COUNT; i++) {
      const shapeIdx = i % 3;
      const bodyMesh = new THREE.Mesh(baseGeos[shapeIdx], this.sharedBodyMat);
      const isAccent = i % 2 === 0;
      const edgeMat = new THREE.LineBasicMaterial({
        color: (isAccent ? this.cSecondary : this.cHighlight).clone().multiplyScalar(1.3),
        transparent: true,
        opacity: 0.65,
        blending: THREE.AdditiveBlending,
      });
      const wireMesh = new THREE.LineSegments(edgeGeos[shapeIdx], edgeMat);
      wireMesh.scale.setScalar(1.015);

      const itemGroup = new THREE.Group();
      itemGroup.add(bodyMesh);
      itemGroup.add(wireMesh);

      const layer = i < 16 ? 0 : 1;
      const orbitRadius = layer === 0 ? 10.5 + (i % 5) * 1.65 : 17.5 + (i % 6) * 1.85;
      const orbitAngle = (i / CONSTRUCT_COUNT) * Math.PI * 2 + (layer * 0.45);
      const baseY = -1.2 + (i % 7) * 1.55 + layer * 1.1;

      const scale = 0.65 + (i % 4) * 0.28;
      itemGroup.scale.setScalar(scale);
      itemGroup.position.set(
        Math.cos(orbitAngle) * orbitRadius,
        baseY,
        Math.sin(orbitAngle) * orbitRadius
      );

      this.group.add(itemGroup);
      this.constructs.push({
        group: itemGroup,
        edgeMat,
        basePos: itemGroup.position.clone(),
        orbitRadius,
        orbitAngle,
        orbitSpeed: (0.04 + (i % 5) * 0.015) * (i % 2 === 0 ? 1 : -1),
        rotSpeed: new THREE.Vector3(
          0.18 + (i % 3) * 0.12,
          0.25 + (i % 4) * 0.1,
          0.12 + (i % 2) * 0.14
        ),
        phase: i * 0.53,
        isAccent,
      });
    }

    scene.add(this.group);
  }

  private createDiamondMonolithGeometry(): THREE.BufferGeometry {
    const geo = new THREE.OctahedronGeometry(0.52, 0);
    geo.scale(0.68, 1.85, 0.68);
    return geo;
  }

  public setStageVisibility(showBeams: boolean, showConstructs: boolean): void {
    this.showBeams = showBeams;
    this.showConstructs = showConstructs;
    for (const b of this.beams) {
      b.pivot.visible = showBeams;
    }
    this.haloMesh.visible = showBeams;
    for (const c of this.constructs) {
      c.group.visible = showConstructs;
    }
  }

  public update(
    dt: number,
    elapsed: number,
    audio: AudioFrameData,
    palette: PaletteConfig,
    camera: THREE.Camera
  ): void {
    const lerpRate = Math.min(1, dt * 3.0);
    this.cPrimary.lerp(this.tmpColor.set(palette.primary), lerpRate);
    this.cSecondary.lerp(this.tmpColor.set(palette.secondary), lerpRate);
    this.cAccent.lerp(this.tmpColor.set(palette.accent), lerpRate);
    this.cHighlight.lerp(this.tmpColor.set(palette.highlight), lerpRate);

    // 1. Volumetric Beams synchronized to BPM, section dropFactor, and beats
    if (this.showBeams) {
    const sweepSpeed = 0.45 + audio.dropFactor * 0.95;
    for (const b of this.beams) {
      const tiltInward = 0.36 + Math.sin(elapsed * sweepSpeed + b.phase) * (0.22 + audio.dropFactor * 0.18);
      const sway = Math.cos(elapsed * sweepSpeed * 0.72 + b.phase) * 0.28;

      b.pivot.rotation.set(0, b.baseYaw + sway, 0);
      // Tilt cone slightly inward toward center stage
      b.pivot.rotateX(tiltInward);

      const intensity =
        0.06 +
        audio.dropFactor * 0.1 +
        audio.mid * 0.08 +
        audio.beatIntensity * 0.09;
      b.mat.uniforms.uTime.value = elapsed;
      b.mat.uniforms.uIntensity.value = intensity;
      b.mat.uniforms.uColor.value.copy(b.isAccent ? this.cHighlight : this.cSecondary).lerp(this.cPrimary, 0.25);
    }

    // 2. Central Halo billboard
    this.haloMesh.quaternion.copy(camera.quaternion);
    this.haloMat.uniforms.uBass.value = audio.bass;
    this.haloMat.uniforms.uBeat.value = audio.beatIntensity;
    this.haloMat.uniforms.uColorA.value.copy(this.cPrimary);
    this.haloMat.uniforms.uColorB.value.copy(this.cHighlight);
    }

    // 3. Floating Obsidian Geometric Constructs
    if (this.showConstructs) {
    for (let i = 0; i < this.constructs.length; i++) {
      const c = this.constructs[i];
      c.orbitAngle += dt * c.orbitSpeed * (0.65 + audio.sectionEnergy * 0.9);
      const floatY = Math.sin(elapsed * 0.9 + c.phase) * (0.55 + audio.mid * 0.65);
      const radialPush = audio.bass * 0.75 + audio.beatIntensity * 0.55;
      const r = c.orbitRadius + radialPush;

      c.group.position.set(
        Math.cos(c.orbitAngle) * r,
        c.basePos.y + floatY,
        Math.sin(c.orbitAngle) * r
      );

      c.group.rotation.x += dt * c.rotSpeed.x * (0.7 + audio.energy);
      c.group.rotation.y += dt * c.rotSpeed.y * (0.7 + audio.energy);
      c.group.rotation.z += dt * c.rotSpeed.z;

      const wavePulse = 0.5 + 0.5 * Math.sin(elapsed * 2.6 - c.phase);
      const col = c.isAccent ? this.cSecondary : this.cHighlight;
      c.edgeMat.color.copy(col).multiplyScalar(1.1 + audio.beatIntensity * 1.15 + wavePulse * 0.45);
      c.edgeMat.opacity = 0.35 + audio.energy * 0.45 + audio.beatIntensity * 0.25;
    }
    }
  }

  public dispose(): void {
    this.sharedBodyMat.dispose();
    this.haloMesh.geometry.dispose();
    this.haloMat.dispose();
    for (const b of this.beams) {
      b.mat.dispose();
    }
    if (this.beams[0]?.pivot.children[0] instanceof THREE.Mesh) {
      this.beams[0].pivot.children[0].geometry.dispose();
    }
    for (const c of this.constructs) {
      c.edgeMat.dispose();
    }
  }
}
