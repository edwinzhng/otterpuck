import { expect, test } from "bun:test";
import { Box3, Mesh, Ray, Scene, SkinnedMesh, Triangle, Vector3 } from "three";
import { createAvatar, poseAvatar } from "./avatar";
import { CHARACTER_SPECIES } from "./characters";
import { createSimulation, stepSimulation } from "./simulation";
import { STICK_GRIP } from "./stick";
import {
  loadCharacterModel,
  loadFirstPersonModel,
} from "./test-support/assets";
import { freshControls, STEP } from "./types";
import { createSwimmerView, poseSwimmer } from "./world";

test("character exports retain equipment for either stick hand", async (): Promise<void> => {
  for (const species of CHARACTER_SPECIES) {
    const asset = await loadCharacterModel(species);
    for (const side of ["L", "R"]) {
      for (const part of ["Cuff", "Mitten"]) {
        const equipment = asset.scene.getObjectByName(`GripPaw${side}${part}`);
        expect(equipment).toBeInstanceOf(SkinnedMesh);
      }
    }
  }
});

test("walrus tusks stay outside the paw's grip envelope and stick", async (): Promise<void> => {
  const asset = await loadCharacterModel("walrus");
  const proxy = await loadFirstPersonModel();
  for (const hand of ["left", "right"] as const) {
    const avatar = createAvatar(asset.scene, asset.animations);
    const view = createSwimmerView(proxy.scene, 0, new Scene());
    view.avatar = avatar;
    const state = createSimulation("2-3-1", "2-3-1", "playground", 180, hand);
    const player = state.players[0];
    if (!player) throw new Error("Player missing");
    const ivory: SkinnedMesh[] = [];
    avatar.model.traverse((object): void => {
      if (
        object instanceof SkinnedMesh &&
        !Array.isArray(object.material) &&
        object.material.name === "Ivory"
      )
        ivory.push(object);
    });
    expect(ivory.length).toBeGreaterThan(0);
    // The optional padding is hidden in play but encloses the whole gripping paw.
    const envelope = avatar.model.getObjectByName(
      `GripPaw${hand === "right" ? "R" : "L"}Mitten`,
    );
    if (!(envelope instanceof Mesh)) throw new Error("Grip envelope missing");
    for (const controls of [
      freshControls(),
      { ...freshControls(), forward: 1 },
      { ...freshControls(), forward: 1, vertical: -1 },
      { ...freshControls(), curl: 1 },
      { ...freshControls(), curl: -1 },
    ]) {
      if (controls.vertical < 0) {
        player.position.y = 1.3;
        player.previous.copy(player.position);
      }
      for (let frame = 0; frame < 240; frame++) {
        stepSimulation(state, controls, STEP);
        poseSwimmer(view, player, state.time, true);
        avatar.root.updateMatrixWorld(true);
        for (const obstacle of [envelope, view.stick]) {
          const geometry = obstacle.geometry;
          const count =
            geometry.index?.count ?? geometry.getAttribute("position").count;
          const triangles: Triangle[] = [];
          const bounds = new Box3();
          for (let index = 0; index < count; index += 3) {
            const points = [0, 1, 2].map((corner): Vector3 => {
              const vertex =
                geometry.index?.getX(index + corner) ?? index + corner;
              const point = obstacle
                .getVertexPosition(vertex, new Vector3())
                .applyMatrix4(obstacle.matrixWorld);
              bounds.expandByPoint(point);
              return point;
            });
            triangles.push(new Triangle(points[0], points[1], points[2]));
          }
          const ray = new Ray(
            new Vector3(),
            new Vector3(1, 0.137, 0.319).normalize(),
          );
          const hit = new Vector3();
          for (const mesh of ivory) {
            for (
              let index = 0;
              index < mesh.geometry.getAttribute("position").count;
              index++
            ) {
              mesh
                .getVertexPosition(index, ray.origin)
                .applyMatrix4(mesh.matrixWorld);
              if (!bounds.containsPoint(ray.origin)) continue;
              const crossings = triangles.filter(
                (triangle): boolean =>
                  ray.intersectTriangle(
                    triangle.a,
                    triangle.b,
                    triangle.c,
                    false,
                    hit,
                  ) !== null,
              ).length;
              expect(
                crossings % 2,
                `${hand} ivory vertex ${index} intersects ${obstacle.name || "stick"} at ${state.time}: ${obstacle.worldToLocal(ray.origin.clone()).toArray()}`,
              ).toBe(0);
            }
          }
        }
      }
    }
  }
}, 10_000);

test("head skin cannot be pulled by either arm", async (): Promise<void> => {
  for (const species of CHARACTER_SPECIES) {
    const asset = await loadCharacterModel(species);
    let headVertices = 0;
    asset.scene.traverse((object): void => {
      if (!(object instanceof SkinnedMesh)) return;
      const indices = object.geometry.getAttribute("skinIndex");
      const weights = object.geometry.getAttribute("skinWeight");
      for (let vertex = 0; vertex < indices.count; vertex++) {
        let headWeight = 0;
        let armWeight = 0;
        for (let component = 0; component < 4; component++) {
          const bone =
            object.skeleton.bones[indices.getComponent(vertex, component)];
          const weight = weights.getComponent(vertex, component);
          if (bone?.name === "head") headWeight += weight;
          if (/^(arm|forearm|paw)[._]?[LR]$/.test(bone?.name ?? ""))
            armWeight += weight;
        }
        if (headWeight > 0.01) {
          headVertices++;
          expect(armWeight).toBeLessThan(0.01);
        }
      }
    });
    expect(headVertices).toBeGreaterThan(0);
  }
});

test("the paw passes clear of the jaw during a cross-body dummy", async (): Promise<void> => {
  const asset = await loadCharacterModel("raccoon");
  const view = createSwimmerView(
    (await loadFirstPersonModel()).scene,
    0,
    new Scene(),
  );
  const avatar = createAvatar(asset.scene, asset.animations);
  view.avatar = avatar;
  const arm = avatar.firstPersonArms.get("R");
  if (!arm) throw new Error("Missing gripping arm");
  const state = createSimulation("2-3-1", "2-3-1", "playground", 180, "right");
  const player = state.players[0];
  const point = new Vector3();
  let gap = Infinity;
  for (let frame = 0; frame < 180; frame++) {
    stepSimulation(
      state,
      { ...freshControls(), forward: 1, dummy: -1, lateral: -1 },
      STEP,
    );
    poseSwimmer(view, player, state.time, true, 1, false);
    if (frame % 6) continue;
    const center = arm.paw.localToWorld(arm.grip.clone());
    avatar.model.traverseVisible((mesh): void => {
      if (!(mesh instanceof SkinnedMesh)) return;
      const indices = mesh.geometry.getAttribute("skinIndex");
      const head = mesh.skeleton.bones.findIndex(
        (bone) => bone.name === "head",
      );
      for (let i = 0; i < indices.count; i++) {
        if (indices.getX(i) !== head) continue;
        mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld);
        gap = Math.min(gap, center.distanceTo(point));
      }
    });
  }
  expect(Number.isFinite(gap)).toBe(true);
  expect(gap).toBeGreaterThan(0.04);
});

test("the free paw sculls gently at rest and stays forward through a sprint", async (): Promise<void> => {
  const proxy = await loadFirstPersonModel();
  for (const species of CHARACTER_SPECIES) {
    const asset = await loadCharacterModel(species);
    for (const hand of ["left", "right"] as const) {
      const avatar = createAvatar(asset.scene, asset.animations);
      const view = createSwimmerView(proxy.scene, 0, new Scene());
      const state = createSimulation("2-3-1", "2-3-1", "playground", 180, hand);
      const player = state.players[0];
      const freeArm = avatar.arms.get(hand === "right" ? "L" : "R");
      if (!player || !freeArm) throw new Error("Missing swimmer arm");
      player.position.y = 1.5;
      player.previous.copy(player.position);
      const rest = new Box3();
      const previous = freeArm.lower.quaternion.clone();
      for (let frame = 0; frame < 480; frame++) {
        const forward = frame >= 120 && frame < 420 ? 1 : 0;
        const sprint = frame >= 240 && frame < 420;
        stepSimulation(state, { ...freshControls(), forward, sprint }, STEP);
        poseSwimmer(view, player, state.time, true);
        poseAvatar(avatar, player, view.stick, state.time, 1);
        const shoulder = avatar.model.worldToLocal(
          freeArm.upper.getWorldPosition(new Vector3()),
        );
        const paw = avatar.model.worldToLocal(
          freeArm.paw.getWorldPosition(new Vector3()),
        );
        if (frame < 120) rest.expandByPoint(paw);
        if (frame > 0)
          expect(freeArm.lower.quaternion.angleTo(previous)).toBeLessThan(
            0.055,
          );
        previous.copy(freeArm.lower.quaternion);
        expect(paw.z).toBeLessThan(shoulder.z - 0.03);
        expect(paw.distanceTo(shoulder)).toBeLessThan(0.2);
      }
      expect(rest.max.x - rest.min.x).toBeGreaterThan(0.004);
      expect(rest.max.x - rest.min.x).toBeLessThan(0.012);
    }
  }
});

test("rendering a frozen bank repeatedly cannot add bends or stretch the grip", async (): Promise<void> => {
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
  for (let frame = 0; frame < 120; frame++) {
    stepSimulation(
      state,
      { ...freshControls(), forward: 1, yawDelta: STEP * 1.8 },
      STEP,
    );
    poseSwimmer(view, player, state.time, true, 1, false);
  }
  const frozen = [...avatar.bones.values()].map((bone) => ({
    bone,
    transform: bone.matrixWorld.clone(),
  }));
  for (let frame = 0; frame < 60; frame++)
    poseSwimmer(view, player, state.time, true, 1, false);
  for (const { bone, transform } of frozen)
    for (const [index, value] of transform.elements.entries())
      expect(bone.matrixWorld.elements[index], bone.name).toBeCloseTo(value, 6);
});

test("the resting head settles into the shoulders and eases back to the authored stroke", async (): Promise<void> => {
  const proxy = await loadFirstPersonModel();
  for (const species of CHARACTER_SPECIES) {
    const asset = await loadCharacterModel(species);
    const view = createSwimmerView(proxy.scene, 0, new Scene());
    view.avatar = createAvatar(asset.scene, asset.animations);
    const head = view.avatar.bones.get("head");
    if (!head) throw new Error("Head missing");
    const original = head.position.clone();
    const previous = original.clone();
    const state = createSimulation("2-3-1", "2-3-1", "playground");
    const player = state.players[0];
    player.position.y = 1.2;
    player.previous.copy(player.position);
    for (let frame = 0; frame < 240; frame++) {
      const forward = frame < 30 ? 0 : 1;
      stepSimulation(state, { ...freshControls(), forward }, STEP);
      poseSwimmer(view, player, state.time, true, 1, false);
      if (frame > 0)
        expect(head.position.distanceTo(previous)).toBeLessThan(0.003);
      if (!forward) {
        expect(original.y - head.position.y).toBeGreaterThan(0.025);
        expect(head.position.z - original.z).toBeGreaterThan(0.01);
        const gaze = new Vector3(0, 1, 0).transformDirection(head.matrixWorld);
        expect(Math.abs(gaze.y)).toBeLessThan(0.03);
      }
      previous.copy(head.position);
    }
    expect(head.position.distanceTo(original)).toBeLessThan(0.0001);
  }
});

test("the mask follows the authored banking arc through turns in both directions", async (): Promise<void> => {
  const asset = await loadCharacterModel("otter");
  const proxy = await loadFirstPersonModel();
  const up = new Vector3(0, 1, 0);
  const gaze = new Vector3();
  for (const direction of [-1, 1]) {
    const view = createSwimmerView(proxy.scene, 0, new Scene());
    view.avatar = createAvatar(asset.scene, asset.animations);
    const head = view.avatar.bones.get("head");
    if (!head) throw new Error("Head missing");
    const state = createSimulation("2-3-1", "2-3-1", "playground");
    const player = state.players[0];
    player.position.y = 1.2;
    player.previous.copy(player.position);
    let peakLead = 0;
    let peakLift = 0;
    const previous = new Vector3();
    for (let frame = 0; frame < 360; frame++) {
      stepSimulation(
        state,
        { ...freshControls(), forward: 1, yawDelta: direction * STEP * 3 },
        STEP,
      );
      poseSwimmer(view, player, state.time, true, 1, false);
      if (frame < 90) continue;
      // The authored head points along local +Y. Measure it in the player's heading frame.
      gaze
        .copy(up)
        .transformDirection(head.matrixWorld)
        .applyAxisAngle(up, -player.yaw);
      const lead = direction * Math.atan2(-gaze.x, -gaze.z);
      expect(lead).toBeGreaterThan(0);
      if (frame > 90) expect(previous.angleTo(gaze)).toBeLessThan(0.03);
      previous.copy(gaze);
      peakLead = Math.max(peakLead, lead);
      peakLift = Math.max(peakLift, gaze.y);
    }
    expect(peakLead).toBeCloseTo(0.71, 1);
    expect(peakLift).toBeCloseTo(0.5, 1);
  }
});

test("the rising swimmer's gaze stays aligned with the ascent", async (): Promise<void> => {
  const asset = await loadCharacterModel("otter");
  const view = createSwimmerView(
    (await loadFirstPersonModel()).scene,
    0,
    new Scene(),
  );
  view.avatar = createAvatar(asset.scene, asset.animations);
  const head = view.avatar.bones.get("head");
  if (!head) throw new Error("Head missing");
  const state = createSimulation("2-3-1", "2-3-1", "playground");
  const player = state.players[0];
  const gaze = new Vector3();
  let highest = 0;
  for (let frame = 0; frame < 240; frame++) {
    stepSimulation(
      state,
      { ...freshControls(), forward: 1, vertical: 1 },
      STEP,
    );
    poseSwimmer(view, player, state.time, true, 1, false);
    gaze.set(0, 1, 0).transformDirection(head.matrixWorld);
    highest = Math.max(highest, gaze.y);
  }
  expect(highest).toBeGreaterThan(0.4);
  expect(Math.asin(gaze.y)).toBeCloseTo(player.bodyPitch, 1);
});

test("the stroke eases into a sprint and resumes after an off-camera turn without a false bank", async (): Promise<void> => {
  const asset = await loadCharacterModel("otter");
  const avatar = createAvatar(asset.scene, asset.animations);
  const view = createSwimmerView(
    (await loadFirstPersonModel()).scene,
    0,
    new Scene(),
  );
  view.avatar = avatar;
  const player = createSimulation("2-3-1", "2-3-1", "playground").players[0];
  player.velocity.set(0, 0, -1.5);
  player.kick = 1;
  const frame = (time: number): number => {
    const before = avatar.motion.phase;
    poseSwimmer(view, player, time, true, 1, false);
    return (1 + avatar.motion.phase - before) % 1;
  };
  for (let i = 0; i < 120; i++) frame(i / 60);
  const cruising = frame(2);
  player.sprint = true;
  const start = frame(2 + 1 / 60);
  for (let i = 2; i < 60; i++) frame(2 + i / 60);
  const sprinting = frame(3);
  expect(start).toBeGreaterThan(cruising);
  expect(start).toBeLessThan(cruising * 1.1);
  expect(sprinting).toBeGreaterThan(cruising * 1.25);
  player.yaw += Math.PI;
  player.velocity.set(0, 0, 0);
  player.kick = 0;
  player.sprint = false;
  frame(8);
  expect(avatar.model.rotation.z).toBeCloseTo(0, 5);
  expect(avatar.motion.actions.get("Float")?.getEffectiveWeight()).toBeCloseTo(
    1,
    5,
  );
});

test("reverse curls bend the elbow outside the shoulder-to-grip line for either paw", async (): Promise<void> => {
  const proxy = await loadFirstPersonModel();
  for (const species of CHARACTER_SPECIES) {
    const asset = await loadCharacterModel(species);
    for (const hand of ["left", "right"] as const) {
      const view = createSwimmerView(proxy.scene, 0, new Scene());
      const avatar = createAvatar(asset.scene, asset.animations);
      view.avatar = avatar;
      const state = createSimulation("2-3-1", "2-3-1", "playground", 180, hand);
      const player = state.players[0];
      const arm = avatar.arms.get(hand === "right" ? "R" : "L");
      if (!arm) throw new Error("Arm missing");
      const controls = { ...freshControls(), curl: -1 };
      for (let frame = 0; frame < 120; frame++) {
        stepSimulation(state, controls, STEP);
        poseSwimmer(view, player, state.time, true, 1, false);
      }
      const shoulder = arm.upper.getWorldPosition(new Vector3());
      const elbow = arm.lower.getWorldPosition(new Vector3());
      const paw = arm.paw.getWorldPosition(new Vector3());
      const bend = elbow
        .sub(shoulder.lerp(paw, 0.5))
        .applyAxisAngle(new Vector3(0, 1, 0), -player.yaw);
      expect(bend.x * (hand === "right" ? 1 : -1), species).toBeGreaterThan(
        0.02,
      );
    }
  }
});

test("characters retain stick grip, shoulder origins and floor clearance", async (): Promise<void> => {
  const proxy = await loadFirstPersonModel();
  for (const species of CHARACTER_SPECIES) {
    const asset = await loadCharacterModel(species);
    for (const hand of ["left", "right"] as const) {
      const avatar = createAvatar(asset.scene, asset.animations);
      const view = createSwimmerView(proxy.scene, 0, new Scene());
      const state = createSimulation("2-3-1", "2-3-1", "playground", 180, hand);
      const player = state.players.at(0);
      if (!player) throw new Error("Player missing");
      const arm = avatar.arms.get(hand === "right" ? "R" : "L");
      if (!arm) throw new Error("Arm missing");
      const offset =
        species === "walrus"
          ? 0.021
          : ["penguin", "puffin", "dolphin"].includes(species)
            ? 0.017
            : 0.03;
      const shoulder = arm.upper.position.clone();
      for (const controls of [
        freshControls(),
        { ...freshControls(), forward: 1 },
        { ...freshControls(), forward: 1, vertical: 1 },
        { ...freshControls(), forward: 1, vertical: -1 },
        { ...freshControls(), forward: 1, sprint: true },
        { ...freshControls(), curl: 1 },
        { ...freshControls(), curl: -1 },
        { ...freshControls(), dummy: 1 },
      ]) {
        for (const frame of Array.from(
          { length: 60 },
          (_, index): number => index,
        )) {
          stepSimulation(state, controls, STEP);
          poseSwimmer(view, player, state.time, true);
          poseAvatar(avatar, player, view.stick, state.time, 1);
          const target = view.stick
            .localToWorld(STICK_GRIP.clone())
            .add(
              new Vector3(0, offset, 0).applyQuaternion(view.stick.quaternion),
            );
          expect(
            arm.paw.getWorldPosition(new Vector3()).distanceTo(target),
          ).toBeLessThan(0.003);
          expect(arm.upper.position.distanceTo(shoulder)).toBeLessThan(0.00001);
          expect(arm.upper.scale.x).toBeCloseTo(1, 5);
          expect(arm.upper.scale.z).toBeCloseTo(1, 5);
          expect(arm.upper.scale.y).toBeGreaterThanOrEqual(1);
          expect(arm.upper.scale.y).toBeLessThan(3.1);
          if (Number.isFinite(avatar.maxArmStretch) && player.position.y > 0.8)
            expect(arm.upper.scale.y).toBeLessThan(avatar.maxArmStretch + 0.01);
          expect(arm.lower.position.distanceTo(arm.lowerPosition)).toBeLessThan(
            0.00001,
          );
          if (frame % 20 === 0)
            avatar.model.traverse((object): void => {
              if (!(object instanceof SkinnedMesh) || !object.visible) return;
              object.skeleton.update();
              expect(
                new Box3().setFromObject(object, true).min.y,
              ).toBeGreaterThan(-0.003);
            });
        }
      }
      const swim = avatar.motion.actions.get("Swim"),
        sprint = avatar.motion.actions.get("Sprint");
      if (!swim || !sprint) throw new Error("Swimming clips missing");
      expect(swim.time / swim.getClip().duration).toBeCloseTo(
        sprint.time / sprint.getClip().duration,
        5,
      );
    }
  }
});

test("skipping the hidden legacy rig preserves the authored swimmer and stick pose", async (): Promise<void> => {
  const proxy = await loadFirstPersonModel();
  const asset = await loadCharacterModel("otter");
  const scene = new Scene();
  const baseline = createSwimmerView(proxy.scene, 0, scene);
  const optimized = createSwimmerView(proxy.scene, 0, scene);
  const referenceAvatar = createAvatar(asset.scene, asset.animations);
  const avatar = createAvatar(asset.scene, asset.animations);
  optimized.avatar = avatar;
  const state = createSimulation("2-3-1", "2-3-1", "playground");
  const player = state.players.at(0);
  if (!player) throw new Error("Player missing");
  const legacyFoot = optimized.bones.get("footL");
  const rest = legacyFoot?.quaternion.clone();
  for (const frame of Array.from({ length: 30 }, (_, index): number => index)) {
    stepSimulation(
      state,
      { ...freshControls(), forward: 1, sprint: frame > 15, yawDelta: 0.015 },
      STEP,
    );
    poseSwimmer(baseline, player, state.time, true, 0.5, false);
    poseAvatar(referenceAvatar, player, baseline.stick, state.time, 0.5);
    poseSwimmer(optimized, player, state.time, true, 0.5, false);
    expect(
      optimized.stick.position.distanceTo(baseline.stick.position),
    ).toBeLessThan(0.000001);
    for (const [name, bone] of avatar.bones) {
      const reference = referenceAvatar.bones.get(name);
      if (!reference) throw new Error("Reference bone missing");
      expect(
        bone
          .getWorldPosition(new Vector3())
          .distanceTo(reference.getWorldPosition(new Vector3())),
      ).toBeLessThan(0.000001);
    }
  }
  expect(optimized.root.visible).toBe(false);
  expect(avatar.root.visible).toBe(true);
  expect(legacyFoot?.quaternion.equals(rest ?? legacyFoot.quaternion)).toBe(
    true,
  );
});
