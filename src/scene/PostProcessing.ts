import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { AudioFrameData, EffectiveQuality } from '../types/visualizer';

const CinematicLensShader = {
  uniforms: {
    tDiffuse: { value: null },
    uResolution: { value: new THREE.Vector2(1920, 1080) },
    uTime: { value: 0 },
    uChromatic: { value: 0.0014 },
    uBlurAmount: { value: 0.002 },
    uVignette: { value: 0.42 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    uniform float uTime;
    uniform float uChromatic;
    uniform float uBlurAmount;
    uniform float uVignette;
    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec2 centered = vUv - 0.5;
      float dist = length(centered);
      vec2 dir = dist > 0.0001 ? centered / dist : vec2(0.0);

      vec3 accum = max(vec3(0.0), texture2D(tDiffuse, vUv).rgb);

      // Fast 4-tap optical peripheral bokeh DoF (skipped in perf mode or center region)
      if (uBlurAmount > 0.0002 && dist > 0.28) {
        float coc = smoothstep(0.28, 0.76, dist) * uBlurAmount;
        vec2 aspectCorrection = vec2(uResolution.y / max(1.0, uResolution.x), 1.0) * coc;
        vec3 bokeh =
          max(vec3(0.0), texture2D(tDiffuse, clamp(vUv + vec2(0.707, 0.707) * aspectCorrection, 0.001, 0.999)).rgb) +
          max(vec3(0.0), texture2D(tDiffuse, clamp(vUv + vec2(-0.707, 0.707) * aspectCorrection, 0.001, 0.999)).rgb) +
          max(vec3(0.0), texture2D(tDiffuse, clamp(vUv + vec2(0.707, -0.707) * aspectCorrection, 0.001, 0.999)).rgb) +
          max(vec3(0.0), texture2D(tDiffuse, clamp(vUv + vec2(-0.707, -0.707) * aspectCorrection, 0.001, 0.999)).rgb);
        accum = mix(accum, bokeh * 0.25, smoothstep(0.28, 0.72, dist) * 0.75);
      }

      // Subtle beat-reactive radial chromatic aberration (safe pow > 0)
      float ca = uChromatic * pow(max(dist, 0.0001), 1.6);
      if (ca > 0.0001) {
        float r = max(0.0, texture2D(tDiffuse, clamp(vUv + dir * ca, 0.001, 0.999)).r);
        float b = max(0.0, texture2D(tDiffuse, clamp(vUv - dir * ca, 0.001, 0.999)).b);
        accum.r = mix(accum.r, r, 0.65);
        accum.b = mix(accum.b, b, 0.65);
      }

      float vig = 1.0 - smoothstep(0.32, 0.92, dist) * uVignette;
      float grain = (hash12(vUv * uResolution + fract(uTime) * 100.0) - 0.5) * 0.007;
      accum = clamp(accum * vig + grain, vec3(0.0), vec3(12.0));

      gl_FragColor = vec4(accum, 1.0);
    }
  `,
};

export class PostProcessing {
  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;
  private lensPass: ShaderPass;
  private outputPass: OutputPass;

  private fxIntensity = 1.0;
  private bokehScale = 1.0;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    width: number,
    height: number,
    pixelRatio: number
  ) {
    this.composer = new EffectComposer(renderer);
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);

    const renderPass = new RenderPass(scene, camera);
    this.composer.addPass(renderPass);

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width * pixelRatio, height * pixelRatio),
      0.42,
      0.48,
      0.72
    );
    this.composer.addPass(this.bloomPass);

    this.lensPass = new ShaderPass(CinematicLensShader);
    this.lensPass.uniforms.uResolution.value.set(width * pixelRatio, height * pixelRatio);
    this.composer.addPass(this.lensPass);

    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);
  }

  public setFxIntensity(value: number): void {
    this.fxIntensity = Math.max(0.2, Math.min(1.8, value));
  }

  public setQuality(quality: EffectiveQuality): void {
    this.bokehScale = quality === 'perf' ? 0.0 : 1.0;
  }

  public setSize(width: number, height: number, pixelRatio: number): void {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
    this.lensPass.uniforms.uResolution.value.set(width * pixelRatio, height * pixelRatio);
  }

  public render(elapsed: number, audio: AudioFrameData): void {
    this.bloomPass.strength =
      (0.34 + audio.energy * 0.16 + audio.beatIntensity * 0.22) * this.fxIntensity;
    this.bloomPass.radius = 0.44 + audio.dropFactor * 0.12;

    this.lensPass.uniforms.uTime.value = elapsed;
    this.lensPass.uniforms.uChromatic.value =
      (0.0009 + audio.beatIntensity * 0.002 + audio.dropFactor * 0.0006) * this.fxIntensity;
    this.lensPass.uniforms.uBlurAmount.value = 0.002 * this.fxIntensity * this.bokehScale;

    this.composer.render();
  }

  public dispose(): void {
    this.bloomPass.dispose();
    this.lensPass.dispose();
    this.outputPass.dispose();
    this.composer.dispose();
  }
}
