import * as THREE from 'three';
import type { Dressing } from 'ff-three/materials';

const SHADER = 'SkinnedToonShadingModern_Flipbook_blendSrcalphaInvsrcalpha';
interface Extras {
  colors?: Record<string, number[]>;
  floats?: Record<string, number>;
  textures?: Record<string, { scale?: number[]; offset?: number[] }>;
}

// These programs follow the client's BASE and colored outline passes. Its
// separate alpha-only GLOW pass feeds postprocessing, not surface opacity.
const VERTEX = `
  #include <common>
  #include <skinning_pars_vertex>
  uniform float push, ffOutlineWidth;
  uniform vec3 lightDir;
  varying vec2 vUv;
  varying vec3 vNormal, vView, vLight, ffMasks;
  void main() {
    vec3 maskColor = vec3(1.0);
    #if defined(USE_COLOR) || defined(USE_COLOR_ALPHA)
      maskColor = color.rgb;
    #endif
    ffMasks = clamp(maskColor - max(maskColor.gbr, maskColor.brg), 0.0, 1.0);
    vUv = uv;
    #include <beginnormal_vertex>
    #include <skinbase_vertex>
    #include <skinnormal_vertex>
    #include <begin_vertex>
    #include <skinning_vertex>
    float expansion = push;
    #ifdef FF_FLIPBOOK_OUTLINE
      float area = clamp(ffMasks.r + ffMasks.b, 0.0, 1.0);
      #ifdef FF_FLIPBOOK_INVERTED
        expansion -= (1.0 - area) * ffOutlineWidth;
      #else
        expansion -= area * ffOutlineWidth;
      #endif
    #endif
    transformed += normalize(objectNormal) * expansion * (1.0 - 2.0 * step(0.5, ffMasks.r));
    vec4 mv = modelViewMatrix * vec4(transformed, 1.0);
    vNormal = normalize(normalMatrix * objectNormal);
    vLight = normalize((viewMatrix * vec4(lightDir, 0.0)).xyz);
    vView = -mv.xyz;
    gl_Position = projectionMatrix * mv;
  }`;

const FRAMES = `
  uniform sampler2D map;
  uniform bool hasMap;
  uniform vec4 color, uvST;
  uniform float time, _Columns, _Rows, _FlipbookSpeed, _FrameTransition, _FrameDim;
  varying vec2 vUv;
  varying vec3 ffMasks;
  vec4 ffFrame(float index) {
    vec2 size = max(vec2(_Columns, _Rows), vec2(1.0));
    float frame = mod(index, size.x * size.y);
    vec2 offset = vec2(mod(frame, size.x), floor(frame / size.x));
    // glTF UVs and textures have their V axis flipped from Unity's.
    vec2 uv = (vec2(vUv.x, 1.0 - vUv.y) * uvST.xy + uvST.zw + offset) / size;
    return hasMap ? texture2D(map, vec2(uv.x, 1.0 - uv.y)) : vec4(1.0);
  }
  vec4 ffFrames() {
    float phase = time * _FlipbookSpeed;
    float angle = clamp((fract(phase) - 1.0) / max(_FrameTransition, 0.0001) + 1.0, 0.0, 1.0) * 3.14159265359;
    vec4 tex = mix(ffFrame(floor(phase)), ffFrame(floor(phase) + 1.0), 0.5 - 0.5 * cos(angle));
    tex.rgb *= 1.0 - clamp(dot(ffMasks, vec3(1.0)), 0.0, 1.0) * sin(angle) * _FrameDim;
    return tex;
  }`;

const BASE = `${FRAMES}
  uniform sampler2D ramp;
  uniform bool hasRamp;
  uniform vec3 ffShading, ffEmission;
  uniform vec4 ffRimColor;
  uniform float _RimPower, _RimIntensity;
  varying vec3 vNormal, vView, vLight;
  void main() {
    vec3 n = normalize(vNormal), v = normalize(vView), light = normalize(vLight);
    float nl = dot(n, light);
    float u = clamp(nl + clamp((1.0 - dot(n, v)) * dot(v, -light) + nl, 0.0, 1.0), 0.01, 0.99);
    vec4 shade = hasRamp ? texture2D(ramp, vec2(u, 0.5)) : vec4(1.0);
    shade = mix(shade, vec4(1.0), clamp(dot(ffMasks, vec3(1.0) - ffShading), 0.0, 1.0));
    vec4 tex = ffFrames();
    vec4 result = tex * color * shade * 2.0;
    result.rgb += tex.rgb * dot(ffMasks, ffEmission);
    result.rgb += pow(1.0 - clamp(dot(n, v), 0.0, 1.0), _RimPower) * ffRimColor.rgb * _RimIntensity;
    gl_FragColor = result;
  }`;

const OUTLINE = `${FRAMES}
  uniform vec3 ffOutlineBlend;
  void main() {
    float area = clamp(ffMasks.r + ffMasks.b, 0.0, 1.0);
    #ifdef FF_FLIPBOOK_INVERTED
      float alpha = area * color.a;
    #else
      float alpha = (1.0 - area) * color.a;
    #endif
    if (alpha <= 0.0) discard;
    gl_FragColor = vec4(mix(color.rgb, ffFrames().rgb, dot(ffMasks, ffOutlineBlend)), alpha);
  }`;

function configure(material: THREE.ShaderMaterial, extras: Extras, time: THREE.IUniform, outline = false, inverted = false): void {
  if (material.userData.ffToonFlipbook) return;
  material.userData.ffToonFlipbook = true;
  const floats = extras.floats ?? {};
  const defaults = { _Columns: 2, _Rows: 2, _FlipbookSpeed: 6, _FrameTransition: 0.5, _FrameDim: 0.125, _RimPower: 10, _RimIntensity: 0.5 };
  for (const [key, fallback] of Object.entries(defaults)) material.uniforms[key] = { value: floats[key] ?? fallback };
  const vector = (prefix: string, fallback: number[]) => ({ value: new THREE.Vector3(
    floats[`${prefix}Red`] ?? fallback[0], floats[`${prefix}Green`] ?? fallback[1], floats[`${prefix}Blue`] ?? fallback[2],
  ) });
  const texture = extras.textures?._MainTex;
  Object.assign(material.uniforms, {
    time, ffOutlineWidth: { value: floats._Outline ?? 0.005 },
    uvST: { value: new THREE.Vector4().fromArray([...(texture?.scale ?? [1, 1]), ...(texture?.offset ?? [0, 0])]) },
    ffShading: vector('_Shading', [0, 0, 0.35]), ffEmission: vector('_Emission', [0, 0, 0]),
    ffOutlineBlend: vector('_OutlineTexBlend', [0.9, 0.9, 3]),
    ffRimColor: { value: new THREE.Vector4().fromArray(extras.colors?._RimColor ?? [0, 0, 0, 0]) },
  });
  material.vertexColors = true;
  material.vertexShader = VERTEX;
  material.fragmentShader = outline ? OUTLINE : BASE;
  if (outline) {
    material.transparent = true;
    material.defines = { ...material.defines, FF_FLIPBOOK_OUTLINE: '', ...(inverted ? { FF_FLIPBOOK_INVERTED: '' } : {}) };
  }
  material.needsUpdate = true;
}

export function dressToonFlipbook(dressing: Dressing, env: Record<string, THREE.IUniform>): void {
  const meshes = new Set(dressing.meshes.filter(mesh => mesh.userData.ffExtras?.shader === SHADER));
  if (!meshes.size) return;
  for (const mesh of meshes) {
    const extras = mesh.userData.ffExtras as Extras;
    const source = mesh.material as THREE.ShaderMaterial;
    configure(source, extras, env.time);
    mesh.userData.ffAnimatedMaterial = true;
    for (const hull of [...mesh.children]) {
      if (!(hull instanceof THREE.Mesh) || !(hull.material instanceof THREE.ShaderMaterial) || hull.material.name !== 'ff:outline') continue;
      // Both outline passes sample the same animated atlas as the base pass.
      Object.assign(hull.material.uniforms, { map: source.uniforms.map, hasMap: source.uniforms.hasMap });
      configure(hull.material, extras, env.time, true);
      const material = new THREE.ShaderMaterial({ name: 'ff:outline', uniforms: { ...hull.material.uniforms }, side: THREE.FrontSide });
      configure(material, extras, env.time, true, true);
      const inverted = hull instanceof THREE.SkinnedMesh ? new THREE.SkinnedMesh(hull.geometry, material) : new THREE.Mesh(hull.geometry, material);
      if (inverted instanceof THREE.SkinnedMesh && hull instanceof THREE.SkinnedMesh) {
        inverted.bindMode = hull.bindMode;
        inverted.bind(hull.skeleton, hull.bindMatrix);
      }
      inverted.frustumCulled = false;
      inverted.raycast = () => {};
      inverted.userData.ffSkip = true;
      mesh.add(inverted);
    }
  }
  const unique = dressing.unique.bind(dressing);
  dressing.unique = async mesh => {
    const materials = await unique(mesh);
    if (meshes.has(mesh)) for (const material of materials) if (material instanceof THREE.ShaderMaterial && material.name !== 'ff:outline') configure(material, mesh.userData.ffExtras, env.time);
    return materials;
  };
}
