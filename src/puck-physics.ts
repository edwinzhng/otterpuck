import { Quaternion, Vector3 } from "three";
import { GOAL_BACK, goalContact } from "./goal-profile";
import { announce } from "./simulation-events";
import {
  POOL,
  PUCK_HEIGHT,
  PUCK_RADIUS,
  type Puck,
  type Simulation,
  type Team,
} from "./types";

const normalScratch = new Vector3();
const angularAxis = new Vector3();
const axisY = new Vector3(0, 1, 0);
const rotation = new Quaternion();
const gravity = 3.6;
const contactMargin = 0.006;
const rimClearance = Math.hypot(PUCK_RADIUS, PUCK_HEIGHT);
const rimRestitution = 0.12;
const faceRestitution = 0.45;
// Cylinder inertia per unit mass about the contact edge, including the pivot offset.
const rimInertia =
  PUCK_RADIUS ** 2 / 4 + PUCK_HEIGHT ** 2 / 3 + rimClearance ** 2;
// Keep the short rebound below the height needed to vault over the bevel.
const maxRebound = Math.sqrt(2 * gravity * (rimClearance - PUCK_RADIUS));

export const goalSurfaceHeight = (x: number, z: number): number =>
  goalContact(x, z).height;

const extent = (component: number): number =>
  Math.abs(component) * PUCK_HEIGHT +
  Math.sqrt(Math.max(0, 1 - component * component)) * PUCK_RADIUS;

const support = (puck: Puck): number =>
  extent(normalScratch.copy(axisY).applyQuaternion(puck.orientation).y);

export const puckFloorHeight = ({ puck }: Simulation): number =>
  goalSurfaceHeight(puck.position.x, puck.position.z) + support(puck);

export const puckInsideGoal = (state: Simulation): boolean => {
  const { position, orientation } = state.puck;
  const normal = normalScratch.set(0, 1, 0).applyQuaternion(orientation);
  const x = extent(normal.x);
  const y = extent(normal.y);
  const z = extent(normal.z);
  return (
    Math.abs(position.x) + x <= 1.125 &&
    Math.abs(position.z) - z >= GOAL_BACK - 0.14 &&
    Math.abs(position.z) + z <= GOAL_BACK - 0.035 + 0.000001 &&
    position.y - y >= 0.006 &&
    position.y + y <= 0.145
  );
};

const liftRim = (puck: Puck, dt: number): void => {
  const { x, y, z } = puck.position;
  if (!puck.flightOrientation || puck.velocity.y <= 0 || y <= rimClearance)
    return;
  const normal = normalScratch.copy(axisY).applyQuaternion(puck.orientation);
  if (Math.abs(normal.y) < 1e-6) return;
  // A shallow flick can finish rolling only once its rim clears the tiles.
  if (y < goalSurfaceHeight(x, z) + rimClearance) return;
  const horizontal = angularAxis.copy(normal).setY(0);
  if (horizontal.lengthSq() < 1e-8) return;
  rotation
    .setFromUnitVectors(normal, horizontal.normalize())
    .multiply(puck.orientation);
  puck.orientation.rotateTowards(rotation, 24 * dt);
  puck.flightOrientation.copy(puck.orientation);
};

const rockOnRim = (puck: Puck, dt: number, impact: number): void => {
  const normal = normalScratch.copy(axisY).applyQuaternion(puck.orientation);
  const axis = angularAxis.crossVectors(normal, axisY);
  const sine = axis.length();
  if (sine < 1e-6) {
    puck.angularVelocity.set(0, 0, 0);
    return;
  }
  axis.divideScalar(sine);
  if (puck.flightOrientation) {
    // The first collision transfers the downward impulse to the leading rim.
    puck.angularVelocity
      .copy(axis)
      .multiplyScalar((impact * PUCK_HEIGHT * sine * 0.68) / rimInertia);
    return;
  }
  const angle = Math.atan2(sine, normal.y);
  // The rounded rim keeps a small lever even when the two faces are vertical.
  const lever = Math.max(
    0.002 * sine,
    PUCK_RADIUS * normal.y - PUCK_HEIGHT * sine,
  );
  let speed =
    (puck.angularVelocity.dot(axis) + (gravity * lever * dt) / rimInertia) *
    Math.exp(-3.5 * dt);
  let step = speed * dt;
  if (step >= angle) {
    // The opposite edge catches the floor and dissipates energy on each rock.
    const remaining = dt - angle / speed;
    speed *= faceRestitution;
    if (speed < 1) speed = 0;
    step = angle + speed * remaining;
  }
  puck.orientation
    .premultiply(rotation.setFromAxisAngle(axis, step))
    .normalize();
  puck.angularVelocity.copy(axis).multiplyScalar(speed);
};

export const advancePuck = (state: Simulation, dt: number): void => {
  const puck = state.puck;
  puck.previous.copy(puck.position);
  puck.previousOrientation.copy(puck.orientation);
  const gap = puck.position.y - puckFloorHeight(state);
  const onFloor = gap <= 0.004;
  const free = puck.controlOwner === undefined && puck.shotOwner === undefined;
  const speed = Math.hypot(puck.velocity.x, puck.velocity.z);
  const drag = Math.exp(
    -(1.1 + speed * 0.18 + (onFloor ? 2.8 : 0)) * dt * state.physics.drag,
  );
  if (free) {
    puck.velocity.x *= drag;
    puck.velocity.z *= drag;
    puck.velocity.y -= gravity * dt;
    puck.velocity.y *= Math.exp(-0.7 * dt);
    puck.position.addScaledVector(puck.velocity, dt);
    liftRim(puck, dt);
    const angularSpeed = puck.angularVelocity.length();
    if (gap > 0.00001 && angularSpeed > 0.001) {
      puck.orientation
        .premultiply(
          rotation.setFromAxisAngle(
            angularAxis.copy(puck.angularVelocity).divideScalar(angularSpeed),
            angularSpeed * dt,
          ),
        )
        .normalize();
      puck.angularVelocity.multiplyScalar(Math.exp(-dt * 0.65));
    }
    if (!puck.flightOrientation && onFloor && angularSpeed === 0 && speed < 1.4)
      puck.orientation.slerp(
        rotation.setFromAxisAngle(axisY, puck.rotation),
        1 - Math.exp(-12 * dt),
      );
  }
  if (
    Math.abs(puck.position.x) < 1.125 &&
    Math.abs(puck.position.z) > GOAL_BACK - 0.035 - PUCK_RADIUS &&
    puck.position.y < 0.145 + PUCK_RADIUS
  ) {
    puck.position.z =
      Math.sign(puck.position.z) * (GOAL_BACK - 0.035 - PUCK_RADIUS);
    puck.velocity.z =
      -Math.sign(puck.position.z) * Math.abs(puck.velocity.z) * 0.15;
  }
  const contact = goalContact(puck.position.x, puck.position.z);
  const supportHeight = contact.height + support(puck);
  if (free && puck.position.y <= supportHeight + contactMargin) {
    puck.velocity.x -=
      ((gravity * contact.lateralSlope) / (1 + contact.lateralSlope ** 2)) * dt;
    puck.velocity.z +=
      ((Math.sign(puck.position.z) * gravity * contact.slope) /
        (1 + contact.slope * contact.slope)) *
      dt;
  }
  if (puck.position.y <= supportHeight) {
    const impact = Math.max(0, -puck.velocity.y);
    if (free) {
      rockOnRim(puck, dt, impact);
      puck.flightOrientation = undefined;
    }
    puck.position.y = contact.height + support(puck);
    puck.velocity.y =
      free && impact > 0.55 && puck.angularVelocity.lengthSq() > 0
        ? Math.min(maxRebound, impact * rimRestitution)
        : 0;
  }
  if (Math.abs(puck.position.x) > POOL.width / 2 - PUCK_RADIUS) {
    puck.position.x =
      Math.sign(puck.position.x) * (POOL.width / 2 - PUCK_RADIUS);
    puck.velocity.x *= -0.4;
  }
  if (puck.position.y > POOL.depth - PUCK_HEIGHT) {
    puck.position.y = POOL.depth - PUCK_HEIGHT;
    puck.velocity.y = -Math.abs(puck.velocity.y) * 0.25;
  }
  if (Math.abs(puck.position.z) > GOAL_BACK - 0.14) {
    if (puckInsideGoal(state) && state.mode !== "playground") {
      const scoring: Team = puck.position.z < 0 ? 0 : 1;
      state.scores[scoring] += 1;
      state.restartTime = 3;
      announce(state, scoring === 0 ? "Black scores" : "White scores", 3);
      puck.velocity.set(0, 0, 0);
    } else if (Math.abs(puck.position.z) > POOL.length / 2 - PUCK_RADIUS) {
      puck.position.z =
        Math.sign(puck.position.z) * (POOL.length / 2 - PUCK_RADIUS);
      puck.velocity.z *= -0.4;
    }
  }
  puck.spin *= Math.exp(-dt * (onFloor ? 1.7 : 0.6));
  puck.rotation += puck.spin * dt;
};
