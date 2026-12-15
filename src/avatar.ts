import {
  type AnimationClip,
  Bone,
  Matrix3,
  Matrix4,
  Mesh,
  type Object3D,
  Quaternion,
  Vector3,
} from "three";
import { clone } from "three/addons/utils/SkeletonUtils.js";
import { createCharacterModel } from "./character-assets";
import { isGlove } from "./character-style";
import {
  createFinClearance,
  type FinClearance,
  keepFinsAboveFloor,
} from "./fin-clearance";
import {
  createFirstPersonArms,
  type FirstPersonArm,
} from "./first-person-arms";
import {
  createSwimMotion,
  easeMinimum,
  type SwimMotion,
  updateSwimMotion,
} from "./motion";
import { SwimmerRoot, shareCharacterSkeleton } from "./skeletons";
import { STICK_GRIP, smoothMotion } from "./stick";
import { clamp, FLOOR_HEIGHT, handSide, type Player } from "./types";

type Arm = {
  upper: Bone;
  lower: Bone;
  paw: Bone;
  upperLength: number;
  lowerLength: number;
  lowerPosition: Vector3;
  pawPosition: Vector3;
  restShoulder: Vector3;
  bendDirection: Vector3;
};
export type Avatar = {
  root: SwimmerRoot;
  model: Object3D;
  bones: Map<string, Bone>;
  arms: Map<string, Arm>;
  motion: SwimMotion;
  firstPersonArms: Map<string, FirstPersonArm>;
  finClearance: FinClearance;
  visibility: string;
  maxArmStretch: number;
  floorLift: number;
};

export const createAvatar = (
  template: Object3D,
  clips: AnimationClip[],
  appearance?: Pick<Player, "species" | "team">,
): Avatar => {
  const root = new SwimmerRoot();
  const model = appearance
    ? createCharacterModel(template, appearance.species, appearance.team)
    : clone(template);
  shareCharacterSkeleton(model);
  root.add(model);
  root.updateMatrixWorld(true);
  const bones = new Map<string, Bone>();
  let maxArmStretch = Number.POSITIVE_INFINITY;
  let floorLift = 0;
  model.traverse((object): void => {
    if (typeof object.userData.maxArmStretch === "number")
      maxArmStretch = object.userData.maxArmStretch;
    if (typeof object.userData.floorLift === "number")
      floorLift = object.userData.floorLift;
    if (object instanceof Bone)
      bones.set(object.name.replaceAll(".", ""), object);
  });
  const arms = new Map<string, Arm>();
  for (const side of ["L", "R"]) {
    const upper = bones.get(`arm${side}`),
      lower = bones.get(`forearm${side}`),
      paw = bones.get(`paw${side}`);
    if (upper && lower && paw && upper.parent) {
      const start = upper.getWorldPosition(new Vector3());
      const end = paw.getWorldPosition(new Vector3()).sub(start).normalize();
      const bendDirection = lower
        .getWorldPosition(new Vector3())
        .sub(start)
        .projectOnPlane(end)
        .normalize()
        .transformDirection(upper.parent.matrixWorld.clone().invert());
      arms.set(side, {
        upper,
        lower,
        paw,
        upperLength: upper
          .getWorldPosition(new Vector3())
          .distanceTo(lower.getWorldPosition(new Vector3())),
        lowerLength: lower
          .getWorldPosition(new Vector3())
          .distanceTo(paw.getWorldPosition(new Vector3())),
        lowerPosition: lower.position.clone(),
        pawPosition: paw.position.clone(),
        restShoulder: start,
        bendDirection,
      });
    }
  }
  return {
    root,
    model,
    bones,
    arms,
    motion: createSwimMotion(model, clips),
    finClearance: createFinClearance(template, bones),
    firstPersonArms: createFirstPersonArms(model),
    visibility: "",
    maxArmStretch,
    floorLift,
  };
};

const aimDirection = new Vector3();
const aimAxis = new Vector3();
const aimInverse = new Matrix4();
const aimRotation = new Quaternion();
const reachStart = new Vector3();
const reachDelta = new Vector3();
const reachPole = new Vector3();
const reachElbow = new Vector3();
const reachEnd = new Vector3();
const reachDirection = new Vector3();
const reachScale = new Vector3();
const reachMatrix = new Matrix3();
const gripTarget = new Vector3();
const gripDelta = new Vector3();
const gripShoulder = new Vector3();
const gripOffset = new Vector3();
const freeShoulder = new Vector3();
const freeRest = new Vector3();
const freeTarget = new Vector3();
const chestUp = new Vector3(0, 0, 1);
const elbowLift = new Vector3();
const outsideElbow = new Vector3();

const aimBone = (bone: Bone, direction: Vector3): void => {
  if (!bone.parent) return;
  const localDirection = aimDirection
    .copy(direction)
    .transformDirection(aimInverse.copy(bone.parent.matrixWorld).invert());
  const current = aimAxis.set(0, 1, 0).applyQuaternion(bone.quaternion);
  bone.quaternion.premultiply(
    aimRotation.setFromUnitVectors(current, localDirection),
  );
};

// Reserve horizontal reach for the bend without lifting the paw off the handle.
const reverseReach = (curl: number): number => 1 - curl * 0.14;

const reach = (
  root: SwimmerRoot,
  arm: Arm,
  target: Vector3,
  floorReach = 0,
  curl = 0,
): void => {
  const parent = arm.upper.parent;
  if (!parent) return;
  const start = reachStart.setFromMatrixPosition(arm.upper.matrixWorld);
  const delta = reachDelta.copy(target).sub(start);
  const ratio = reverseReach(curl);
  const span = curl
    ? Math.hypot(delta.x / ratio, delta.y, delta.z / ratio)
    : delta.length();
  const extension =
    span / ((arm.upperLength + arm.lowerLength) * (0.995 - floorReach * 0.021));
  // Ease through full extension so the elbow does not snap straight at the reach limit.
  const stretch = easeMinimum(extension, 1, 0.18);
  const upperLength = arm.upperLength * stretch;
  const lowerLength = arm.lowerLength * stretch;
  const distance = clamp(
    delta.length(),
    0.005,
    (upperLength + lowerLength) * 0.995,
  );
  const direction = delta.normalize();
  const pole = reachPole
    .copy(arm.bendDirection)
    .transformDirection(parent.matrixWorld);
  if (floorReach && parent.parent) {
    elbowLift.copy(chestUp).transformDirection(parent.parent.matrixWorld);
    pole.addScaledVector(elbowLift, floorReach * 0.58);
  }
  if (curl) {
    outsideElbow
      .set(Math.sign(arm.restShoulder.x), 0.24, 0)
      .applyQuaternion(root.quaternion);
    pole.lerp(outsideElbow, curl);
  }
  pole.projectOnPlane(direction).normalize();
  const along =
    (upperLength ** 2 - lowerLength ** 2 + distance ** 2) / (2 * distance);
  const elbow = reachElbow
    .copy(start)
    .addScaledVector(direction, along)
    .addScaledVector(
      pole,
      Math.sqrt(Math.max(0, upperLength ** 2 - along ** 2)),
    );
  const end = reachEnd.copy(start).addScaledVector(direction, distance);
  arm.upper.scale.y = stretch;
  aimBone(arm.upper, reachDirection.copy(elbow).sub(start));
  arm.upper.updateWorldMatrix(false, false);
  aimBone(arm.lower, reachDirection.copy(end).sub(elbow));
  if (arm.lower.parent) {
    const inheritedScale = reachScale
      .set(0, 1, 0)
      .applyQuaternion(arm.lower.quaternion)
      .applyMatrix3(reachMatrix.setFromMatrix4(arm.lower.parent.matrixWorld))
      .length();
    arm.lower.scale.y = stretch / inheritedScale;
    if (curl) {
      // The upper arm's length scale otherwise widens the bent forearm.
      arm.lower.scale.x = 1 + curl * (inheritedScale / stretch - 1);
      arm.lower.scale.z = Math.sqrt(arm.lower.scale.x);
    }
    arm.lower.updateWorldMatrix(false, false);
  }
  if (arm.paw.parent)
    arm.paw.position
      .copy(end)
      .applyMatrix4(aimInverse.copy(arm.paw.parent.matrixWorld).invert());
  arm.paw.updateMatrixWorld(true);
};

export const poseAvatar = (
  avatar: Avatar,
  player: Player,
  stick: Object3D,
  time: number,
  alpha: number,
  firstPerson = false,
): void => {
  const { root, model, bones, motion } = avatar;
  root.position.lerpVectors(player.previous, player.position, alpha);
  const viewYaw =
    player.previousYaw + (player.yaw - player.previousYaw) * alpha;
  root.rotation.set(0, viewYaw, 0);
  model.position.set(0, 0, 0);
  for (const arm of avatar.arms.values()) {
    arm.upper.scale.set(1, 1, 1);
    arm.lower.scale.set(1, 1, 1);
    arm.lower.position.copy(arm.lowerPosition);
    arm.paw.position.copy(arm.pawPosition);
  }
  updateSwimMotion(motion, bones, player, time);
  const floorApproach = 1 - clamp((root.position.y - FLOOR_HEIGHT) / 0.4, 0, 1);
  const bottom =
    floorApproach * (1 - clamp(Math.abs(player.bodyPitch) / 0.6, 0, 1));
  const reverse = motion.reverseCurl * bottom;
  // Higher shoulders need more torso rotation to keep the mask clear of the puck.
  const torsoTurn = handSide(player) * reverse * avatar.floorLift * 4;
  const upWeight = motion.actions.get("SwimUp")?.getEffectiveWeight() ?? 0;
  const downWeight = motion.actions.get("SwimDown")?.getEffectiveWeight() ?? 0;
  const sprintWeight = motion.actions.get("Sprint")?.getEffectiveWeight() ?? 0;
  model.rotation.set(
    (motion.pitch - (upWeight - downWeight) * 0.72) * (1 - bottom),
    torsoTurn - motion.turn * 0.018,
    motion.bank * (1 - bottom * 0.7),
  );
  // Keep clearance from the fixed gameplay grip when the body pitches or banks.
  model.position
    .set(
      0,
      0.045 + Math.min(0.06, downWeight * 0.14) + sprintWeight * 0.015,
      0.065,
    )
    .multiplyScalar(1 - bottom)
    .applyQuaternion(model.quaternion);
  root.position.y += floorApproach * 0.02 - bottom * (0.26 - avatar.floorLift);
  const side = player.handedness === "right" ? "R" : "L";
  const visibility = `${side}:${firstPerson}`;
  if (avatar.visibility !== visibility) {
    model.traverse((object): void => {
      if (!(object instanceof Mesh)) return;
      object.visible = firstPerson
        ? object.name === `FirstPersonArm${side}`
        : !object.name.startsWith("FirstPersonArm") && !isGlove(object.name);
    });
    avatar.visibility = visibility;
  }
  const arm = avatar.arms.get(side);
  if (!arm) return;
  // Lead with the clavicle on long, flat reaches so the elbow can stay bent above the tiles.
  const floorReach = Number.isFinite(avatar.maxArmStretch) ? 0 : bottom;
  const shoulderLead = Math.max(floorReach, reverse);
  if (shoulderLead && arm.upper.parent) {
    arm.upper.parent.quaternion.premultiply(
      aimRotation.setFromAxisAngle(
        chestUp,
        handSide(player) * 0.58 * shoulderLead,
      ),
    );
  }
  const target = stick
    .localToWorld(gripTarget.copy(STICK_GRIP))
    .add(
      gripOffset
        .set(0, avatar.firstPersonArms.get(side)?.gripHeight ?? 0.03, 0)
        .applyQuaternion(stick.quaternion),
    );
  const delta = gripDelta
    .copy(target)
    .sub(arm.upper.getWorldPosition(gripShoulder));
  const maximumReach =
    (arm.upperLength + arm.lowerLength) *
    Math.min(3 - 0.42 * floorReach, avatar.maxArmStretch);
  const horizontalReach =
    reverseReach(reverse) *
    Math.sqrt(Math.max(0.001, maximumReach ** 2 - delta.y ** 2));
  const horizontalDistance = Math.hypot(delta.x, delta.z);
  if (horizontalDistance > horizontalReach) {
    root.position.add(
      delta.setY(0).multiplyScalar(1 - horizontalReach / horizontalDistance),
    );
    delta.copy(target).sub(arm.upper.getWorldPosition(gripShoulder));
  }
  // Compact characters follow the authoritative grip with their body, not elongated arms.
  const gripDistance = delta.length();
  const naturalReach =
    (arm.upperLength + arm.lowerLength) * 0.995 * avatar.maxArmStretch;
  if (gripDistance > naturalReach) {
    root.position.addScaledVector(
      delta,
      (1 - naturalReach / gripDistance) * (1 - floorApproach),
    );
  }
  // The paw can cross under the jaw on a dummy or a turning dive.
  // Raise the swimmer over the fixed grip, tapering clearance away from the chin.
  const head = bones.get("head");
  if (head && floorApproach > 0) {
    const gap = head.localToWorld(gripDelta.set(0, 0.06, 0)).sub(target);
    const lift = 0.17 - gap.y - 3.4 * (gap.x * gap.x + gap.z * gap.z);
    if (lift > 0) {
      root.position.y += Math.min(0.1, lift) * floorApproach;
    }
  }
  // Until the body settles only the shoulder and head chains need world transforms.
  root.updatePose();
  keepFinsAboveFloor(avatar.finClearance, viewYaw);
  reach(root, arm, target, floorReach, reverse);
  const freeArm = avatar.arms.get(side === "R" ? "L" : "R");
  if (freeArm) {
    const stroke = motion.phase * Math.PI * 2;
    const phase = stroke + Math.sin(stroke) * 0.18;
    const scull = 0.22 + 0.78 * smoothMotion(motion.effort);
    freeTarget
      .set(
        (side === "R" ? -1 : 1) * (0.15 + Math.cos(phase) * 0.017 * scull),
        -0.05 + Math.sin(phase - 0.8) * 0.012 * scull,
        -0.18 + Math.sin(phase) * 0.018 * scull,
      )
      .applyMatrix4(model.matrixWorld);
    // Share the shoulder roll, but keep the paw steady as the chest pitches into a dive.
    const follow = 0.35 * (1 - upWeight - downWeight);
    freeShoulder.setFromMatrixPosition(freeArm.upper.matrixWorld);
    freeRest.copy(freeArm.restShoulder).applyMatrix4(model.matrixWorld);
    freeTarget.addScaledVector(freeShoulder.sub(freeRest), follow);
    freeTarget.y = easeMinimum(freeTarget.y, 0.055, 0.014);
    reach(root, freeArm, freeTarget);
  }
};
