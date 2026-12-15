import { expect, test } from "bun:test";
import {
  Frustum,
  Matrix4,
  Mesh,
  PerspectiveCamera,
  Scene,
  SkinnedMesh,
  Vector3,
} from "three";
import { createAvatar } from "./avatar";
import { CHARACTER_SPECIES } from "./characters";
import { updateFirstPersonArms } from "./first-person-arms";
import { createSimulation, stepSimulation } from "./simulation";
import { STICK_GRIP } from "./stick";
import {
  loadCharacterModel,
  loadFirstPersonModel,
} from "./test-support/assets";
import { CAMERA_OFFSET, freshControls, STEP, STICK_EDGE } from "./types";
import { createSwimmerView, poseSwimmer } from "./world";

test("the paw remains visible when a swimmer lands after its first render in open water", async (): Promise<void> => {
  const asset = await loadCharacterModel("otter");
  const avatar = createAvatar(asset.scene, asset.animations);
  const view = createSwimmerView(
    (await loadFirstPersonModel()).scene,
    0,
    new Scene(),
  );
  view.avatar = avatar;
  const paw = avatar.firstPersonArms.get("R")?.mesh;
  if (!paw) throw new Error("Missing paw");
  const state = createSimulation("2-3-1", "2-3-1", "playground");
  const player = state.players[0];
  player.position.y = 1.05;
  stepSimulation(state, { ...freshControls(), forward: 1 }, STEP);
  poseSwimmer(view, player, state.time, true, 1, false);
  paw.geometry.computeBoundingSphere();
  player.position.y = 0.36;
  stepSimulation(state, freshControls(), STEP);
  poseSwimmer(view, player, state.time, true, 1, true);
  const camera = new PerspectiveCamera(77, 1140 / 680, 0.045, 800);
  camera.position.copy(player.position).add(CAMERA_OFFSET);
  camera.rotation.set(-0.48, player.yaw, 0, "YXZ");
  updateFirstPersonArms(avatar.firstPersonArms, camera, avatar.motion);
  const frustum = new Frustum().setFromProjectionMatrix(
    new Matrix4().multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse,
    ),
  );
  expect(paw.visible).toBe(true);
  expect(!paw.frustumCulled || frustum.intersectsObject(paw)).toBe(true);
});

test("the flat playing pose extends a continuous arm forward while keeping the physical stick and camera framing", async (): Promise<void> => {
  const proxy = await loadFirstPersonModel();
  for (const species of ["otter", "beaver"] as const) {
    const asset = await loadCharacterModel(species);
    for (const hand of ["right", "left"] as const) {
      const scene = new Scene();
      const view = createSwimmerView(proxy.scene, 0, scene);
      const avatar = createAvatar(asset.scene, asset.animations);
      view.avatar = avatar;
      scene.add(avatar.root);
      const state = createSimulation("2-3-1", "2-3-1", "playground", 180, hand);
      const player = state.players.at(0);
      const side = hand === "right" ? "R" : "L";
      const arm = avatar.arms.get(side);
      if (!player || !arm) throw new Error("Missing playing rig");
      for (const unused of Array.from({ length: 90 })) {
        void unused;
        stepSimulation(state, freshControls(), STEP);
        poseSwimmer(view, player, state.time, true, 1, false);
      }
      const before = player.position.clone();
      const shoulder = arm.upper.getWorldPosition(new Vector3());
      const elbow = arm.lower.getWorldPosition(new Vector3());
      const paw = arm.paw.getWorldPosition(new Vector3());
      expect(avatar.model.rotation.x).toBeCloseTo(0, 7);
      expect(avatar.root.position.y).toBeLessThan(0.15);
      expect(
        Math.hypot(
          avatar.root.position.x - player.position.x,
          avatar.root.position.z - player.position.z,
        ),
      ).toBeLessThan(0.04);
      expect(shoulder.z - paw.z).toBeGreaterThan(0.3);
      expect(Math.abs(shoulder.y - paw.y)).toBeLessThan(0.07);
      expect(elbow.y).toBeGreaterThan((shoulder.y + paw.y) / 2 + 0.01);
      const chest = avatar.bones.get("chest"),
        pelvis = avatar.bones.get("pelvis");
      if (!chest || !pelvis) throw new Error("Missing torso");
      expect(
        Math.abs(
          chest.getWorldPosition(new Vector3()).y -
            pelvis.getWorldPosition(new Vector3()).y,
        ),
      ).toBeLessThan(0.02);

      poseSwimmer(view, player, state.time, true, 1, true);
      expect(view.root.visible).toBe(false);
      expect(
        arm.paw.getWorldPosition(new Vector3()).distanceTo(paw),
      ).toBeLessThan(0.00001);
      const visible: Mesh[] = [];
      avatar.root.traverseVisible((object): void => {
        if (object instanceof Mesh && object !== view.stick)
          visible.push(object);
      });
      expect(visible.map((mesh) => mesh.name)).toEqual([
        `FirstPersonArm${side}`,
      ]);
      const camera = new PerspectiveCamera(77, 1.5, 0.01, 100);
      camera.position.copy(player.position).add(CAMERA_OFFSET);
      camera.rotation.order = "YXZ";
      camera.rotation.set(-0.5, player.yaw, 0);
      camera.updateMatrixWorld(true);
      for (const point of [
        ...STICK_EDGE.map(
          ([x, z]): Vector3 => view.stick.localToWorld(new Vector3(x, 0, z)),
        ),
        state.puck.position.clone(),
        view.stick.localToWorld(STICK_GRIP.clone()),
      ]) {
        point.project(camera);
        expect(Math.abs(point.x)).toBeLessThan(0.9);
        expect(Math.abs(point.y)).toBeLessThan(0.9);
      }
      expect(player.position.distanceTo(before)).toBe(0);
      player.position.y = 0.9;
      poseSwimmer(view, player, state.time, true, 1, true);
      expect(avatar.root.visible).toBe(false);
      expect(view.stick.visible).toBe(false);
      poseSwimmer(view, player, state.time, true, 1, false);
      expect(avatar.root.visible).toBe(true);
      expect(view.stick.visible).toBe(true);
    }
  }
});

test("wrists follow paw width and flat flippers taper from a wide base", async () => {
  for (const species of CHARACTER_SPECIES) {
    const asset = await loadCharacterModel(species);
    const avatar = createAvatar(asset.scene, asset.animations);
    const arm = avatar.firstPersonArms.get("R");
    const palm = arm?.profile.find(([t]) => t === 1);
    if (!arm || !palm) throw new Error(`Missing ${species} palm`);
    const forearm = arm.profile.filter(([t]) => t > 0.7 && t < 1);
    for (const [, width] of forearm)
      expect(width).toBeGreaterThan(palm[1] * 0.85);
    if (!["penguin", "puffin", "walrus", "dolphin"].includes(species)) continue;
    const [, base, depth] = forearm[0];
    expect(base).toBeGreaterThan(palm[1] * 2);
    expect(base).toBeGreaterThan(depth * 2);
    for (let i = 1; i < forearm.length; i++)
      expect(forearm[i][1]).toBeLessThan(forearm[i - 1][1]);
  }
});

test("the elbow settles at the same rate across frame rates while the palm tracks the grip", async (): Promise<void> => {
  const asset = await loadCharacterModel("otter");
  const avatar = createAvatar(asset.scene, asset.animations);
  const view = createSwimmerView(
    (await loadFirstPersonModel()).scene,
    0,
    new Scene(),
  );
  view.avatar = avatar;
  const state = createSimulation("2-3-1", "2-3-1", "playground");
  const player = state.players[0];
  poseSwimmer(view, player, state.time, true, 1, true);
  const arm = avatar.firstPersonArms.get("R");
  if (!arm) throw new Error("Missing playing arm");
  const camera = new PerspectiveCamera(77, 1.5, 0.045, 100);
  camera.position.copy(player.position).add(CAMERA_OFFSET);
  camera.rotation.set(-0.5, player.yaw, 0, "YXZ");
  const positions = arm.mesh.geometry.getAttribute("position");
  const sides = positions.count / arm.profile.length;
  const center = (at: number): Vector3 => {
    const first = arm.profile.findIndex(([t]) => t === at) * sides;
    const midpoint = new Vector3()
      .fromBufferAttribute(positions, first)
      .lerp(
        new Vector3().fromBufferAttribute(positions, first + sides / 2),
        0.5,
      );
    return arm.mesh.localToWorld(midpoint);
  };
  const grip = arm.paw.localToWorld(arm.grip.clone());
  const sample = (time: number, reverseCurl = 0): Vector3 => {
    updateFirstPersonArms(avatar.firstPersonArms, camera, {
      time,
      phase: 0,
      effort: 0,
      reverseCurl,
    });
    expect(center(1).distanceTo(grip)).toBeLessThan(0.00001);
    return center(0.52);
  };
  const settled = sample(0);
  const bend = sample(0, 1).x - settled.x;
  expect(bend).toBeGreaterThan(0.06);
  expect(bend).toBeLessThan(0.13);
  expect(sample(0).distanceTo(settled)).toBeLessThan(0.00001);
  const turn = (fps: number): Vector3 => {
    camera.rotation.y = player.yaw + 0.1;
    sample(1);
    camera.rotation.y = player.yaw;
    const first = sample(1 + 1 / fps);
    expect(first.distanceTo(settled)).toBeGreaterThan(0.005);
    expect(sample(1 + 1 / fps).distanceTo(first)).toBeLessThan(0.00001);
    for (let i = 2; i < fps / 10; i++) sample(1 + i / fps);
    const later = sample(1.1);
    expect(later.distanceTo(settled)).toBeLessThan(first.distanceTo(settled));
    expect(sample(2).distanceTo(settled)).toBeLessThan(0.00001);
    return later;
  };
  expect(turn(30).distanceTo(turn(120))).toBeLessThan(0.00001);
});

test("the visible paw rests on the same stick handle in both views for either hand", async (): Promise<void> => {
  const proxy = await loadFirstPersonModel();
  for (const species of CHARACTER_SPECIES) {
    const asset = await loadCharacterModel(species);
    for (const handedness of ["left", "right"] as const) {
      const scene = new Scene();
      const view = createSwimmerView(proxy.scene, 0, scene);
      const avatar = createAvatar(asset.scene, asset.animations, {
        species,
        team: 0,
      });
      view.avatar = avatar;
      scene.add(avatar.root);
      const state = createSimulation(
        "2-3-1",
        "2-3-1",
        "playground",
        180,
        handedness,
      );
      const player = state.players[0];
      const side = handedness === "right" ? "R" : "L";
      const arm = avatar.firstPersonArms.get(side);
      if (!arm) throw new Error(`Missing ${species} arm`);
      const point = new Vector3();
      // Sample only the handle under the paw. The other end of the stick curves away.
      const contact = (mesh: Mesh): number => {
        const positions = mesh.geometry.getAttribute("position");
        let minimum = Infinity;
        for (let i = 0; i < positions.count; i++) {
          mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld);
          view.stick.worldToLocal(point).sub(STICK_GRIP);
          if (point.x ** 2 + point.z ** 2 < 0.018 ** 2)
            minimum = Math.min(minimum, point.y);
        }
        return minimum;
      };
      for (let frame = 0; frame < 90; frame++)
        stepSimulation(state, freshControls(), STEP);
      poseSwimmer(view, player, state.time, true, 1, false);
      const before = arm.paw.getWorldPosition(new Vector3());
      const body = avatar.model.getObjectByName("ContinuousCharacterMesh");
      if (!(body instanceof SkinnedMesh)) throw new Error("Missing coat");
      expect(body.visible).toBe(true);
      const contactHeight = contact(body);
      expect(contactHeight).toBeGreaterThan(0);
      expect(contactHeight).toBeLessThanOrEqual(0.011);
      avatar.model.traverseVisible((mesh) => {
        expect(mesh.name).not.toMatch(/Mitten|Cuff|FirstPersonArm/);
      });
      poseSwimmer(view, player, state.time, true, 1, true);
      expect(body.visible).toBe(false);
      expect(arm.mesh.visible).toBe(true);
      const camera = new PerspectiveCamera(100, 390 / 844, 0.045, 100);
      camera.position.copy(player.position).add(CAMERA_OFFSET);
      for (const pitch of [-1.2, -0.5, 0.3]) {
        camera.rotation.set(pitch, player.yaw, 0, "YXZ");
        updateFirstPersonArms(avatar.firstPersonArms, camera, avatar.motion);
        expect(
          arm.paw.getWorldPosition(new Vector3()).distanceTo(before),
        ).toBeLessThan(0.00001);
        const palmHeight = contact(arm.mesh);
        expect(palmHeight).toBeGreaterThan(0);
        expect(palmHeight).toBeLessThanOrEqual(0.011);
        const positions = arm.mesh.geometry.getAttribute("position");
        const normals = arm.mesh.geometry.getAttribute("normal");
        for (let i = 0; i < positions.count; i++) {
          point.fromBufferAttribute(normals, i);
          expect(point.length()).toBeCloseTo(1, 5);
          if (i < 24) {
            arm.mesh.localToWorld(point.fromBufferAttribute(positions, i));
            expect(camera.worldToLocal(point).z).toBeGreaterThan(0.1);
          }
        }
        expect(arm.mesh.geometry.getIndex()?.count).toBeLessThan(2500);
      }
    }
  }
});
