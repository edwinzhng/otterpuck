import {
  Bone,
  Box3,
  Color,
  DirectionalLight,
  HemisphereLight,
  NoToneMapping,
  type Object3D,
  OrthographicCamera,
  Quaternion,
  Scene,
  type Skeleton,
  SkinnedMesh,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
} from "three";
import {
  createCharacterModel,
  disposeCharacterMaterials,
  loadCharacter,
} from "./character-assets";
import {
  applyCharacterVisorReflection,
  createCharacterVisorReflection,
} from "./character-visor";
import { type CharacterSpecies, isCharacterSpecies } from "./characters";
import { previewCacheKey, readPreview, savePreview } from "./preview-cache";
import { revealPreview } from "./preview-reveal";

const images = new Map<CharacterSpecies, string>();
const cacheKeys = new Map<CharacterSpecies, string | undefined>();
const pending = new Set<CharacterSpecies>();
const observed = new WeakSet<Element>();
const visible = new WeakSet<Element>();
let rendering: Promise<void> | undefined;

const posePortrait = (model: Object3D, species: CharacterSpecies): Vector3 => {
  const bones = new Map<string, Bone>();
  model.traverse((object): void => {
    if (object instanceof Bone)
      bones.set(object.name.replaceAll(".", ""), object);
  });
  const head = bones.get("head");
  const upright = Math.PI / 2 - 0.055;
  model.rotation.x = upright;
  head?.rotation.set(-upright, 0.2, 0, "YXZ");
  model.updateMatrixWorld(true);

  const aim = (bone: Bone, direction: Vector3): void => {
    if (!bone.parent) return;
    const local = direction
      .clone()
      .transformDirection(bone.parent.matrixWorld.clone().invert());
    const axis = new Vector3(0, 1, 0).applyQuaternion(bone.quaternion);
    bone.quaternion.premultiply(
      new Quaternion().setFromUnitVectors(axis.normalize(), local.normalize()),
    );
    bone.updateMatrixWorld(true);
  };
  const wide = species === "walrus";
  for (const [side, suffix] of [
    [-1, "L"],
    [1, "R"],
  ] as const) {
    const shoulder = bones.get(`shoulder${suffix}`),
      upper = bones.get(`arm${suffix}`),
      lower = bones.get(`forearm${suffix}`),
      paw = bones.get(`paw${suffix}`);
    if (!shoulder || !upper || !lower || !paw) continue;
    // The swimming rig anchors each paw to the chest for stick control.
    // On the portrait clone it should follow the forearm through the entire pose.
    lower.attach(paw);
    aim(shoulder, new Vector3(side, wide ? -0.1 : -0.46, -0.24));
    aim(
      upper,
      new Vector3(side * (wide ? 0.43 : 0.19), -1, wide ? -0.9 : -0.14),
    );
    aim(
      lower,
      new Vector3(side * (wide ? 0.1 : -0.09), -1, wide ? -1.08 : -0.32),
    );
  }
  const center = new Vector3();
  return head
    ? head.getWorldPosition(center)
    : new Box3().setFromObject(model, true).getCenter(center);
};

const renderPortraits = async (): Promise<void> => {
  await Promise.all(
    [...pending].map(async (species): Promise<void> => {
      const cacheKey = await previewCacheKey(`portrait-v6-${species}`, [
        `/models/characters/${species}.glb`,
      ]);
      cacheKeys.set(species, cacheKey);
      const source = await readPreview(cacheKey);
      if (source) {
        images.set(species, source);
        pending.delete(species);
      }
    }),
  );
  applyPortraits();
  if (!pending.size) return;
  const renderer = new WebGLRenderer({ antialias: true, alpha: true });
  renderer.setSize(384, 384, false);
  renderer.setPixelRatio(1);
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = NoToneMapping;
  renderer.setClearColor(new Color(0xe9f5f8), 0);
  const reflection = createCharacterVisorReflection(renderer);
  try {
    for (const species of pending) {
      pending.delete(species);
      if (
        ![
          ...document.querySelectorAll<HTMLImageElement>(
            "img[data-character-preview]",
          ),
        ].some(
          (image): boolean =>
            image.dataset.characterPreview === species &&
            Boolean(image.parentElement?.checkVisibility()),
        )
      )
        continue;
      try {
        const next = pending.values().next().value;
        if (next) void loadCharacter(next).catch((): void => {});
        const asset = await loadCharacter(species);
        const model = createCharacterModel(asset.scene, species);
        try {
          applyCharacterVisorReflection(model, reflection.texture);
          const center = posePortrait(model, species);
          center.y += species === "walrus" ? -0.025 : 0.015;
          const height = species === "walrus" ? 0.45 : 0.36;
          const camera = new OrthographicCamera(
            -height / 2,
            height / 2,
            height / 2,
            -height / 2,
            0.01,
            20,
          );
          camera.position.copy(center).add(new Vector3(0.9, 0.145, -2.64));
          camera.lookAt(center);
          camera.translateX(species === "walrus" ? 0.003 : 0.01);
          const scene = new Scene();
          scene.add(model, new HemisphereLight(0xe9f8ff, 0x8793ac, 0.85));
          const keyLight = new DirectionalLight(0xffedd7, 2.65);
          keyLight.position.set(-2, 3, -4);
          const rim = new DirectionalLight(0xb1e7ff, 0.55);
          rim.position.set(2, 1, 2);
          scene.add(keyLight, rim);
          await renderer.compileAsync(scene, camera);
          renderer.render(scene, camera);
          images.set(
            species,
            await savePreview(cacheKeys.get(species), renderer.domElement),
          );
          applyPortraits();
        } finally {
          const skeletons = new Set<Skeleton>();
          model.traverse((object): void => {
            if (object instanceof SkinnedMesh) skeletons.add(object.skeleton);
          });
          for (const skeleton of skeletons) skeleton.dispose();
          disposeCharacterMaterials(model);
        }
      } catch (error: unknown) {
        console.warn(`Character preview could not load for ${species}`, error);
      }
      await new Promise<void>((resolve): void => {
        setTimeout(resolve, 0);
      });
    }
  } finally {
    reflection.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }
};

const applyPortraits = (): void => {
  for (const image of document.querySelectorAll<HTMLImageElement>(
    "img[data-character-preview]",
  )) {
    const species = image.dataset.characterPreview;
    const source = isCharacterSpecies(species)
      ? images.get(species)
      : undefined;
    if (source) revealPreview(image, source);
  }
};

export const showCharacterPreviews = async (): Promise<void> => {
  applyPortraits();
  for (const image of document.querySelectorAll<HTMLImageElement>(
    "img[data-character-preview]",
  )) {
    const container = image.parentElement;
    if (!container) continue;
    if (!observed.has(container)) {
      observed.add(container);
      observer.observe(container);
    }
    if (!visible.has(container) || !container.checkVisibility()) continue;
    const species = image.dataset.characterPreview;
    if (!isCharacterSpecies(species)) continue;
    if (!images.has(species)) pending.add(species);
  }
  if (pending.size && !rendering)
    rendering = renderPortraits().finally((): void => {
      rendering = undefined;
    });
  await rendering;
  applyPortraits();
};

const observer = new IntersectionObserver((entries): void => {
  for (const entry of entries) {
    if (entry.isIntersecting) visible.add(entry.target);
    else visible.delete(entry.target);
  }
  if (entries.some((entry): boolean => entry.isIntersecting))
    void showCharacterPreviews().catch(console.warn);
});
