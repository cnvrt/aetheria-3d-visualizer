import * as THREE from 'three';
import { AudioFrameData, PaletteConfig } from '../../types/visualizer';

const BINS_W = 128;

const DISPLACE_GLSL = /* glsl */ `
  uniform sampler2D uSpectrumTex;
  uniform float uTime;
  uniform float uBass;
  uniform float uMid;
  uniform float uTreble;
  uniform float uBeat;

  float sampleDisplace(vec3 dir, out float outFft) {
    float lat = abs(dir.y);
    float lon = abs(atan(dir.z, dir.x)) / 3.14159265;
    float binU = clamp(lat * 0.65 + lon * 0.35, 0.01, 0.99);
    outFft = texture2D(uSpectrumTex, vec2(binU, 0.5)).r;

    float wave1 = sin(dir.x * 4.8 + uTime * 2.4) * cos(dir.y * 4.5 - uTime * 2.0) * sin(dir.z * 4.8 + uTime * 1.8);
    float wave2 = cos(dir.x * 9.0 - uTime * 3.4) * sin(dir.z * 8.6 + uTime * 2.9);

    return outFft * (0.65 + uBass * 1.15 + uBeat * 0.55)
         + wave1 * (0.14 + uMid * 0.42 + uBass * 0.2)
         + wave2 * (0.04 + uTreble * 0.22);
  }
`;

export class MeshSphereVisual {
  private group = new THREE.Group();
  private spectrumBytes = new Uint8Array(BINS_W * 4);
  private spectrumTex: THREE.DataTexture;

  private latticeGeo: THREE.IcosahedronGeometry;
  private coreGeo: THREE.IcosahedronGeometry;
  private outerCageGeo: THREE.EdgesGeometry;

  private coreMesh: THREE.Mesh;
  private coreMat: THREE.ShaderMaterial;
  private latticeMesh: THREE.Mesh;
  private latticeMat: THREE.ShaderMaterial;
  private nodesPoints: THREE.Points;
  private nodesMat: THREE.ShaderMaterial;
  private outerCage: THREE.LineSegments;
  private outerCageMat: THREE.LineBasicMaterial;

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

    this.spectrumTex = new THREE.DataTexture(
      this.spectrumBytes,
      BINS_W,
      1,
      THREE.RGBAFormat,
      THREE.UnsignedByteType
    );
    this.spectrumTex.minFilter = THREE.LinearFilter;
    this.spectrumTex.magFilter = THREE.LinearFilter;
    this.spectrumTex.wrapS = THREE.ClampToEdgeWrapping;
    this.spectrumTex.wrapT = THREE.ClampToEdgeWrapping;
    this.spectrumTex.needsUpdate = true;

    // 1. Inner Dark Translucent Core (gives crisp 3D depth separation between front & back mesh)
    this.coreGeo = new THREE.IcosahedronGeometry(3.38, 4);
    this.coreMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: true,
      uniforms: {
        uSpectrumTex: { value: this.spectrumTex },
        uTime: { value: 0 },
        uBass: { value: 0.2 },
        uMid: { value: 0.2 },
        uTreble: { value: 0.2 },
        uBeat: { value: 0 },
        uPrimary: { value: this.cPrimary.clone() },
        uAccent: { value: this.cAccent.clone() },
      },
      vertexShader: /* glsl */ `
        ${DISPLACE_GLSL}
        varying vec3 vNormalView;
        varying vec3 vViewDir;
        varying float vFft;
        void main() {
          vec3 dir = normalize(position);
          float fft;
          float disp = sampleDisplace(dir, fft);
          vFft = fft;
          vec3 pos = position + dir * disp;
          vec4 mv = modelViewMatrix * vec4(pos, 1.0);
          vNormalView = normalize(normalMatrix * normal);
          vViewDir = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uPrimary;
        uniform vec3 uAccent;
        varying vec3 vNormalView;
        varying vec3 vViewDir;
        varying float vFft;
        void main() {
          float ndotv = clamp(dot(normalize(vNormalView), normalize(vViewDir)), 0.0, 1.0);
          float fresnel = pow(max(0.0001, 1.0 - ndotv), 2.4);
          vec3 col = mix(vec3(0.012, 0.015, 0.035), mix(uPrimary, uAccent, 0.5), fresnel * 0.45 + vFft * 0.12);
          gl_FragColor = vec4(col, 0.72);
        }
      `,
    });
    this.coreMesh = new THREE.Mesh(this.coreGeo, this.coreMat);
    this.group.add(this.coreMesh);

    // 2. Primary Glowing Geodesic Wireframe Lattice (Jaalidaar Mesh)
    this.latticeGeo = new THREE.IcosahedronGeometry(3.46, 4);
    this.latticeMat = new THREE.ShaderMaterial({
      wireframe: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uSpectrumTex: { value: this.spectrumTex },
        uTime: { value: 0 },
        uBass: { value: 0.2 },
        uMid: { value: 0.2 },
        uTreble: { value: 0.2 },
        uBeat: { value: 0 },
        uPrimary: { value: this.cPrimary.clone() },
        uSecondary: { value: this.cSecondary.clone() },
        uAccent: { value: this.cAccent.clone() },
        uHighlight: { value: this.cHighlight.clone() },
      },
      vertexShader: /* glsl */ `
        ${DISPLACE_GLSL}
        varying vec3 vNormalView;
        varying vec3 vViewDir;
        varying float vDisp;
        varying float vFft;
        varying float vLat;
        void main() {
          vec3 dir = normalize(position);
          float fft;
          float disp = sampleDisplace(dir, fft);
          vDisp = disp;
          vFft = fft;
          vLat = dir.y * 0.5 + 0.5;
          vec3 pos = position + dir * disp;
          vec4 mv = modelViewMatrix * vec4(pos, 1.0);
          vNormalView = normalize(normalMatrix * normal);
          vViewDir = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uBeat;
        uniform vec3 uPrimary;
        uniform vec3 uSecondary;
        uniform vec3 uAccent;
        uniform vec3 uHighlight;
        varying vec3 vNormalView;
        varying vec3 vViewDir;
        varying float vDisp;
        varying float vFft;
        varying float vLat;

        void main() {
          float ndotv = clamp(abs(dot(normalize(vNormalView), normalize(vViewDir))), 0.0, 1.0);
          float fresnel = pow(max(0.0001, 1.0 - ndotv), 1.55);
          float crest = clamp(vFft * 1.15 + vDisp * 0.35, 0.0, 1.0);
          float band = fract(vLat + uTime * 0.08);

          vec3 baseCol = mix(uPrimary, uSecondary, smoothstep(0.0, 0.55, band));
          vec3 peakCol = mix(uAccent, uHighlight, smoothstep(0.35, 1.0, crest));
          vec3 neon = mix(baseCol, peakCol, crest * 0.72 + fresnel * 0.35);

          float glow = 0.52 + crest * 0.85 + fresnel * 0.6 + uBeat * 0.45;
          float alpha = clamp(0.38 + fresnel * 0.45 + crest * 0.35, 0.0, 0.92);
          gl_FragColor = vec4(neon * glow, alpha);
        }
      `,
    });
    this.latticeMesh = new THREE.Mesh(this.latticeGeo, this.latticeMat);
    this.group.add(this.latticeMesh);

    // 3. Glowing Vertex Knot Nodes on every lattice intersection
    this.nodesMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uSpectrumTex: { value: this.spectrumTex },
        uTime: { value: 0 },
        uPixelRatio: { value: 1 },
        uBass: { value: 0.2 },
        uMid: { value: 0.2 },
        uTreble: { value: 0.2 },
        uBeat: { value: 0 },
        uSecondary: { value: this.cSecondary.clone() },
        uHighlight: { value: this.cHighlight.clone() },
      },
      vertexShader: /* glsl */ `
        ${DISPLACE_GLSL}
        uniform float uPixelRatio;
        varying float vFft;
        void main() {
          vec3 dir = normalize(position);
          float fft;
          float disp = sampleDisplace(dir, fft);
          vFft = fft;
          vec3 pos = position + dir * disp;
          vec4 mv = modelViewMatrix * vec4(pos, 1.0);
          float dist = max(2.0, -mv.z);
          float pSize = (1.6 + fft * 2.8 + uTreble * 1.4 + uBeat * 1.3);
          gl_PointSize = clamp(pSize * uPixelRatio * (18.0 / dist), 1.5, 11.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uBeat;
        uniform vec3 uSecondary;
        uniform vec3 uHighlight;
        varying float vFft;
        void main() {
          vec2 uv = gl_PointCoord - vec2(0.5);
          float d = length(uv) * 2.0;
          if (d > 1.0) discard;
          float core = exp(-d * d * 8.0);
          vec3 col = mix(uSecondary, uHighlight, clamp(vFft * 1.2, 0.0, 1.0));
          col = mix(col, vec3(1.0), core * 0.4);
          gl_FragColor = vec4(col * (0.9 + vFft * 0.9 + uBeat * 0.5), core * 0.9);
        }
      `,
    });
    this.nodesPoints = new THREE.Points(this.latticeGeo, this.nodesMat);
    this.group.add(this.nodesPoints);

    // 4. Outer Counter-Rotating Geodesic Halo Cage
    this.outerCageGeo = new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(5.15, 2));
    this.outerCageMat = new THREE.LineBasicMaterial({
      color: this.cSecondary.clone(),
      transparent: true,
      opacity: 0.28,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.outerCage = new THREE.LineSegments(this.outerCageGeo, this.outerCageMat);
    this.group.add(this.outerCage);

    this.group.position.y = 0.35;
    this.group.visible = false;
    scene.add(this.group);
  }

  public setVisible(visible: boolean): void {
    this.group.visible = visible;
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

    for (let i = 0; i < BINS_W; i++) {
      const v = Math.min(255, Math.floor(audio.bins[i] * 255));
      const idx = i * 4;
      this.spectrumBytes[idx] = v;
      this.spectrumBytes[idx + 1] = v;
      this.spectrumBytes[idx + 2] = v;
      this.spectrumBytes[idx + 3] = 255;
    }
    this.spectrumTex.needsUpdate = true;

    this.group.rotation.y += dt * (0.2 + audio.sectionEnergy * 0.42);
    this.group.rotation.x = Math.sin(elapsed * 0.42) * 0.16;

    const pulseScale = 1.0 + audio.subBass * 0.1 + audio.beatIntensity * 0.08;
    this.coreMesh.scale.setScalar(pulseScale);
    this.latticeMesh.scale.setScalar(pulseScale);
    this.nodesPoints.scale.setScalar(pulseScale);

    for (const mat of [this.coreMat, this.latticeMat, this.nodesMat]) {
      mat.uniforms.uTime.value = elapsed;
      mat.uniforms.uBass.value = audio.bass;
      mat.uniforms.uMid.value = audio.mid;
      mat.uniforms.uTreble.value = audio.treble;
      mat.uniforms.uBeat.value = audio.beatIntensity;
    }

    this.coreMat.uniforms.uPrimary.value.copy(this.cPrimary);
    this.coreMat.uniforms.uAccent.value.copy(this.cAccent);

    this.latticeMat.uniforms.uPrimary.value.copy(this.cPrimary);
    this.latticeMat.uniforms.uSecondary.value.copy(this.cSecondary);
    this.latticeMat.uniforms.uAccent.value.copy(this.cAccent);
    this.latticeMat.uniforms.uHighlight.value.copy(this.cHighlight);

    this.nodesMat.uniforms.uPixelRatio.value = pixelRatio;
    this.nodesMat.uniforms.uSecondary.value.copy(this.cSecondary);
    this.nodesMat.uniforms.uHighlight.value.copy(this.cHighlight);

    this.outerCage.rotation.y -= dt * (0.34 + audio.mid * 0.45);
    this.outerCage.rotation.z += dt * 0.18;
    this.outerCage.scale.setScalar(1.0 + audio.bass * 0.16 + audio.beatIntensity * 0.12);
    this.outerCageMat.color.copy(this.cSecondary).lerp(this.cHighlight, audio.beatIntensity * 0.45);
    this.outerCageMat.opacity = 0.22 + audio.energy * 0.3 + audio.beatIntensity * 0.2;
  }

  public dispose(): void {
    this.spectrumTex.dispose();
    this.coreGeo.dispose();
    this.coreMat.dispose();
    this.latticeGeo.dispose();
    this.latticeMat.dispose();
    this.nodesMat.dispose();
    this.outerCageGeo.dispose();
    this.outerCageMat.dispose();
  }
}
