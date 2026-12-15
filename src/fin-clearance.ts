import {
  type Bone,
  Box3,
  type Object3D,
  Quaternion,
  SkinnedMesh,
  Vector3,
} from "three";

type FinBounds = { bone: Bone; corners: readonly Vector3[] };
export type FinClearance = { thigh: Bone; bounds: FinBounds[] }[];

// Teammates share the same bind-space extents. Only the animated bones are per swimmer.
const templates = new WeakMap<Object3D, Map<string, Vector3[]>>();
const measureFins = (model: Object3D): Map<string, Vector3[]> => {
  const bounds = new Map<string, Box3>();
  const point = new Vector3();
  model.traverse((mesh): void => {
    if (!(mesh instanceof SkinnedMesh)) return;
    const positions = mesh.geometry.getAttribute("position");
    const indices = mesh.geometry.getAttribute("skinIndex");
    const weights = mesh.geometry.getAttribute("skinWeight");
    const legs = mesh.skeleton.bones.map((bone) => {
      const name = bone.name.replaceAll(".", "");
      return /^(thigh|shin|foot|finTip)[LR]$/.test(name) ? name : undefined;
    });
    for (let index = 0; index < positions.count; index++) {
      for (let component = 0; component < 4; component++) {
        if (weights.getComponent(index, component) <= 0) continue;
        const boneIndex = indices.getComponent(index, component);
        const name = legs[boneIndex];
        const inverse = mesh.skeleton.boneInverses[boneIndex];
        if (!name || !inverse) continue;
        const box = bounds.get(name) ?? new Box3();
        point
          .fromBufferAttribute(positions, index)
          .applyMatrix4(mesh.bindMatrix)
          .applyMatrix4(inverse);
        box.expandByPoint(point);
        bounds.set(name, box);
      }
    }
  });
  const corners = new Map<string, Vector3[]>();
  for (const [name, box] of bounds)
    corners.set(
      name,
      [box.min.x, box.max.x].flatMap((x): Vector3[] =>
        [box.min.y, box.max.y].flatMap((y): Vector3[] =>
          [box.min.z, box.max.z].map((z): Vector3 => new Vector3(x, y, z)),
        ),
      ),
    );
  return corners;
};

export const createFinClearance = (
  template: Object3D,
  bones: Map<string, Bone>,
): FinClearance => {
  let extents = templates.get(template);
  if (!extents) {
    extents = measureFins(template);
    templates.set(template, extents);
  }
  return ["L", "R"].flatMap((side): FinClearance => {
    const thigh = bones.get(`thigh${side}`);
    if (!thigh) return [];
    const bounds: FinBounds[] = [];
    for (const [name, corners] of extents) {
      const bone = bones.get(name);
      if (bone && name.endsWith(side)) bounds.push({ bone, corners });
    }
    return [{ thigh, bounds }];
  });
};

const hip = new Vector3();
const point = new Vector3();
const axis = new Vector3();
const rotation = new Quaternion();
const parentRotation = new Quaternion();

export const keepFinsAboveFloor = (legs: FinClearance, yaw: number): void => {
  const sin = Math.sin(yaw),
    cos = Math.cos(yaw);
  for (const { thigh, bounds } of legs) {
    if (!thigh.parent) continue;
    hip.setFromMatrixPosition(thigh.matrixWorld);
    let correction = 0;
    for (const { bone, corners } of bounds) {
      for (const corner of corners) {
        point.copy(corner).applyMatrix4(bone.matrixWorld);
        if (point.y >= 0.035) continue;
        const height = 0.008 + 0.027 * Math.exp((point.y - 0.035) / 0.027);
        point.sub(hip);
        const behind = sin * point.x + cos * point.z;
        if (behind <= 0.005) continue;
        const radius = Math.hypot(point.y, behind);
        const required =
          Math.asin(Math.max(-1, Math.min(1, (height - hip.y) / radius))) -
          Math.atan2(point.y, behind);
        correction = Math.max(correction, required);
      }
    }
    if (correction <= 0) continue;
    thigh.parent.getWorldQuaternion(parentRotation).invert();
    axis.set(-cos, 0, sin).applyQuaternion(parentRotation);
    thigh.quaternion.premultiply(rotation.setFromAxisAngle(axis, correction));
    thigh.updateMatrixWorld(true);
  }
};
