import {
  DataTexture,
  LinearFilter,
  type Material,
  Mesh,
  MeshStandardMaterial,
  MeshToonMaterial,
  type Object3D,
  RGBAFormat,
} from "three";
import { sampleCharacterRamp } from "./character-look";
import {
  characterSurfaceFragment,
  characterSurfaceVertex,
} from "./character-surface";
import type { CharacterSpecies } from "./characters";
import { surfaceTexture } from "./painted-surface";

const rampSize = 128;
const gradient = new DataTexture(
  Uint8Array.from(
    Array.from({ length: rampSize }, (_, index): number[] => [
      ...sampleCharacterRamp(index / (rampSize - 1)).map((channel): number =>
        Math.round(channel * 255),
      ),
      255,
    ]).flat(),
  ),
  rampSize,
  1,
  RGBAFormat,
);
gradient.minFilter = LinearFilter;
gradient.magFilter = LinearFilter;
gradient.needsUpdate = true;

export const applyCharacterStyle = (
  model: Object3D,
  look: "soft" | "standard" = "soft",
  species: CharacterSpecies = "otter",
): Material[] => {
  const converted = new Map<Material, Material>();
  const convert = (source: Material): Material => {
    const existing = converted.get(source);
    if (existing) return existing;
    if (
      look === "standard" ||
      !(source instanceof MeshStandardMaterial) ||
      source.userData.otterpuck_shading !== "soft-toon" ||
      /^(Eyes|Pupils|Nose)$/.test(source.name)
    )
      return source;
    const material = new MeshToonMaterial({
      color: source.color,
      vertexColors: source.vertexColors,
      map: source.map,
      gradientMap: gradient,
      emissive: 0x000000,
      emissiveIntensity: 0,
      side: source.side,
      transparent: source.transparent,
      opacity: source.opacity,
    });
    const coat = /^(Fur|Paw fur|Ear inner)$/.test(source.name);
    const satin = /^(Cap|Team|Team seam|Beak|Ivory)$/.test(source.name);
    material.onBeforeCompile = (shader): void => {
      if (coat) {
        shader.uniforms.uPaint = { value: surfaceTexture() };
        shader.vertexShader =
          `${characterSurfaceVertex}\n${shader.vertexShader}`.replace(
            "#include <begin_vertex>",
            `#include <begin_vertex>
#ifdef USE_SKINNING
  vCoatPosition = position;
  vCoatNormal = normal;
#else
  vCoatPosition = armRestPosition;
  vCoatNormal = vec3(armRestPosition.xy, 0.) * 20.;
#endif`,
          );
        shader.fragmentShader =
          `${characterSurfaceFragment(species)}\n${shader.fragmentShader}`
            .replace(
              "#include <color_fragment>",
              `#include <color_fragment>
float detailFade = 1. - smoothstep(.0015, .008, length(fwidth(vCoatPosition)));
vec3 paint = coatPaint(vCoatPosition);
float relief = paint.y;
float wash = mix(paint.x,paint.z,.34 * detailFade);
diffuseColor.rgb *= mix(vec3(.86,.87,.93), vec3(1.21,1.17,1.08), wash);
diffuseColor.rgb *= 1. + (relief - .5) * .22 * detailFade;`,
            )
            .replace(
              "#include <normal_fragment_maps>",
              `#include <normal_fragment_maps>
vec3 surfaceX = dFdx(-vViewPosition), surfaceY = dFdy(-vViewPosition);
vec3 crossX = cross(surfaceY, normal), crossY = cross(normal, surfaceX);
float determinant = dot(surfaceX, crossX);
vec3 reliefGradient = sign(determinant) * (dFdx(relief) * crossX + dFdy(relief) * crossY);
normal = normalize(max(abs(determinant), 1e-10) * normal - reliefGradient * .00008 * detailFade);`,
            );
      }
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <gradientmap_pars_fragment>",
          `uniform sampler2D gradientMap;
vec3 getGradientIrradiance(vec3 surfaceNormal, vec3 lightDirection) {
  float coordinate = dot(surfaceNormal, lightDirection) * 0.5 + 0.5;
  return texture2D(gradientMap, vec2(coordinate, 0.5)).rgb;
}`,
        )
        .replace(
          "#include <opaque_fragment>",
          `vec3 eye = normalize(vViewPosition);
float facing = clamp(dot(nonPerturbedNormal, eye), 0., 1.);
float edge = clamp(fwidth(facing) * 1.8, .105, .31);
float ink = 1. - smoothstep(edge * .48, edge + .09, facing);
${
  coat
    ? `vec3 bounce = diffuseColor.rgb * .24 + vec3(.009,.011,.014);
  outgoingLight += bounce * (1. - min(outgoingLight, vec3(1.)));`
    : ""
}
#if NUM_DIR_LIGHTS > 0
  vec3 key = directionalLights[0].direction;
  float backlight = smoothstep(-.45,.8,dot(normal, key));
  float rim = 1. - smoothstep(.22,.56,facing);
  outgoingLight += (vec3(.018,.045,.062) + diffuseColor.rgb * .26) * rim * backlight;
${
  satin
    ? `float shine = max(0., dot(normal, normalize(key + eye)));
  outgoingLight += vec3(1.,.94,.82) * (.066 * pow(shine, 10.) + .135 * smoothstep(.966,.991,shine));`
    : ""
}
#endif
outgoingLight = mix(outgoingLight, outgoingLight * vec3(.14,.12,.19) + vec3(.008,.009,.017), ink * .93);
#include <opaque_fragment>`,
        );
    };
    material.customProgramCacheKey = (): string =>
      `otterpuck-painted-surface-8:${coat ? species : "plain"}:${satin}`;
    material.name = source.name;
    material.userData = { ...source.userData };
    converted.set(source, material);
    return material;
  };
  model.traverse((object: Object3D): void => {
    if (!(object instanceof Mesh)) return;
    object.material = Array.isArray(object.material)
      ? object.material.map(convert)
      : convert(object.material);
  });
  return [...converted.values()];
};

export const isGlove = (name: string): boolean =>
  /^GripPaw[LR](?:Mitten|Cuff)$/.test(name);
