import { expect, test } from "bun:test";
import { Box3, InstancedMesh, Matrix4, Vector3 } from "three";
import { makePuck, makeStick } from "./hockey-equipment";
import { updateShadows } from "./shadows";
import { createSimulation } from "./simulation";
import { PUCK_HEIGHT, PUCK_RADIUS, STICK_EDGE } from "./types";

test("the puck rim and both faces meet the physical contact envelope", () => {
  const puck = makePuck();
  puck.position.y = PUCK_HEIGHT;
  const bounds = new Box3().setFromObject(puck, true);
  expect(bounds.min.y).toBeCloseTo(0, 7);
  expect(bounds.max.y).toBeCloseTo(PUCK_HEIGHT * 2, 7);
  const vertices = puck.geometry.getAttribute("position");
  let widest = 0;
  for (let i = 0; i < vertices.count; i++)
    widest = Math.max(widest, Math.hypot(vertices.getX(i), vertices.getZ(i)));
  expect(widest).toBeCloseTo(PUCK_RADIUS, 7);
});

test("the finished stick retains every playing edge within the bevel", () => {
  const stick = makeStick();
  const vertices = stick.geometry.getAttribute("position");
  for (const [x, z] of STICK_EDGE) {
    let gap = Infinity;
    for (let i = 0; i < vertices.count; i++)
      gap = Math.min(
        gap,
        Math.hypot(vertices.getX(i) - x, vertices.getZ(i) - z),
      );
    expect(gap).toBeLessThan(0.003);
  }
});

test("floor shadows follow the interpolated puck and disappear under a lifted stick", () => {
  const state = createSimulation("3-3", "3-3", "practice");
  state.puck.previous.set(1, 0.018, 0);
  state.puck.position.set(2, 0.018, 2);
  const shadows = new InstancedMesh(undefined, undefined, 3);
  const stick = makeStick();
  stick.position.set(1, 0.018, 2);
  stick.updateMatrixWorld();
  const views = [{ stick }];
  const matrix = new Matrix4();
  updateShadows(shadows, state, 0.25, views);
  expect(shadows.count).toBe(3);
  shadows.getMatrixAt(1, matrix);
  const center = new Vector3().setFromMatrixPosition(matrix);
  expect(center.x).toBeCloseTo(1.25);
  expect(center.z).toBeCloseTo(0.5);
  stick.position.y = 0.8;
  stick.updateMatrixWorld();
  updateShadows(shadows, state, 0.5, views);
  expect(shadows.count).toBe(2);
  expect(state.puck.position.toArray()).toEqual([2, 0.018, 2]);
  shadows.dispose();
  shadows.geometry.dispose();
});
