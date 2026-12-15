import {
  type Color,
  DoubleSide,
  MeshStandardMaterial,
  type MeshToonMaterial,
  type Texture,
} from "three";
import { surfaceTexture } from "./painted-surface";

export const createCascadeMaterial = (
  source: MeshStandardMaterial,
  time: { value: number },
): MeshStandardMaterial => {
  const foam = /Waterfall (white ribbons|foam)/.test(source.name);
  const material = new MeshStandardMaterial({
    name: source.name,
    color: source.color,
    vertexColors: source.vertexColors,
    transparent: true,
    opacity: foam ? 0.85 : 0.88,
    roughness: foam ? 0.4 : 0.16,
    metalness: 0.05,
    side: DoubleSide,
    depthWrite: false,
    envMapIntensity: 0.8,
  });
  material.onBeforeCompile = (shader): void => {
    shader.uniforms.uCascadeTime = time;
    shader.vertexShader =
      `varying vec3 vCascade;\n${shader.vertexShader}`.replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvCascade = (modelMatrix * vec4(transformed, 1.)).xyz;",
      );
    shader.fragmentShader =
      `uniform float uCascadeTime; varying vec3 vCascade;\n${shader.fragmentShader}`
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
        float falling = vCascade.y * 1.7 + uCascadeTime * 6.;
        float streams = sin(vCascade.x * 31. + sin(vCascade.x * 7.) * 3. + sin(falling) * .16) * .5 + .5;
        float ripple = sin(falling + sin(vCascade.x * 4.) * .3) * .5 + .5;
        float foam = smoothstep(.82, .99, streams) * (.35 + .65 * ripple);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.86,.98,1.), foam * .42);
        diffuseColor.a *= .85 + .15 * ripple;
      `,
        )
        .replace(
          "#include <normal_fragment_maps>",
          `#include <normal_fragment_maps>
        normal = normalize(normal + vec3(sin(vCascade.x * 16. + falling) * .09, cos(falling * 1.7) * .06, 0.));
      `,
        );
  };
  material.customProgramCacheKey = (): string => "cascade-flow-1";
  return material;
};

export const finishArenaMaterial = (
  material: MeshToonMaterial,
  wind: boolean,
  time: { value: number },
  air: Color,
  rockTexture?: Texture,
): void => {
  const name = material.name;
  const kind =
    /Palm green|Sunlit foliage|pine needles|Canopy .*green|Rock moss/.test(name)
      ? "leaf"
      : /City facade|City glazing/.test(name)
        ? "facade"
        : /Container|Station blue|Crane blue|Structural navy|Terrace metal|Rail steel/.test(
              name,
            )
          ? "painted-metal"
          : /Island stone/.test(name)
            ? "rock"
            : /bark|cedar|timber/i.test(name)
              ? "bark"
              : /snow/i.test(name)
                ? "snow"
                : /Glacier|Ice edge/i.test(name)
                  ? "ice"
                  : /stone|granite|plaster|ceramic|concrete|Mesa|Terracotta|sand/i.test(
                        name,
                      )
                    ? "stone"
                    : "plain";
  const color =
    kind === "leaf"
      ? `
    float tips = smoothstep(-.20,.75,normalY);
    float sun = smoothstep(.40,.73,.66 * pigment + .34 * tips);
    float fleck = smoothstep(.54,.77,brush.g * .46 + brush.r * .54);
    diffuseColor.rgb *= mix(vec3(.47,.65,.78),vec3(1.53,1.39,.72),sun);
    diffuseColor.rgb += vec3(.078,.077,.014) * fleck * (.45 + tips);
  `
      : kind === "rock"
        ? `
    vec3 blend = pow(abs(normalize(vPaintNormal)), vec3(4.));
    blend /= max(.001, blend.x + blend.y + blend.z);
    vec3 painted = texture2D(uRockTexture, vPaintPosition.zy * .085).rgb * blend.x
      + texture2D(uRockTexture, vPaintPosition.xz * .085).rgb * blend.y
      + texture2D(uRockTexture, vPaintPosition.xy * .085).rgb * blend.z;
    float value = dot(painted, vec3(.2126,.7152,.0722));
    diffuseColor.rgb *= mix(vec3(.59,.62,.77),vec3(1.42,1.29,.96),smoothstep(.1,.65,value));
  `
        : kind === "bark"
          ? `
    vec2 cut = vec2(vPaintPosition.x + vPaintPosition.z, vPaintPosition.y);
    if(abs(normalY) > .6) cut = vPaintPosition.xz;
    float stain = texture2D(uPaint,cut * vec2(.22,.78)).a;
    float rings = .5 + .5 * sin(cut.y * 31. + stain * 5. + brush.r);
    float grain = texture2D(uPaint,cut * vec2(.42,1.9)).g;
    float value = smoothstep(.22,.78,grain * .44 + rings * .3 + stain * .26);
    diffuseColor.rgb *= mix(vec3(.61,.51,.54),vec3(1.36,1.28,1.10),value);
  `
          : kind === "snow"
            ? `
    float drift = clamp(pigment * .5 + normalY * .52,0.,1.);
    diffuseColor.rgb *= mix(vec3(.54,.66,.98),vec3(1.19,1.11,.98),drift);
  `
            : kind === "ice"
              ? `
    float crack = texture2D(uPaint, projection * vec2(.11,.046)).b;
    diffuseColor.rgb *= mix(vec3(.40,.65,.98),vec3(1.17,1.15,1.),pigment);
    diffuseColor.rgb += vec3(.08,.13,.14) * crack;
  `
              : kind === "facade"
                ? `
    vec3 across = normalize(vec3(vPaintNormal.z + .0001, 0., -vPaintNormal.x));
    vec2 panel = vec2(dot(vPaintPosition, across) * .72, vPaintPosition.y * .86);
    vec2 inside = fract(panel);
    vec2 edge = smoothstep(vec2(.18,.20),vec2(.25,.28),inside)
      * (1. - smoothstep(vec2(.70,.71),vec2(.77,.79),inside));
    float lowerWindows = edge.x * edge.y * (1. - smoothstep(-10.,-7.,vPaintPosition.y));
    float lit = texture2D(uPaint,floor(panel) * .125).r;
    diffuseColor.rgb += vec3(.21,.25,.33) * lowerWindows * smoothstep(.4,.8,lit);
  `
                : kind === "painted-metal"
                  ? `
    float wear = texture2D(uPaint, projection.yx * vec2(.35,.86)).g;
    float enamel = clamp(wear * .54 + pigment * .3 + max(0.,normalY) * .32, 0., 1.);
    diffuseColor.rgb *= mix(vec3(.61,.66,.86),vec3(1.31,1.20,.97),enamel);
  `
                  : kind === "stone"
                    ? `
    float patina = texture2D(uPaint,projection * vec2(.14,.26)).r;
    float wash = smoothstep(.24,.79,patina * .6 + pigment * .4);
    diffuseColor.rgb *= mix(vec3(.63,.68,.83),vec3(1.31,1.17,1.02),wash);
  `
                    : "";
  material.onBeforeCompile = (shader): void => {
    shader.uniforms.uWindTime = time;
    shader.uniforms.uPaint = { value: surfaceTexture() };
    shader.uniforms.uSceneryAir = { value: air };
    if (rockTexture) shader.uniforms.uRockTexture = { value: rockTexture };
    shader.vertexShader =
      `varying vec3 vPaintPosition; varying vec3 vPaintNormal; uniform float uWindTime;\n${shader.vertexShader}`.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
      ${
        wind
          ? `float height = clamp((position.y - 2.8) * .24, 0., 1.);
      float breeze = sin(position.x * .38 + position.z * .27 + uWindTime * .85);
      float flutter = sin(position.y * 2.4 + position.z * 1.8 - uWindTime * 1.4);
      transformed.x += (breeze * .11 + flutter * .018) * height;
      transformed.z += sin(position.y * .7 + uWindTime * .62) * .045 * height;`
          : ""
      }
      vPaintPosition = (modelMatrix * vec4(position,1.)).xyz;
      vPaintNormal = normalize(mat3(modelMatrix) * normal);`,
      );
    shader.fragmentShader =
      `varying vec3 vPaintPosition; varying vec3 vPaintNormal; uniform sampler2D uRockTexture; uniform vec3 uSceneryAir;
      uniform sampler2D uPaint;\n${shader.fragmentShader}`
        .replace(
          "#include <gradientmap_pars_fragment>",
          `uniform sampler2D gradientMap;
        vec3 getGradientIrradiance(vec3 normal, vec3 lightDirection) {
          return texture2D(gradientMap, vec2(dot(normal,lightDirection)*.5+.5,.5)).rgb;
        }`,
        )
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
float normalY = normalize(vPaintNormal).y;
vec2 projection = vPaintPosition.xy + vPaintPosition.z * vec2(-.57,.79);
vec2 brush = texture2D(uPaint,projection * .43).rg;
float pigment = texture2D(uPaint,projection * .078).r;
${color}
diffuseColor.rgb *= .78 + brush.r * .22 + brush.g * .14 + pigment * .08;`,
        )
        .replace(
          "#include <opaque_fragment>",
          `float facing = max(0., dot(normal, normalize(vViewPosition)));
outgoingLight *= mix(vec3(.80,.85,.98),vec3(1.),smoothstep(.03,.55,facing));
${kind === "painted-metal" ? "outgoingLight = mix(outgoingLight, max(outgoingLight, diffuseColor.rgb * vec3(.62,.72,.94)), .36);" : ""}
float distant = smoothstep(18.,110.,length(vViewPosition));
outgoingLight = mix(outgoingLight, uSceneryAir, distant * .23);
#include <opaque_fragment>`,
        );
  };
  material.customProgramCacheKey = (): string =>
    `arena-painted-surface-9:${kind}:${wind}`;
};

export const finishGoalSteel = (material: MeshStandardMaterial): void => {
  material.roughness = 0.39;
  material.onBeforeCompile = (shader): void => {
    shader.uniforms.uPaint = { value: surfaceTexture() };
    shader.vertexShader =
      `varying vec3 vSteel;\n${shader.vertexShader}`.replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvSteel = (modelMatrix * vec4(position, 1.)).xyz;",
      );
    shader.fragmentShader =
      `uniform sampler2D uPaint; varying vec3 vSteel;\n${shader.fragmentShader}`.replace(
        "#include <opaque_fragment>",
        `float across = vSteel.y + abs(vSteel.z);
        float brush = texture2D(uPaint, vec2(vSteel.x * .65, across * 4.)).g;
        float gleam = texture2D(uPaint, vec2(vSteel.x * .30, .5)).a;
        float top = smoothstep(.025,.133,vSteel.y);
        outgoingLight *= .66 + brush * .31 + gleam * .26;
        outgoingLight += vec3(.095,.11,.12) * smoothstep(.68,.84,gleam) * (.4 + top);
        float recess = smoothstep(.016,.022,vSteel.y) * (1. - smoothstep(.045,.095,vSteel.y));
        outgoingLight *= 1. - recess * .55;
        outgoingLight = mix(outgoingLight, vec3(.68,.81,.86), top * .78);
        #include <opaque_fragment>`,
      );
  };
};
