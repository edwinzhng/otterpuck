import { expect, test } from "bun:test";
import {
  createSimulation,
  puckFloorHeight,
  resetPracticePuck,
  stepSimulation,
} from "./simulation";
import { freshControls, PUCK_HEIGHT, type Simulation, STEP } from "./types";

const descendingShot = (): Simulation => {
  const state = createSimulation("2-3-1", "2-3-1", "practice");
  const { puck } = state;
  puck.position.y = 0.18;
  puck.velocity.y = -0.6;
  puck.orientation.setFromAxisAngle({ x: 0, y: 0, z: 1 }, Math.PI / 2);
  puck.flightOrientation = puck.orientation.clone();
  return state;
};

test("an edge-on shot scores on descent just inside the side of either goal", () => {
  for (const side of [-1, 1]) {
    const state = descendingShot();
    // Only an upright puck fits the remaining 25 mm of side clearance.
    state.puck.position.x = 1.1;
    state.puck.position.z = side * 12.385;
    for (let frame = 0; frame < 30; frame++)
      stepSimulation(state, freshControls(), STEP);
    expect(state.scores).toEqual(side < 0 ? [1, 0] : [0, 1]);
    expect(state.restartTime).toBeGreaterThan(0);
  }
});

test("a blade can collect a falling shot without pushing its rim through the tiles", () => {
  const state = descendingShot();
  const { puck } = state;
  for (let frame = 0; frame < 120; frame++) {
    stepSimulation(state, freshControls(), STEP);
    expect(puck.position.y).toBeGreaterThanOrEqual(
      puckFloorHeight(state) - 1e-6,
    );
  }
  expect(puck.controlOwner).toBe(state.players[0].id);
  expect(puck.controlKind).toBe("carry");
  expect(puck.flightOrientation).toBeUndefined();
  expect(puck.position.y).toBeCloseTo(PUCK_HEIGHT, 4);
});

test("resetting an airborne flick leaves the new puck still on the blade", () => {
  const state = createSimulation("2-3-1", "2-3-1", "playground");
  const controls = { ...freshControls(), shot: 1 };
  for (let frame = 0; frame < 50; frame++)
    stepSimulation(state, controls, STEP);
  expect(state.puck.flightOrientation).toBeDefined();
  resetPracticePuck(state);
  const rest = state.puck.orientation.clone();
  for (let frame = 0; frame < 60; frame++) {
    stepSimulation(state, controls, STEP);
    expect(state.puck.orientation.angleTo(rest)).toBeLessThan(0.0001);
  }
});
