import { Color, DoubleSide, ShaderMaterial, Vector2 } from "three";
import { surfaceTexture } from "./painted-surface";
import { POOL } from "./types";

export const createPoolSurface = (
  city: boolean,
  wall: boolean,
  glaze: number,
): ShaderMaterial =>
  new ShaderMaterial({
    side: DoubleSide,
    fog: true,
    uniforms: {
      uTime: { value: 0 },
      uGlaze: { value: new Color(glaze) },
      uPaint: { value: surfaceTexture() },
      uHalfSize: { value: new Vector2(POOL.width / 2, POOL.length / 2) },
      fogColor: { value: new Color() },
      fogDensity: { value: 0.026 },
    },
    defines: { WALL: wall, CITY: city },
    vertexShader: `
      varying vec3 vWorld;
      varying vec3 vNormal;
      #include <fog_pars_vertex>
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.);
        vWorld = world.xyz;
        vNormal = normalize(mat3(modelMatrix) * normal);
        vec4 mvPosition = viewMatrix * world;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uGlaze;
      uniform sampler2D uPaint;
      uniform vec2 uHalfSize;
      varying vec3 vWorld;
      varying vec3 vNormal;
      #include <fog_pars_fragment>

      float caustics(vec2 p) {
        vec2 drift = vec2(.017, -.011) * uTime;
        vec4 flow = texture2D(uPaint, p * .075 + drift);
        vec4 swell = texture2D(uPaint, p.yx * .094 - drift);
        vec2 lens = vec2(flow.a, swell.a) - .5;
        float light = texture2D(uPaint, p * .154 + lens * .064 + drift * .35).b;
        float crossLight = texture2D(uPaint, p.yx * .21 - lens.yx * .052 - drift * .42).b;
        return light * (.25 + swell.a) + crossLight * flow.a * .68;
      }

      void main() {
        vec2 margin = uHalfSize - abs(vWorld.xz);
        #ifdef WALL
          vec2 p = abs(vNormal.x) > .5 ? vWorld.zy : vWorld.xy;
          float edgeDistance = min(vWorld.y, max(margin.x, margin.y));
        #else
          vec2 p = vWorld.xz;
          float edgeDistance = min(margin.x, margin.y);
        #endif
        vec2 tile = p * 2.;
        vec2 pixel = max(fwidth(tile), vec2(.0001));
        vec2 local = fract(tile) - .5;
        vec2 seam = .5 - abs(local);
        vec2 grout = (1. - smoothstep(vec2(.006) - pixel, vec2(.006) + pixel, seam))
                    * min(vec2(1.), .015 / pixel);
        vec2 lip = (1. - smoothstep(vec2(.004), vec2(.022), seam)) * (1. - smoothstep(vec2(.01), vec2(.06), pixel));
        vec2 seed = fract(floor(tile) * vec2(.1031,.11369));
        float variation = fract((seed.x + 2. * seed.y) * (seed.x + seed.y + 33.33));
        vec4 paint = texture2D(uPaint, p * .84 + variation);
        float glaze = paint.r * .22 + paint.g * .13 + variation * .65;
        vec3 color = uGlaze * mix(vec3(.72,.84,.95), vec3(1.32,1.14,1.01), glaze);
        color *= 1. + .24 * dot(lip, local);
        color *= 1. - .38 * max(grout.x, grout.y);
        float contact = smoothstep(0., .78, edgeDistance);
        color *= mix(vec3(.46,.61,.76), vec3(1.), contact);
        float light = caustics(p);
        #ifdef WALL
          float depth = smoothstep(.05, 2.45, vWorld.y);
          color *= mix(vec3(.35,.51,.74), vec3(1.28,1.17,1.), depth);
          vec2 ray = vec2(p.x + p.y * .32, p.y * .21) * .11;
          float beam = texture2D(uPaint, ray + vec2(uTime * .006,0.)).a;
          color += vec3(.11,.19,.18) * depth * smoothstep(.42,.88,beam);
          float border = abs(vWorld.y - 2.18);
          float enamel = 1. - smoothstep(.066,.073,border);
          float diamond = abs(fract(p.x * 4.) - .5) + border * 5.;
          vec3 trim = mix(vec3(.22,.49,.69),vec3(1.34,1.28,1.), 1. - smoothstep(.22,.27,diamond));
          color *= mix(vec3(1.),trim,enamel);
          color *= 1. + .45 * (1. - smoothstep(.003,.013,abs(border - .087)));
          light *= .36 + depth * .82;
        #else
          vec2 sun = vec2(p.x + p.y * .48,p.y) * vec2(.056,.032);
          float shaft = texture2D(uPaint,sun + uTime * .002).a;
          color *= mix(vec3(.62,.74,.89),vec3(1.16,1.09,1.),smoothstep(.14,.76,shaft));
          light *= .39 + .62 * shaft;
        #endif
        #ifdef CITY
          color += vec3(.09,.15,.18) * light;
          color += vec3(.015,.17,.23) * exp(-abs(vWorld.x + uHalfSize.x) * .75)
            + vec3(.19,.02,.12) * exp(-abs(vWorld.x - uHalfSize.x) * .75);
        #else
          color += vec3(.18,.23,.19) * light * (.48 + .52 * contact);
        #endif
        gl_FragColor = vec4(color, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
