import { expect, test } from "bun:test";
import { PerspectiveCamera, Scene } from "three";
import { createAvatar } from "./avatar";
import { createSimulation } from "./simulation";
import {
  loadCharacterModel,
  loadFirstPersonModel,
} from "./test-support/assets";
import { createSwimmerView, swimmerInView } from "./world";

test("offscreen swimmers skip posing but keep generous reach bounds at the view edge", () => {
  const player = createSimulation().players[0];
  if (!player) throw new Error("Missing player");
  const camera = new PerspectiveCamera(77, 1.5, 0.045, 800);
  camera.updateMatrixWorld();
  player.position.set(0, 0, -5);
  player.previous.copy(player.position);
  expect(swimmerInView(camera, player, 1)).toBe(true);
  player.position.set(0, 0, 5);
  player.previous.copy(player.position);
  expect(swimmerInView(camera, player, 1)).toBe(false);
  player.position.set(7, 0, -5);
  player.previous.copy(player.position);
  expect(swimmerInView(camera, player, 1)).toBe(true);
  player.position.set(20, 0, -5);
  player.previous.copy(player.position);
  expect(swimmerInView(camera, player, 1)).toBe(false);
  camera.rotation.y = -Math.PI / 2;
  camera.updateMatrixWorld();
  expect(swimmerInView(camera, player, 1)).toBe(true);
  player.previous.set(-20, 0, -5);
  expect(swimmerInView(camera, player, 0)).toBe(false);
});

test("hidden swimmer rigs skip scene updates and catch up on the first visible frame", async () => {
  const scene = new Scene();
  const fallback = await loadFirstPersonModel();
  const view = createSwimmerView(fallback.scene, 0, scene);
  const asset = await loadCharacterModel("otter");
  const avatar = createAvatar(asset.scene, asset.animations);
  scene.add(avatar.root);
  scene.updateMatrixWorld(true);
  for (const { root, bones } of [view, avatar]) {
    const paw = bones.get("pawR");
    if (!paw) throw new Error("Missing paw");
    const start = paw.matrixWorld.clone();
    root.visible = false;
    root.position.x += 2;
    scene.updateMatrixWorld(true);
    expect(paw.matrixWorld.equals(start)).toBe(true);
    root.visible = true;
    scene.updateMatrixWorld();
    expect(paw.matrixWorld.elements[12]).toBeCloseTo(start.elements[12] + 2);
  }
});
