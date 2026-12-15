import {
  BackSide,
  BoxGeometry,
  type Color,
  Mesh,
  ShaderMaterial,
  type Texture,
} from "three";
import type { ArenaId } from "./arena-catalog";
import { surfaceTexture } from "./painted-surface";

export const createPaintedSky = (
  panorama: Texture,
  air: Color,
  id: ArenaId,
): Mesh<BoxGeometry, ShaderMaterial> => {
  const material = new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    toneMapped: false,
    defines: { CITY: id === "city", AURORA: id === "glacier" },
    uniforms: {
      uSky: { value: panorama },
      uAir: { value: air },
      uPaint: { value: surfaceTexture() },
    },
    vertexShader: `
      varying vec3 vDirection;
      void main() {
        vDirection = position;
        vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.);
        gl_Position = clip.xyww;
      }`,
    fragmentShader: `
      varying vec3 vDirection;
      uniform vec3 uAir;
      uniform sampler2D uSky;
      uniform sampler2D uPaint;

      #ifdef AURORA
      float stars(vec2 uv) {
        vec2 cell = floor(uv);
        vec3 seed = fract(cell.xyx * vec3(.1031,.1030,.0973));
        seed += dot(seed, seed.yxz + 33.33);
        vec3 star = fract((seed.xxy + seed.yxx) * seed.zyx);
        float radius = length(fract(uv) - .2 - star.xy * .6);
        float width = max(.035, fwidth(uv.x) + fwidth(uv.y));
        return smoothstep(.89, 1., star.z) * (1. - smoothstep(.0, width, radius))
             * min(1., .0025 / (width * width));
      }
      #endif

      void main() {
        vec3 ray = normalize(vDirection);
        vec2 uv = vec2(atan(-ray.z, ray.x + 1e-7) * .15915494, asin(clamp(ray.y,-1.,1.)) * .31830989) + .5;
        #ifdef CITY
          uv = uv * 2. - vec2(0., .61);
          // Keep the skyline at its authored height, easing into the upper sky only above it.
          float height = max(0., uv.y - .68);
          uv.y += height / (1. + 1.72 * height) - height;
        #endif

        // Longitude wraps once at the back of the dome. Keep its derivative local at the seam.
        vec2 dx = dFdx(uv), dy = dFdy(uv);
        dx.x -= floor(dx.x + .5);
        dy.x -= floor(dy.x + .5);
        vec2 size = vec2(textureSize(uSky, 0));
        float footprint = max(length(dx * size), length(dy * size));
        float detail = 1. - smoothstep(.55, 1.4, footprint);
        float sky = smoothstep(.5,.58,uv.y);
        vec2 scale = vec2(8.,4.);
        vec4 strokes = textureGrad(uPaint, uv * scale, dx * scale, dy * scale);
        scale *= 3.;
        vec4 grain = textureGrad(uPaint, uv * scale, dx * scale, dy * scale);
        vec2 brush = (strokes.ra - .5) * 2.2 + (grain.rg - .5) * .68;
        vec2 p = uv + brush * (sky * detail) / size;
        vec3 base = textureGrad(uSky, p, dx, dy).rgb;
        // The painted cloud banks don't match across the panorama's two edges.
        float seam = abs(fract(p.x + .5) - .5);
        if (seam < .018) {
          vec2 mirror = vec2(-1.,1.);
          float opacity = smoothstep(.48,.55,uv.y) * (1. - smoothstep(0.,.018,seam));
          base = mix(base, textureGrad(uSky, p * mirror, dx * mirror, dy * mirror).rgb, .5 * opacity);
          detail *= 1. - opacity;
        }
        // Sharpen only enlarged features, staying within the local palette to avoid halos.
        vec3 edge = vec3(0.);
        if (detail > .0) {
          vec2 stepUV = 1.6 / size;
          vec3 a = textureLod(uSky, p + vec2(stepUV.x,0.), 0.).rgb;
          vec3 b = textureLod(uSky, p - vec2(stepUV.x,0.), 0.).rgb;
          vec3 c = textureLod(uSky, p + vec2(0.,stepUV.y), 0.).rgb;
          vec3 d = textureLod(uSky, p - vec2(0.,stepUV.y), 0.).rgb;
          vec3 low = min(min(a,b),min(c,d));
          vec3 high = max(max(a,b),max(c,d));
          vec3 sharp = base + (base - .25 * (a+b+c+d)) * 1.35;
          edge = clamp(sharp, min(low,base), max(high,base)) - base;
        }
        vec3 color = base + edge * detail;
        #ifdef AURORA
          vec2 bands = vec2(uv.x * 11., uv.y * .84 + strokes.a * .02);
          vec2 bandScale = vec2(.84,11.);
          float curtain = textureGrad(uPaint, bands.yx, dx.yx * bandScale, dy.yx * bandScale).r;
          float glow = smoothstep(.08,.50,base.g);
          color *= 1. + glow * (.48 * (curtain - .5) + .16 * (strokes.r - .5));
        #else
          float cloud = smoothstep(.28,.72,dot(base,vec3(.2126,.7152,.0722))) * sky;
          color += detail * (cloud * .054 + abs(edge) * .52) * (strokes.r + grain.r - 1.);
        #endif

        // The top row would otherwise stretch into spokes directly overhead.
        color = mix(color, textureLod(uSky,vec2(.5,.994),6.).rgb, smoothstep(.86,1.,uv.y));
        vec3 grey = vec3(dot(color,vec3(.2126,.7152,.0722)));
        #ifdef CITY
          color = mix(grey, color, .84);
          color = mix(color,uAir,.10);
        #else
          color = mix(grey,color,.94);
          color = mix(color,uAir,.05);
        #endif
        #ifdef AURORA
          vec2 dome = ray.xz / max(.75,1. + ray.y);
          color += vec3(.63,.85,1.) * stars(dome * 68.) * sky;
        #endif
        gl_FragColor = vec4(color,1.);
        #include <colorspace_fragment>
      }`,
  });
  const sky = new Mesh(new BoxGeometry(2, 2, 2), material);
  sky.name = "Distant panorama";
  // Render behind the opaque scenery so only uncovered pixels need sky shading.
  sky.frustumCulled = false;
  sky.renderOrder = 100;
  return sky;
};
