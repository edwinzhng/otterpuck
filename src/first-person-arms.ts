import {
  type Bone,
  BufferGeometry,
  DynamicDrawUsage,
  Float32BufferAttribute,
  Matrix4,
  Mesh,
  type Object3D,
  type PerspectiveCamera,
  SkinnedMesh,
  Vector3,
} from "three";
import { easeMinimum, type SwimMotion } from "./motion";

type PawShape = {
  width: number;
  depth: number;
  length: number;
  coat: Vector3;
  tip: Vector3;
};
// The two paws share a symmetric, continuous coat. Sample it once in bind space
// to match the camera-side arm without drawing the rest of the body.
const paws = new WeakMap<BufferGeometry, PawShape>();
const measurePaw = (skin: SkinnedMesh): PawShape => {
  const cached = paws.get(skin.geometry);
  if (cached) return cached;
  const { position, color, skinIndex, skinWeight } = skin.geometry.attributes;
  const bones = skin.skeleton.bones;
  const paw = bones.findIndex(
    (bone) => bone.name.replaceAll(".", "") === "pawR",
  );
  const forearm = bones.findIndex(
    (bone) => bone.name.replaceAll(".", "") === "forearmR",
  );
  const bind = skin.skeleton.boneInverses[paw];
  const point = new Vector3(),
    coat = new Vector3(),
    tip = new Vector3();
  let width = 0,
    depth = 0,
    length = 0,
    armCount = 0,
    pawCount = 0;
  for (let i = 0; i < position.count; i++) {
    const bone = skinIndex.getX(i);
    if (bone === forearm && skinWeight.getX(i) > 0.55) {
      coat.add(point.fromBufferAttribute(color, i));
      armCount++;
    }
    if (bone !== paw || skinWeight.getX(i) < 0.97) continue;
    tip.add(point.fromBufferAttribute(color, i));
    pawCount++;
    point
      .fromBufferAttribute(position, i)
      .applyMatrix4(skin.bindMatrix)
      .applyMatrix4(bind);
    width = Math.max(width, Math.abs(point.x));
    depth = Math.max(depth, -point.z);
    length = Math.max(length, point.y);
  }
  if (!armCount || !pawCount || !width || !depth || length <= 0.006)
    throw new Error(`Missing paw surface on ${skin.name}`);
  coat.divideScalar(armCount);
  tip.divideScalar(pawCount);
  const shape = { width, depth, length, coat, tip };
  paws.set(skin.geometry, shape);
  return shape;
};

type Ring = readonly [at: number, width: number, depth: number];
const profileFor = ({ width, depth }: PawShape): Ring[] => {
  // Blend across the distal forearm so a broad paw or flat flipper
  // doesn't have to meet a single fixed wrist diameter.
  const flipper = depth / width < 0.6;
  const arm = (t: number, radius: number, blend = 0): Ring => {
    if (flipper) {
      const base = Math.min(1, (1 - t) / 0.5);
      return [t, width + 0.05 * base, depth * (1 + 0.8 * base)];
    }
    return [
      t,
      radius * (1 - blend) + width * blend,
      radius * 0.92 * (1 - blend) + depth * blend,
    ];
  };
  return [
    arm(0, 0.059),
    arm(0.13, 0.055),
    arm(0.27, 0.049),
    arm(0.4, 0.044),
    arm(0.52, 0.042),
    arm(0.63, 0.04),
    arm(0.72, 0.0355),
    arm(0.79, 0.032, 0.1),
    arm(0.85, 0.029, 0.28),
    arm(0.9, 0.025, 0.5),
    arm(0.94, 0.021, 0.7),
    arm(0.97, 0.02, 0.88),
    [1, width, depth],
    [1.35, width * 0.96, depth * 0.93],
    [1.68, width * 0.76, depth * 0.74],
    [1.87, width * 0.5, depth * 0.5],
    [1.965, width * 0.26, depth * 0.26],
    [2, 0, 0],
  ];
};
const sides = 24;
const section = Array.from({ length: sides }, (_, edge) => {
  const angle = (edge / sides) * Math.PI * 2;
  return { x: Math.cos(angle), y: Math.sin(angle) };
});
export type FirstPersonArm = {
  mesh: Mesh;
  paw: Bone;
  grip: Vector3;
  follow: Vector3;
  lastTime?: number;
  side: number;
  gripHeight: number;
  profile: readonly Ring[];
  length: number;
};

export const createFirstPersonArms = (
  model: Object3D,
): Map<string, FirstPersonArm> => {
  const parts = new Map<string, FirstPersonArm>();
  let skin: SkinnedMesh | undefined;
  model.traverse((object): void => {
    if (
      object instanceof SkinnedMesh &&
      !Array.isArray(object.material) &&
      object.material.name === "Fur"
    )
      skin = object;
  });
  if (!skin) return parts;
  const shape = measurePaw(skin);
  const profile = profileFor(shape);
  const tint = new Vector3();
  for (const side of ["L", "R"]) {
    const paw = skin.skeleton.bones.find(
      (bone) => bone.name.replaceAll(".", "") === `paw${side}`,
    );
    if (!paw) continue;
    const grip = new Vector3(0, 0.006, 0);
    const geometry = new BufferGeometry();
    const count = profile.length * sides;
    geometry.setAttribute(
      "position",
      new Float32BufferAttribute(new Float32Array(count * 3), 3).setUsage(
        DynamicDrawUsage,
      ),
    );
    geometry.setAttribute(
      "normal",
      new Float32BufferAttribute(new Float32Array(count * 3), 3).setUsage(
        DynamicDrawUsage,
      ),
    );
    const rest = new Float32BufferAttribute(new Float32Array(count * 3), 3);
    const colors = new Float32BufferAttribute(new Float32Array(count * 3), 3);
    geometry.setAttribute("armRestPosition", rest);
    geometry.setAttribute("color", colors);
    const indices: number[] = [];
    for (const [ring, [t, width, depth]] of profile.entries()) {
      const z = t <= 1 ? -0.7 * t : -0.7 - (t - 1) * (shape.length - grip.y);
      const fade = Math.min(1, Math.max(0, (t - 0.85) / 0.15));
      tint.copy(shape.coat).lerp(shape.tip, fade * fade * (3 - 2 * fade));
      for (let edge = 0; edge < sides; edge++) {
        const a = ring * sides + edge,
          b = ring * sides + ((edge + 1) % sides);
        const { x, y } = section[edge];
        rest.setXYZ(a, x * width, y * depth, z);
        const shade = 0.95 + 0.12 * y;
        colors.setXYZ(a, tint.x * shade, tint.y * shade, tint.z * shade);
        if (ring + 1 < profile.length) indices.push(a, b, a + sides);
        if (ring + 2 < profile.length) indices.push(b, b + sides, a + sides);
      }
    }
    geometry.setIndex(indices);
    const mesh = new Mesh(geometry, skin.material);
    mesh.name = `FirstPersonArm${side}`;
    mesh.frustumCulled = false;
    mesh.visible = false;
    model.add(mesh);
    parts.set(side, {
      mesh,
      paw,
      grip,
      follow: new Vector3(),
      side: side === "R" ? 1 : -1,
      profile,
      length: shape.length - grip.y,
      // The blade is 21 mm thick. Keep the palm against its upper face.
      gripHeight: Math.min(0.03, 0.0095 + shape.depth),
    });
  }
  return parts;
};

const start = new Vector3(),
  end = new Vector3(),
  middle = new Vector3();
const center = new Vector3(),
  tangent = new Vector3(),
  across = new Vector3();
const worldUp = new Vector3(),
  up = new Vector3(),
  normal = new Vector3(),
  point = new Vector3();
const inverse = new Matrix4();

// The camera-side end stays behind the viewer; the wrist follows the unchanged paw rig.
export const updateFirstPersonArms = (
  parts: Map<string, FirstPersonArm>,
  camera: PerspectiveCamera,
  motion: Pick<SwimMotion, "phase" | "effort" | "time" | "reverseCurl">,
): void => {
  camera.updateMatrixWorld();
  for (const arm of parts.values()) {
    if (!arm.mesh.visible) {
      arm.lastTime = undefined;
      continue;
    }
    start.set(arm.side * 0.24, -0.27, 0.22);
    end.copy(arm.grip).applyMatrix4(arm.paw.matrixWorld);
    point.copy(end).applyMatrix4(camera.matrixWorldInverse);
    // Only the bend trails the grip. Camera space keeps forward swimming
    // from pulling the elbow back, and the paw stays on the current frame.
    const time = motion.time ?? 0;
    const dt = time - (arm.lastTime ?? time);
    if (arm.lastTime === undefined || dt < 0 || dt > 0.15)
      arm.follow.copy(point);
    else arm.follow.lerp(point, 1 - Math.exp(-15 * dt));
    arm.lastTime = time;
    middle.lerpVectors(start, point, 0.5);
    point.subVectors(arm.follow, point);
    point.z = 0;
    point.y *= 0.55;
    middle.add(point.clampLength(0, 0.065));
    const stroke = Math.sin(motion.phase * Math.PI * 2);
    middle.x +=
      arm.side *
      (0.072 +
        motion.reverseCurl * 0.205 +
        stroke * (0.004 + motion.effort * 0.014));
    start.applyMatrix4(camera.matrixWorld);
    middle.applyMatrix4(camera.matrixWorld);
    middle.y = easeMinimum(middle.y - 0.012, 0.09, 0.03);
    arm.mesh.updateWorldMatrix(true, false);
    inverse.copy(arm.mesh.matrixWorld).invert();
    start.applyMatrix4(inverse);
    middle.applyMatrix4(inverse);
    end.applyMatrix4(inverse);
    worldUp.setFromMatrixColumn(inverse, 1).normalize();
    const positions = arm.mesh.geometry.getAttribute("position");
    const normals = arm.mesh.geometry.getAttribute("normal");
    const { profile } = arm;
    // Keep the paw's physical length constant when the camera moves.
    const reach = arm.length / Math.max(0.01, 2 * end.distanceTo(middle));
    for (let ring = 0; ring < profile.length; ring++) {
      const [at, width, depth] = profile[ring];
      const t = at <= 1 ? at : 1 + (at - 1) * reach;
      center
        .copy(start)
        .multiplyScalar((1 - t) ** 2)
        .addScaledVector(middle, 2 * t * (1 - t))
        .addScaledVector(end, t * t);
      tangent
        .copy(middle)
        .sub(start)
        .multiplyScalar(1 - t)
        .addScaledVector(point.copy(end).sub(middle), t);
      const before = profile[Math.max(0, ring - 1)];
      const after = profile[Math.min(profile.length - 1, ring + 1)];
      const span =
        (Math.min(1, after[0]) - Math.min(1, before[0])) *
          2 *
          tangent.length() +
        (Math.max(1, after[0]) - Math.max(1, before[0])) * arm.length;
      const dx = (after[1] - before[1]) / Math.max(0.001, span);
      const dy = (after[2] - before[2]) / Math.max(0.001, span);
      tangent.normalize();
      across.crossVectors(worldUp, tangent).normalize();
      up.crossVectors(tangent, across).normalize();
      for (let edge = 0; edge < sides; edge++) {
        const { x, y } = section[edge];
        point
          .copy(center)
          .addScaledVector(across, x * width)
          .addScaledVector(up, y * depth);
        if (width === 0) normal.copy(tangent);
        else
          normal
            .copy(across)
            .multiplyScalar(x * depth)
            .addScaledVector(up, y * width)
            .addScaledVector(tangent, -x * x * depth * dx - y * y * width * dy)
            .normalize();
        const index = ring * sides + edge;
        positions.setXYZ(index, point.x, point.y, point.z);
        normals.setXYZ(index, normal.x, normal.y, normal.z);
      }
    }
    positions.needsUpdate = true;
    normals.needsUpdate = true;
  }
};
