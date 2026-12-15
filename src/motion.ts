import {
  type AnimationAction,
  AnimationClip,
  AnimationMixer,
  Bone,
  type Object3D,
  Quaternion,
  Vector3,
} from "three";
import { CURL_TURN_SPEED, smoothMotion } from "./stick";
import { angleDifference, clamp, type Player } from "./types";

// Match the slope of each branch across a band on either side of the limit.
export const easeMinimum = (
  value: number,
  minimum: number,
  blend: number,
): number =>
  value >= minimum + blend
    ? value
    : minimum + Math.max(0, value - minimum + blend) ** 2 / (4 * blend);

export type SwimMotion = {
  mixer: AnimationMixer;
  actions: Map<string, AnimationAction>;
  clipPose: { bone: Bone; rotation: Quaternion }[];
  headRest?: Vector3;
  time: number | undefined;
  yaw: number | undefined;
  turn: number;
  reverseCurl: number;
  tailTurn: number;
  speed: number;
  acceleration: number;
  pitch: number;
  bank: number;
  phase: number;
  effort: number;
  weights: Record<string, number>;
};

export const createSwimMotion = (
  model: Object3D,
  clips: AnimationClip[],
): SwimMotion => {
  const mixer = new AnimationMixer(model);
  const clipPose: SwimMotion["clipPose"] = [];
  const rest = new Map<string, number[]>();
  if (clips.length)
    model.traverse((bone): void => {
      if (!(bone instanceof Bone)) return;
      clipPose.push({ bone, rotation: bone.quaternion.clone() });
      rest.set(`${bone.name}.position`, bone.position.toArray());
      rest.set(`${bone.name}.scale`, bone.scale.toArray());
    });
  return {
    mixer,
    clipPose,
    headRest: model.getObjectByName("head")?.position.clone(),
    actions: new Map(
      clips.map((clip): [string, AnimationAction] => {
        // Blender samples every transform, including stationary bone origins and unit scales.
        const tracks = clip.tracks.filter((track): boolean => {
          const value = rest.get(track.name);
          return (
            !value ||
            track.values.some((v, i) => Math.abs(v - value[i % 3]) > 1e-6)
          );
        });
        const action = mixer.clipAction(
          new AnimationClip(clip.name, clip.duration, tracks, clip.blendMode),
        );
        action.setEffectiveWeight(clip.name === "Float" ? 1 : 0).play();
        return [clip.name, action];
      }),
    ),
    time: undefined,
    yaw: undefined,
    turn: 0,
    reverseCurl: 0,
    tailTurn: 0,
    speed: 0,
    acceleration: 0,
    pitch: 0,
    bank: 0,
    phase: 0,
    effort: 0,
    weights: {},
  };
};

const turnAxis = new Vector3(0, 0, 1);
const pitchAxis = new Vector3(1, 0, 0);
const offset = new Quaternion();
const syncedActions = new Set([
  "Swim",
  "Sprint",
  "SwimUp",
  "SwimDown",
  "BankLeft",
  "BankRight",
]);
const tailBones = ["tail01", "tail02", "tail03", "tail04", "tail05"];
const tuftBones = ["tuftL", "tuftR"];
const bend = (
  bones: Map<string, Bone>,
  name: string,
  axis: Vector3,
  angle: number,
): void => {
  bones.get(name)?.quaternion.multiply(offset.setFromAxisAngle(axis, angle));
};

export const updateSwimMotion = (
  motion: SwimMotion,
  bones: Map<string, Bone>,
  player: Player,
  time: number,
): void => {
  const elapsed = time - (motion.time ?? time - 1 / 60);
  const dt = Math.max(0, elapsed);
  if (motion.time === undefined || elapsed < 0)
    motion.phase = (player.kickPhase / (Math.PI * 2)) % 1;
  const speed = player.velocity.length();
  // Swimmers outside the camera skip posing. Re-entry must not replay an old turn or stop.
  const missed = dt > 0.25 || elapsed < 0;
  const turn = clamp(
    angleDifference(
      player.yaw,
      missed ? player.yaw : (motion.yaw ?? player.yaw),
    ) / Math.max(dt, 1 / 240),
    -4,
    4,
  );
  const follow = 1 - Math.exp(-9 * dt);
  const acceleration = missed
    ? 0
    : clamp((speed - motion.speed) / Math.max(dt, 1 / 240), -8, 8);
  motion.acceleration += (acceleration - motion.acceleration) * follow;
  motion.speed = speed;
  motion.turn += (turn - motion.turn) * follow;
  motion.reverseCurl = smoothMotion(-player.curlTurnSpeed / CURL_TURN_SPEED);
  motion.tailTurn += (motion.turn - motion.tailTurn) * (1 - Math.exp(-4 * dt));
  motion.pitch += (player.bodyPitch - motion.pitch) * (1 - Math.exp(-12 * dt));
  motion.bank +=
    (clamp(-motion.turn * 0.13 + player.bodyRoll, -0.38, 0.38) - motion.bank) *
    (1 - Math.exp(-7 * dt));
  motion.time = time;
  motion.yaw = player.yaw;
  const activity = player.wallReady ? 0 : clamp(speed / 1.3, 0, 1);
  const kicking = clamp(player.kick * 1.3, 0, 1) * activity;
  const vertical = clamp(Math.abs(player.velocity.y) / 1.4, 0, 0.85);
  const sprint = player.sprint ? kicking : 0;
  const braking = clamp(-motion.acceleration * 0.045, 0, 0.28);
  const turning = clamp((Math.abs(motion.turn) - 0.12) / 0.9, 0, 0.9) * kicking;
  const weights = motion.weights;
  weights.Float = (1 - activity) * (1 - braking);
  weights.Glide = activity * (1 - kicking);
  weights.Swim = kicking * (1 - vertical) * (1 - sprint) * (1 - turning);
  weights.Sprint = sprint * (1 - vertical) * (1 - turning);
  weights.SwimUp =
    player.velocity.y > 0 ? kicking * vertical * (1 - turning) : 0;
  weights.SwimDown =
    player.velocity.y < 0 ? kicking * vertical * (1 - turning) : 0;
  weights.BankLeft = motion.turn > 0 ? turning : 0;
  weights.BankRight = motion.turn < 0 ? turning : 0;
  weights.Brake = braking;
  weights.Reach = player.handling ? 0.08 : 0;
  const total =
    weights.Float +
    weights.Glide +
    weights.Swim +
    weights.Sprint +
    weights.SwimUp +
    weights.SwimDown +
    weights.BankLeft +
    weights.BankRight +
    weights.Brake +
    weights.Reach;
  const blend = 1 - Math.exp(-8 * dt);
  motion.effort = 0;
  for (const [name, action] of motion.actions) {
    const target = (weights[name] ?? 0) / Math.max(1, total);
    const blended =
      action.getEffectiveWeight() +
      (target - action.getEffectiveWeight()) * blend;
    action.setEffectiveWeight(
      Math.abs(blended - target) < 0.001 ? target : blended,
    );
    if (syncedActions.has(name)) motion.effort += action.getEffectiveWeight();
  }
  const sprintWeight = motion.actions.get("Sprint")?.getEffectiveWeight() ?? 0;
  const period = 2.4 - 0.8 * motion.effort - 0.4 * sprintWeight;
  motion.phase = (motion.phase + dt / period) % 1;
  for (const [name, action] of motion.actions) {
    if (syncedActions.has(name))
      action.time = motion.phase * action.getClip().duration;
    else action.time = (action.time + dt) % action.getClip().duration;
  }
  // Three skips unchanged tracks. Start each sample before IK, floor correction and bends.
  for (const { bone, rotation } of motion.clipPose)
    if (!bone.quaternion.equals(rotation)) bone.quaternion.copy(rotation);
  motion.mixer.update(0);
  for (const { bone, rotation } of motion.clipPose)
    rotation.copy(bone.quaternion);
  const stroke = motion.phase * Math.PI * 2;
  const wave =
    (motion.actions.get("Swim")?.getEffectiveWeight() ?? 0) + sprintWeight;
  const floatWeight = motion.actions.get("Float")?.getEffectiveWeight() ?? 0;
  const head = bones.get("head");
  if (head && motion.headRest) {
    // Neck-local +Y points forward and +Z up. Ease out of the resting tuck
    // on tight turns so the cheek clears the paw even when spinning in place.
    const tuck = floatWeight * (1 - Math.min(1, (motion.turn / 3) ** 2));
    head.position.copy(motion.headRest);
    head.position.y -= 0.032 * tuck;
    head.position.z += 0.017 * tuck;
  }
  const breathing =
    Math.sin(time * 2.1 + player.id * 0.7) * 0.012 * floatWeight;
  bend(
    bones,
    "chest",
    pitchAxis,
    Math.sin(stroke - 0.7) * 0.012 * wave + breathing,
  );
  bend(bones, "spineMid", pitchAxis, Math.sin(stroke - 1.3) * 0.019 * wave);
  bend(bones, "spine", pitchAxis, Math.sin(stroke - 1.9) * 0.021 * wave);
  bend(bones, "head", turnAxis, motion.turn * 0.033);
  bend(bones, "neck", turnAxis, motion.turn * 0.025);
  bend(bones, "chest", turnAxis, motion.turn * 0.02);
  bend(bones, "spineMid", turnAxis, -motion.turn * 0.016);
  bend(bones, "spine", turnAxis, -motion.turn * 0.026);
  const pitchLead = clamp(player.bodyPitch - motion.pitch, -0.3, 0.3);
  bend(bones, "neck", pitchAxis, pitchLead * 0.45);
  bend(bones, "chest", pitchAxis, pitchLead * 0.35);
  for (const [index, name] of tailBones.entries()) {
    bend(bones, name, turnAxis, -motion.tailTurn * (0.022 + index * 0.003));
    bend(
      bones,
      name,
      pitchAxis,
      -pitchLead * 0.08 + Math.sin(stroke - 2.4 - index * 0.45) * 0.018 * wave,
    );
  }
  for (const [index, name] of tuftBones.entries())
    bend(
      bones,
      name,
      pitchAxis,
      Math.sin(time * 2.3 - index - motion.tailTurn * 0.4) *
        (0.009 + motion.effort * 0.01),
    );
};
