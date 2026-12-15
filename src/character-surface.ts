import type { CharacterSpecies } from "./characters";

const coatPattern = (species: CharacterSpecies): string => {
  switch (species) {
    case "dolphin":
      return "return vec2(.5, .5);";
    case "crocodile":
      return `
      float ridge = texture2D(uPaint,uv * vec2(7.5,9.5)).b;
      return vec2(.64 - ridge * .58, .54 - ridge * .22);`;
    case "walrus":
      return `
      float fold = sin(uv.x * 175. + sin(uv.y * 36.) * 1.4 + wash);
      return vec2(.5 + .21 * fold, wash);`;
    case "penguin":
    case "puffin":
      return `
      vec2 plume = texture2D(uPaint,uv * vec2(1.8,4.9) + wash * .03).rg;
      return mix(vec2(.5),plume,.58);`;
    default:
      return "return texture2D(uPaint, uv * vec2(2.8, 4.6) + wash * .018).gr;";
  }
};

// Keep the brush strokes in bind space as the skin and camera-side wrist deform.
export const characterSurfaceVertex = `
#ifndef USE_SKINNING
attribute vec3 armRestPosition;
#endif
varying vec3 vCoatPosition;
varying vec3 vCoatNormal;
`;

export const characterSurfaceFragment = (species: CharacterSpecies): string => `
uniform sampler2D uPaint;
varying vec3 vCoatPosition;
varying vec3 vCoatNormal;
vec2 coatPattern(vec2 uv, float wash) {
  ${coatPattern(species)}
}
vec3 coatBrush(vec2 uv) {
  float wash = texture2D(uPaint, uv * 1.86).r;
  return vec3(wash, coatPattern(uv, wash));
}
vec3 coatPaint(vec3 p) {
  vec3 weights = vCoatNormal * vCoatNormal;
  weights *= weights;
  weights /= max(.001, weights.x + weights.y + weights.z);
  return coatBrush(p.zy) * weights.x + coatBrush(p.zx) * weights.y + coatBrush(p.yx) * weights.z;
}
`;
