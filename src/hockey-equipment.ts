import {
  type BufferGeometry,
  DoubleSide,
  ExtrudeGeometry,
  LatheGeometry,
  Mesh,
  MeshStandardMaterial,
  Shape,
  Vector2,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { surfaceTexture } from "./painted-surface";
import { PUCK_HEIGHT, PUCK_RADIUS, STICK_OUTLINE } from "./types";

const finish = (material: MeshStandardMaterial, paint: string): void => {
  material.onBeforeCompile = (shader): void => {
    shader.uniforms.uPaint = { value: surfaceTexture() };
    shader.vertexShader =
      `varying vec3 vLocal;\n${shader.vertexShader}`.replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvLocal = position;",
      );
    shader.fragmentShader =
      `uniform sampler2D uPaint; varying vec3 vLocal;\n${shader.fragmentShader}`.replace(
        "#include <color_fragment>",
        `#include <color_fragment>\n${paint}`,
      );
  };
  material.customProgramCacheKey = () => material.name;
};

export const makePuck = (): Mesh => {
  const r = PUCK_RADIUS,
    h = PUCK_HEIGHT;
  const profile = [
    [0, h - 0.001],
    [r - 0.012, h - 0.001],
    [r - 0.01, h],
    [r - 0.004, h],
    [r - 0.001, h - 0.001],
    [r, h - 0.004],
  ];
  const section = [
    ...profile.map(([x, y]) => new Vector2(x, -y)),
    ...profile.reverse().map(([x, y]) => new Vector2(x, y)),
  ];
  const material = new MeshStandardMaterial({
    name: "Puck",
    color: 0xff2863,
    roughness: 0.45,
    emissive: 0x310015,
  });
  finish(
    material,
    `
    float radius = length(vLocal.xz);
    float ring = abs(radius - ${r - 0.011});
    float grain = texture2D(uPaint, vLocal.xz * 9.).g;
    float fade = 1. - smoothstep(.001, .005, fwidth(radius));
    diffuseColor.rgb *= .93 + grain * .14;
    diffuseColor.rgb += vec3(.48,.35,.22) * (1. - smoothstep(.0007,.0023,ring)) * fade;
  `,
  );
  return new Mesh(new LatheGeometry(section, 36), material);
};

const bladeGeometry = (): BufferGeometry => {
  const shape = new Shape();
  const first = STICK_OUTLINE.at(0);
  if (first) shape.moveTo(first[0], -first[1]);
  for (const point of STICK_OUTLINE.slice(1)) shape.lineTo(point[0], -point[1]);
  shape.closePath();
  const geometry = new ExtrudeGeometry(shape, {
    depth: 0.017,
    bevelEnabled: true,
    bevelSize: 0.002,
    bevelThickness: 0.002,
    bevelSegments: 1,
    steps: 1,
  });
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, -0.0085, 0);
  const recess = new Shape();
  recess.moveTo(-0.128, -0.046);
  recess.quadraticCurveTo(-0.135, -0.02, -0.12, 0.005);
  recess.quadraticCurveTo(-0.107, -0.027, -0.074, -0.04);
  recess.quadraticCurveTo(-0.027, -0.053, 0.004, -0.055);
  recess.quadraticCurveTo(0.01, -0.06, -0.016, -0.061);
  recess.quadraticCurveTo(-0.106, -0.065, -0.128, -0.046);
  const inset = new ExtrudeGeometry(recess, {
    depth: 0.001,
    bevelEnabled: true,
    bevelSize: 0.0015,
    bevelThickness: 0.001,
    bevelSegments: 2,
    steps: 1,
  });
  inset.rotateX(-Math.PI / 2);
  inset.translate(0, 0.0105, 0);
  return mergeGeometries([geometry, inset]);
};

let blade: BufferGeometry | undefined;
export const makeStick = (): Mesh => {
  const material = new MeshStandardMaterial({
    name: "Stick",
    color: 0x161b27,
    roughness: 0.46,
    side: DoubleSide,
  });
  finish(
    material,
    `
    float weave = texture2D(uPaint, vLocal.xz * vec2(2.5, 9.)).g;
    float bevel = smoothstep(.009,.0105,abs(vLocal.y));
    float inlay = smoothstep(.0106,.012,vLocal.y);
    diffuseColor.rgb *= .58 + .42 * bevel + .26 * (weave - .5);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.12,.19,.21), inlay * .41);
  `,
  );
  blade ??= bladeGeometry();
  return new Mesh(blade, material);
};
