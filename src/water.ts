import {
  Color,
  CubeCamera,
  DoubleSide,
  LinearMipmapLinearFilter,
  Mesh,
  PlaneGeometry,
  type Scene,
  ShaderMaterial,
  WebGLCubeRenderTarget,
  type WebGLRenderer,
} from "three";
import { surfaceTexture } from "./painted-surface";
import { POOL } from "./types";

export type WaterSurface = {
  mesh: Mesh<PlaneGeometry, ShaderMaterial>;
  reflection: WebGLCubeRenderTarget;
  capture: CubeCamera;
};

export const createWater = (): WaterSurface => {
  const reflection = new WebGLCubeRenderTarget(256, {
    generateMipmaps: true,
    minFilter: LinearMipmapLinearFilter,
  });
  const capture = new CubeCamera(0.1, 800, reflection);
  capture.position.set(0, POOL.depth + 0.1, 0);
  const geometry = new PlaneGeometry(POOL.width, POOL.length, 56, 88);
  geometry.rotateX(-Math.PI / 2);
  const material = new ShaderMaterial({
    side: DoubleSide,
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uTint: { value: new Color(0x45c3ce) },
      uReflection: { value: reflection.texture },
      uPaint: { value: surfaceTexture() },
    },
    vertexShader: `
      uniform float uTime;
      varying vec3 vWorld;
      varying vec3 vNormal;
      void main() {
        vec3 p = position;
        float a = p.x * 1.3 + p.z * .45 + uTime * .85;
        float b = p.z * 1.85 - p.x * .72 - uTime * .65;
        float c = p.x * 4.2 + p.z * 3.4 + uTime * 1.1;
        p.y += sin(a) * .014 + sin(b) * .009 + sin(c) * .0015;
        float dx = cos(a) * .0182 - cos(b) * .00648 + cos(c) * .0063;
        float dz = cos(a) * .0063 + cos(b) * .01665 + cos(c) * .0051;
        vNormal = normalize(vec3(-dx, 1., -dz));
        vec4 world = modelMatrix * vec4(p, 1.);
        vWorld = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: `
      uniform samplerCube uReflection;
      uniform sampler2D uPaint;
      uniform vec3 uTint;
      uniform float uTime;
      varying vec3 vWorld;
      varying vec3 vNormal;
      void main() {
        vec3 view = normalize(cameraPosition - vWorld);
        vec2 drift = vec2(.024,-.017) * uTime;
        vec4 swell = texture2D(uPaint, vWorld.xz * .14 + drift);
        vec4 wave = texture2D(uPaint, vWorld.zx * .26 - drift + swell.a * .028);
        vec2 ripple = (vec2(swell.a, wave.a) - .5) * .038;
        vec3 normal = normalize(vNormal + vec3(ripple.x,0.,ripple.y));
        bool below = cameraPosition.y < vWorld.y;
        if (below) normal = -normal;
        float cosine = clamp(dot(view, normal), 0., 1.);
        float fresnel = .02 + .98 * pow(1. - cosine, 5.);
        float snellWindow = smoothstep(.64, .76, cosine);
        float reflectivity = below ? mix(.97, fresnel, snellWindow) : fresnel;
        vec3 direction = reflect(-view, normal);
        vec3 reflection = textureCube(uReflection, direction).rgb;
        vec3 transmission = uTint;
        vec3 color = mix(transmission, reflection * vec3(.72,.97,1.04), reflectivity);
        float glint = pow(max(0., dot(reflect(normalize(vec3(.3,-1.,.25)), normal), view)), 150.);
        float crest = smoothstep(.64,.84,wave.b * swell.a) * smoothstep(.18,.52,cosine);
        color += vec3(.68,.92,1.) * (glint * .52 + crest * .37);
        float alpha = mix(.16, .94, reflectivity);
        gl_FragColor = vec4(color, alpha);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new Mesh(geometry, material);
  mesh.position.y = POOL.depth;
  return { mesh, reflection, capture };
};

export const captureWater = (
  water: WaterSurface,
  renderer: WebGLRenderer,
  scene: Scene,
): void => {
  const fog = scene.fog;
  water.mesh.visible = false;
  scene.fog = null;
  water.capture.update(renderer, scene);
  scene.fog = fog;
  water.mesh.visible = true;
};
