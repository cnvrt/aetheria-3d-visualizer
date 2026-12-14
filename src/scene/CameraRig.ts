import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { AudioFrameData, CameraMode, VisualModeId } from '../types/visualizer';

interface ShotPreset {
  radius: number;
  phi: number;
  orbitSpeed: number;
  targetY: number;
  fov: number;
}

const CINEMATIC_SHOTS: ShotPreset[] = [
  { radius: 16.5, phi: 1.36, orbitSpeed: 0.12, targetY: 0.4, fov: 52 },
  { radius: 21.5, phi: 1.02, orbitSpeed: -0.1, targetY: 0.0, fov: 50 },
  { radius: 11.5, phi: 1.28, orbitSpeed: 0.15, targetY: 0.3, fov: 46 },
  { radius: 24.5, phi: 1.4, orbitSpeed: 0.08, targetY: 0.6, fov: 56 },
  { radius: 14.5, phi: 1.15, orbitSpeed: -0.13, targetY: 0.2, fov: 49 },
];

export class CameraRig {
  public readonly camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private mode: CameraMode = 'cinematic';
  private visualMode: VisualModeId = 'crown';

  private shotIndex = 0;
  private shotTimer = 0;
  private shotDuration = 9.0;
  private userOverrideTimer = 0;

  private spherical = new THREE.Spherical(16.5, 1.36, 0.35);
  private targetVec = new THREE.Vector3(0, 0.4, 0);
  private desiredPos = new THREE.Vector3();
  private desiredTarget = new THREE.Vector3();
  private tmpOffset = new THREE.Vector3();
  private orbitTheta = 0.35;
  private beatRecoil = 0;

  constructor(domElement: HTMLElement, aspect: number) {
    this.camera = new THREE.PerspectiveCamera(52, aspect, 0.1, 180);
    // Enable Layer 1 (particles, sky, volumetrics) for main camera while Reflector only renders Layer 0
    this.camera.layers.enable(1);
    this.camera.position.setFromSpherical(this.spherical);
    this.camera.lookAt(this.targetVec);

    this.controls = new OrbitControls(this.camera, domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.055;
    this.controls.enablePan = false;
    this.controls.minDistance = 6.5;
    this.controls.maxDistance = 38.0;
    this.controls.maxPolarAngle = Math.PI * 0.485;
    this.controls.minPolarAngle = 0.28;
    this.controls.target.copy(this.targetVec);

    this.controls.addEventListener('start', () => {
      if (this.mode === 'cinematic') {
        this.userOverrideTimer = 7.5;
      }
    });
  }

  public setMode(mode: CameraMode): void {
    this.mode = mode;
    if (mode === 'cinematic') {
      this.userOverrideTimer = 0;
      this.tmpOffset.copy(this.camera.position).sub(this.controls.target);
      this.spherical.setFromVector3(this.tmpOffset);
      this.orbitTheta = this.spherical.theta;
    }
  }

  public setVisualMode(visualMode: VisualModeId): void {
    this.visualMode = visualMode;
    this.userOverrideTimer = 0;
    if (visualMode === 'tunnel') {
      this.controls.target.set(0, 0, -30);
    } else if (visualMode === 'cyberwave') {
      this.controls.target.set(0, 1.4, -22);
    } else if (visualMode === 'vishnu' || visualMode === 'mecha' || visualMode === 'dancer') {
      this.shotIndex = 0;
      this.shotTimer = 0;
      this.orbitTheta = 0.25;
      this.controls.target.set(0, -0.7, 0.2);
    } else {
      this.controls.target.set(0, 0.35, 0);
    }
  }

  public getMode(): CameraMode {
    return this.mode;
  }

  public setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  public update(dt: number, elapsed: number, audio: AudioFrameData): void {
    if (this.userOverrideTimer > 0) {
      this.userOverrideTimer = Math.max(0, this.userOverrideTimer - dt);
    }

    if (audio.beatTriggered) {
      this.beatRecoil = Math.min(1.0, this.beatRecoil + 0.55 + audio.dropFactor * 0.35);
    } else {
      this.beatRecoil *= Math.pow(0.84, Math.min(3, dt * 60));
    }

    if (this.mode === 'cinematic' && this.userOverrideTimer <= 0) {
      const damp = 1 - Math.exp(-dt * 2.2);

      if (this.visualMode === 'tunnel') {
        this.desiredPos.set(
          Math.sin(elapsed * 0.7) * 1.1,
          Math.cos(elapsed * 0.55) * 0.85,
          13.2 - this.beatRecoil * 0.8
        );
        this.desiredTarget.set(
          Math.sin(elapsed * 0.45) * 0.9,
          Math.cos(elapsed * 0.4) * 0.6,
          -42
        );
        this.camera.position.lerp(this.desiredPos, damp);
        this.controls.target.lerp(this.desiredTarget, damp);

        const targetFov = 58 + this.beatRecoil * (3.2 + audio.dropFactor * 2.4);
        if (Math.abs(this.camera.fov - targetFov) > 0.02) {
          this.camera.fov += (targetFov - this.camera.fov) * damp;
          this.camera.updateProjectionMatrix();
        }
        this.camera.lookAt(this.controls.target);
        return;
      }

      if (this.visualMode === 'cyberwave') {
        this.desiredPos.set(
          Math.sin(elapsed * 0.32) * 4.5,
          2.1 + Math.sin(elapsed * 0.48) * 0.55 + audio.bass * 0.35,
          14.8 - this.beatRecoil * 0.6
        );
        this.desiredTarget.set(Math.sin(elapsed * 0.25) * 1.6, 1.4, -22);
        this.camera.position.lerp(this.desiredPos, damp);
        this.controls.target.lerp(this.desiredTarget, damp);

        const targetFov = 54 + this.beatRecoil * (2.2 + audio.dropFactor * 1.8);
        if (Math.abs(this.camera.fov - targetFov) > 0.02) {
          this.camera.fov += (targetFov - this.camera.fov) * damp;
          this.camera.updateProjectionMatrix();
        }
        this.camera.lookAt(this.controls.target);
        return;
      }

      // Crown, 3D Sphere, Mesh Sphere, and Cosmic Vishnu choreographed shots
      this.shotTimer += dt * (0.75 + audio.sectionEnergy * 0.65);
      if (this.shotTimer >= this.shotDuration) {
        this.shotTimer = 0;
        this.shotIndex = (this.shotIndex + 1) % CINEMATIC_SHOTS.length;
      }

      if (this.visualMode === 'vishnu' || this.visualMode === 'mecha' || this.visualMode === 'dancer') {
        const charDamp = 1 - Math.exp(-dt * 1.65);
        const cycle = (elapsed * 0.045) % 1.0;
        const isDancer = this.visualMode === 'mecha' || this.visualMode === 'dancer';
        if (cycle < 0.6) {
          // Hero frontal 3/4 sweep framing character + mirror floor reflection
          const swing = Math.sin(elapsed * 0.34) * (isDancer ? 0.65 : 0.45);
          const baseDist = isDancer ? 10.6 : 11.4;
          this.spherical.radius +=
            (baseDist - audio.dropFactor * 0.9 - this.beatRecoil * 0.45 - this.spherical.radius) *
            charDamp;
          this.spherical.phi += (1.36 - this.spherical.phi) * charDamp;
          this.spherical.theta += (swing - this.spherical.theta) * charDamp;
          this.targetVec.set(0, isDancer ? -0.95 : -0.6, 0.2);
        } else {
          // Majestic 360° festival stage orbit
          this.orbitTheta += dt * (isDancer ? 0.48 : 0.36);
          const orbitDist = isDancer ? 11.4 : 12.2;
          this.spherical.radius += (orbitDist - this.beatRecoil * 0.4 - this.spherical.radius) * charDamp;
          this.spherical.phi += (1.28 - this.spherical.phi) * charDamp;
          this.spherical.theta = this.orbitTheta;
          this.targetVec.set(0, isDancer ? -0.85 : -0.45, 0);
        }
        this.controls.target.lerp(this.targetVec, charDamp);
        this.desiredPos.setFromSpherical(this.spherical).add(this.controls.target);
        this.desiredPos.y = Math.max(-3.0, this.desiredPos.y);
        this.camera.position.copy(this.desiredPos);

        const targetFov = 50 + this.beatRecoil * (1.8 + audio.dropFactor * 1.4);
        if (Math.abs(this.camera.fov - targetFov) > 0.02) {
          this.camera.fov += (targetFov - this.camera.fov) * charDamp;
          this.camera.updateProjectionMatrix();
        }
        this.camera.lookAt(this.controls.target);
        return;
      }

      const shot = CINEMATIC_SHOTS[this.shotIndex];
      const shotDamp = 1 - Math.exp(-dt * 1.45);
      const speedMult =
        audio.section === 'drop'
          ? 1.35
          : audio.section === 'breakdown'
            ? 0.65
            : 0.95;
      this.orbitTheta += dt * shot.orbitSpeed * speedMult;

      const baseRadius =
        this.visualMode === 'mesh-sphere'
          ? shot.radius * 0.86
          : shot.radius;
      const targetRadius = baseRadius - audio.dropFactor * 1.4 - this.beatRecoil * 0.6;
      const targetPhi = shot.phi + Math.sin(elapsed * 0.35) * 0.06;

      this.spherical.radius += (targetRadius - this.spherical.radius) * shotDamp;
      this.spherical.phi += (targetPhi - this.spherical.phi) * shotDamp;
      this.spherical.theta = this.orbitTheta;

      this.targetVec.set(0, this.targetVec.y + (shot.targetY - this.targetVec.y) * shotDamp, 0);
      this.controls.target.copy(this.targetVec);

      this.desiredPos.setFromSpherical(this.spherical).add(this.controls.target);
      this.desiredPos.y = Math.max(-3.2, this.desiredPos.y);

      const shakeAmp = this.beatRecoil * (0.035 + audio.dropFactor * 0.08);
      if (shakeAmp > 0.002) {
        this.desiredPos.x += Math.sin(elapsed * 43.0) * shakeAmp;
        this.desiredPos.y += Math.cos(elapsed * 37.0) * shakeAmp * 0.7;
      }

      this.camera.position.copy(this.desiredPos);

      const targetFov = shot.fov + this.beatRecoil * (1.8 + audio.dropFactor * 1.6);
      if (Math.abs(this.camera.fov - targetFov) > 0.02) {
        this.camera.fov += (targetFov - this.camera.fov) * shotDamp;
        this.camera.updateProjectionMatrix();
      }
      this.camera.lookAt(this.controls.target);
    } else {
      this.controls.update();
      if (this.camera.position.y < -3.2) {
        this.camera.position.y = -3.2;
      }
    }
  }

  public dispose(): void {
    this.controls.dispose();
  }
}
