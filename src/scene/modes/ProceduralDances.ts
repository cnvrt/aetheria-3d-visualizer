import * as THREE from 'three';

export const PROC_BPM = 126;
export const BEAT_SEC = 60 / PROC_BPM;

// Global sign knobs (character space: +X = character's left, +Y = up, +Z = facing direction)
const PITCH = 1; // +X rotation = lean/bend forward (spine), arm hanging down -> negative = raise forward
const TWIST = 1;
const ROLL = 1;

const BONE_KEYS = [
  'Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head',
  'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand',
  'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand',
  'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot',
] as const;
type BoneKey = (typeof BONE_KEYS)[number];
type E3 = [number, number, number]; // degrees

interface DancePose {
  bones: Partial<Record<BoneKey, E3>>;
  bendL?: number; // knee bend degrees
  bendR?: number;
  hips?: E3; // offset in leg-length units (x, y, z)
}
interface ProcDanceDef { name: string; beats: number; pose: (b: number) => DancePose; }

const hit = (b: number) => Math.pow(0.5 + 0.5 * Math.cos(2 * Math.PI * b), 2); // 1 on each beat
const wave = (b: number, period: number, phase = 0) => Math.sin((2 * Math.PI * (b + phase)) / period);
const frac = (b: number) => b - Math.floor(b);
const snap = (b: number) => Math.min(1, frac(b) / 0.18); // fast move on beat then hold
const lerp3 = (a: E3 | undefined, c: E3 | undefined, t: number): E3 => {
  const p = a ?? [0, 0, 0];
  const q = c ?? [0, 0, 0];
  return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
};

const ROBOT_POSES: Partial<Record<BoneKey, E3>>[] = [
  { LeftArm: [-90, 0, 0], LeftForeArm: [-90, 0, 0], RightArm: [0, 0, -80], RightForeArm: [-90, 0, 0], Spine1: [0, 20, 0], Head: [0, -25, 0] },
  { RightArm: [-90, 0, 0], RightForeArm: [-90, 0, 0], LeftArm: [0, 0, 80], LeftForeArm: [-90, 0, 0], Spine1: [0, -20, 0], Head: [0, 25, 0] },
  { LeftArm: [0, 0, 85], RightArm: [0, 0, -85], LeftForeArm: [-90, 0, 0], RightForeArm: [-90, 0, 0], Head: [10, 0, 0] },
  { LeftArm: [-60, 0, 20], RightArm: [-60, 0, -20], LeftForeArm: [-60, 0, 0], RightForeArm: [-60, 0, 0], Spine: [10, 0, 0], Head: [-10, 0, 0] },
];

export const PROC_DANCES: ProcDanceDef[] = [
  { name: 'Proc_Bounce', beats: 2, pose: (b) => { const h = hit(b), s = wave(b, 2); return {
      bendL: 8 + 14 * h, bendR: 8 + 14 * h,
      bones: { Hips: [0, 6 * s, 0], Spine: [4 + 4 * h, 0, 0], Spine2: [0, -8 * s, 0], Head: [8 * h, 0, 0],
        LeftArm: [-25 * s, 0, 12], RightArm: [25 * s, 0, -12], LeftForeArm: [-35, 0, 0], RightForeArm: [-35, 0, 0] } }; } },
  { name: 'Proc_ArmPump', beats: 4, pose: (b) => { const h = hit(b), upL = 0.5 + 0.5 * Math.cos(Math.PI * b), upR = 1 - upL; return {
      bendL: 6 + 12 * h, bendR: 6 + 12 * h,
      bones: { Head: [10 * h, 0, 0], Spine1: [0, 0, 6 * (upL - upR)],
        LeftArm: [-(40 + 100 * upL), 0, 25 + 30 * upL], LeftForeArm: [-(90 - 60 * upL), 0, 0],
        RightArm: [-(40 + 100 * upR), 0, -(25 + 30 * upR)], RightForeArm: [-(90 - 60 * upR), 0, 0] } }; } },
  { name: 'Proc_HeadBang', beats: 2, pose: (b) => { const h = hit(b); return {
      bendL: 10 + 12 * h, bendR: 10 + 12 * h,
      bones: { Spine: [8 * h, 0, 0], Spine1: [8 * h, 0, 0], Neck: [10 * h, 0, 0], Head: [18 * h, 0, 0],
        LeftArm: [-10 - 30 * h, 0, 15], RightArm: [-10 - 30 * h, 0, -15], LeftForeArm: [-70, 0, 0], RightForeArm: [-70, 0, 0] } }; } },
  { name: 'Proc_Robot', beats: 4, pose: (b) => { const k = Math.floor(b) % 4, prev = (k + 3) % 4, t = snap(b);
      const bones: Partial<Record<BoneKey, E3>> = {};
      for (const key of BONE_KEYS) { const v = lerp3(ROBOT_POSES[prev][key], ROBOT_POSES[k][key], t); if (v[0] || v[1] || v[2]) bones[key] = v; }
      const h = hit(b); return { bendL: 10 + 6 * h, bendR: 10 + 6 * h, bones }; } },
  { name: 'Proc_Jump', beats: 2, pose: (b) => { const h = hit(b), air = Math.sin(Math.PI * frac(b)); return {
      hips: [0, 0.12 * air, 0], bendL: 4 + 18 * h + 8 * air, bendR: 4 + 18 * h + 8 * air,
      bones: { Head: [-10 * air, 0, 0], LeftArm: [-20, 0, 150 - 25 * h], RightArm: [-20, 0, -(150 - 25 * h)],
        LeftForeArm: [-20, 0, 0], RightForeArm: [-20, 0, 0] } }; } },
  { name: 'Proc_ClapStep', beats: 4, pose: (b) => { const s = wave(b, 4), c = hit(b); return {
      hips: [0.08 * s, 0, 0], bendL: 5 + 16 * Math.max(0, -s), bendR: 5 + 16 * Math.max(0, s),
      bones: { Hips: [0, 10 * s, 5 * s], Spine2: [0, 0, -6 * s], Head: [6 * c, 0, 0],
        LeftArm: [-50, 0, 18 - 26 * c], RightArm: [-50, 0, -(18 - 26 * c)], LeftForeArm: [-70, 0, 0], RightForeArm: [-70, 0, 0] } }; } },
  { name: 'Proc_Shuffle', beats: 2, pose: (b) => { const k = wave(b, 2); return {
      bendL: 8 + 40 * Math.max(0, k), bendR: 8 + 40 * Math.max(0, -k),
      bones: { Spine: [0, 8 * k, 0], LeftArm: [35 * k, 0, 10], RightArm: [-35 * k, 0, -10],
        LeftForeArm: [-70, 0, 0], RightForeArm: [-70, 0, 0] } }; } },
];

const addE = (a: E3 | undefined, d: E3): E3 => { const p = a ?? [0, 0, 0]; return [p[0] + d[0], p[1] + d[1], p[2] + d[2]]; };

export function buildProceduralDanceClips(root: THREE.Object3D, baseClip?: THREE.AnimationClip): THREE.AnimationClip[] {
  const bones = new Map<BoneKey, THREE.Bone>();
  root.traverse((o) => {
    if (!(o as THREE.Bone).isBone) return;
    const key = o.name.replace(/^mixamorig[:_]?/, '') as BoneKey;
    if ((BONE_KEYS as readonly string[]).includes(key) && !bones.has(key)) bones.set(key, o as THREE.Bone);
  });
  const hips = bones.get('Hips');
  if (!hips) return [];

  // Sample base pose from Idle t=0 so dances start from a natural standing pose
  if (baseClip) {
    const tmp = new THREE.AnimationMixer(root);
    tmp.clipAction(baseClip).play();
    tmp.setTime(0);
    tmp.stopAllAction();
    tmp.uncacheRoot(root);
  }
  root.updateMatrixWorld(true);

  const rootInv = root.getWorldQuaternion(new THREE.Quaternion()).invert();
  const baseLocal = new Map<BoneKey, THREE.Quaternion>();
  const baseWorld = new Map<BoneKey, THREE.Quaternion>();
  const baseWorldInv = new Map<BoneKey, THREE.Quaternion>();
  for (const [k, bone] of bones) {
    baseLocal.set(k, bone.quaternion.clone());
    const w = rootInv.clone().multiply(bone.getWorldQuaternion(new THREE.Quaternion()));
    baseWorld.set(k, w);
    baseWorldInv.set(k, w.clone().invert());
  }
  const baseHipsPos = hips.position.clone();

  let legLen = 0.75;
  const up = bones.get('LeftUpLeg'), kn = bones.get('LeftLeg'), ft = bones.get('LeftFoot');
  if (up && kn && ft && hips.parent) {
    const p = (b: THREE.Object3D) => hips.parent!.worldToLocal(b.getWorldPosition(new THREE.Vector3()));
    const d = p(up).distanceTo(p(kn)) + p(kn).distanceTo(p(ft));
    if (d > 1e-3) legLen = d;
  }

  const deg = THREE.MathUtils.degToRad;
  const eul = new THREE.Euler();
  const dq = new THREE.Quaternion();
  const out = new THREE.Quaternion();
  const SAMPLES_PER_BEAT = 16;
  const clips: THREE.AnimationClip[] = [];

  for (const def of PROC_DANCES) {
    const n = def.beats * SAMPLES_PER_BEAT;
    const times: number[] = [];
    const qVals = new Map<BoneKey, number[]>();
    for (const k of bones.keys()) qVals.set(k, []);
    const hVals: number[] = [];

    for (let i = 0; i <= n; i++) {
      const b = (i / SAMPLES_PER_BEAT) % def.beats;
      times.push((i / SAMPLES_PER_BEAT) * BEAT_SEC);
      const pose = def.pose(b);
      const bl = pose.bendL ?? 0, br = pose.bendR ?? 0;
      const bmap: Partial<Record<BoneKey, E3>> = { ...pose.bones };
      bmap.LeftUpLeg = addE(bmap.LeftUpLeg, [-bl, 0, 0]);
      bmap.LeftLeg = addE(bmap.LeftLeg, [2 * bl, 0, 0]);
      bmap.LeftFoot = addE(bmap.LeftFoot, [-bl, 0, 0]);
      bmap.RightUpLeg = addE(bmap.RightUpLeg, [-br, 0, 0]);
      bmap.RightLeg = addE(bmap.RightLeg, [2 * br, 0, 0]);
      bmap.RightFoot = addE(bmap.RightFoot, [-br, 0, 0]);

      for (const k of bones.keys()) {
        const e = bmap[k] ?? [0, 0, 0];
        eul.set(deg(e[0]) * PITCH, deg(e[1]) * TWIST, deg(e[2]) * ROLL, 'XYZ');
        dq.setFromEuler(eul);
        // q_local = baseLocal * (Wb^-1 * D * Wb)  -> delta applied in character space about the joint
        out.copy(baseWorldInv.get(k)!).multiply(dq).multiply(baseWorld.get(k)!);
        out.premultiply(baseLocal.get(k)!).normalize();
        qVals.get(k)!.push(out.x, out.y, out.z, out.w);
      }
      const drop = legLen * (1 - Math.cos(deg(Math.min(bl, br))));
      const ho = pose.hips ?? [0, 0, 0];
      hVals.push(baseHipsPos.x + ho[0] * legLen, baseHipsPos.y + ho[1] * legLen - drop, baseHipsPos.z + ho[2] * legLen);
    }

    const tracks: THREE.KeyframeTrack[] = [];
    for (const [k, bone] of bones) tracks.push(new THREE.QuaternionKeyframeTrack(`${bone.name}.quaternion`, times, qVals.get(k)!));
    tracks.push(new THREE.VectorKeyframeTrack(`${hips.name}.position`, times, hVals));
    clips.push(new THREE.AnimationClip(def.name, def.beats * BEAT_SEC, tracks));
  }
  return clips;
}
