import {
  DataTexture,
  type InstancedMesh,
  LinearFilter,
  Matrix4,
  type Mesh,
  Quaternion,
  RGBAFormat,
  Vector3,
} from "three";
import type { Simulation } from "./types";

export const createShadowTexture = (): DataTexture => {
  const size = 64;
  const texture = new DataTexture(
    Uint8Array.from(
      Array.from({ length: size * size }, (_, index): number[] => {
        const x = (((index % size) + 0.5) / size) * 2 - 1,
          y = ((Math.floor(index / size) + 0.5) / size) * 2 - 1;
        const radius = Math.sqrt(x * x + y * y);
        const fade = Math.min(1, Math.max(0, (1 - radius) * 1.55));
        return [255, 255, 255, Math.round(fade * fade * (3 - 2 * fade) * 255)];
      }).flat(),
    ),
    size,
    size,
    RGBAFormat,
  );
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
};

const matrix = new Matrix4();
const quaternion = new Quaternion();
const shadowScale = new Vector3();
const position = new Vector3();
const axisY = new Vector3(0, 1, 0);

export const updateShadows = (
  shadows: InstancedMesh,
  state: Simulation,
  alpha = 1,
  swimmers: readonly { stick: Mesh }[] = [],
): void => {
  for (const [index, player] of state.players.entries()) {
    shadowScale
      .set(0.26, 0.002, 0.7)
      .multiplyScalar(1 + player.position.y * 0.08);
    quaternion.setFromAxisAngle(
      axisY,
      player.previousYaw + (player.yaw - player.previousYaw) * alpha,
    );
    position.lerpVectors(player.previous, player.position, alpha).setY(0.006);
    matrix.compose(position, quaternion, shadowScale);
    shadows.setMatrixAt(index, matrix);
  }
  matrix.compose(
    position
      .lerpVectors(state.puck.previous, state.puck.position, alpha)
      .setY(0.006),
    quaternion.identity(),
    shadowScale.set(0.057, 0.002, 0.057),
  );
  shadows.setMatrixAt(state.players.length, matrix);
  shadows.count = state.players.length + 1;
  for (const { stick } of swimmers) {
    if (!stick.visible || stick.position.y > 0.24) continue;
    // Project the displayed blade so the shadow follows both hands through a curl.
    position.set(0, 0, 0.046).applyMatrix4(stick.matrixWorld);
    const contact = Math.max(0, 1 - position.y / 0.24);
    position.setY(0.006);
    const basis = stick.matrixWorld.elements;
    quaternion.setFromAxisAngle(axisY, Math.atan2(-basis[2], basis[0]));
    shadowScale.set(0.176, 0.002, 0.056 * contact);
    matrix.compose(position, quaternion, shadowScale);
    shadows.setMatrixAt(shadows.count++, matrix);
  }
  shadows.instanceMatrix.needsUpdate = true;
};
