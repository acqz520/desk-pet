// 「质感」画风：把动画画法的材质换成按真实光照计算的材质（布料纹理和褶皱、头发高光、皮肤透光），加环境光、投影和轮廓光。
// 原来的动画材质一直留着，切回去就是原样；写实角色（非 MToon 材质的模型）也用这里的灯光和皮肤、头发处理。
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

// 布料：weave 纹理种类，scale 一格多少米，depth 纹理深浅（米），fold 褶皱深浅（米）
const FABRIC = {
  jersey: { weave: 1, scale: 0.0022, depth: 0.00016, fold: 0.0045, rough: 0.92, sheen: 0.25 },
  knit: { weave: 2, scale: 0.0105, depth: 0.0016, fold: 0.003, rough: 0.96, sheen: 0.6 },
  fleece: { weave: 3, scale: 0.004, depth: 0.0005, fold: 0.006, rough: 1, sheen: 0.7 },
  twill: { weave: 4, scale: 0.0034, depth: 0.0003, fold: 0.0045, rough: 0.88, sheen: 0.2 },
  wool: { weave: 4, scale: 0.005, depth: 0.0004, fold: 0.0022, rough: 0.95, sheen: 0.5 },
  velvet: { weave: 3, scale: 0.002, depth: 0.0002, fold: 0.005, rough: 0.8, sheen: 1 },
  sock: { weave: 2, scale: 0.004, depth: 0.0005, fold: 0.0006, rough: 0.92, sheen: 0.4 },
  nylon: { weave: 0, scale: 1, depth: 0, fold: 0, rough: 0.55, sheen: 0.5 },
  leather: { weave: 3, scale: 0.0035, depth: 0.00022, fold: 0.0014, rough: 0.42, sheen: 0 },
  solid: { weave: 0, scale: 1, depth: 0, fold: 0, rough: 0.5, sheen: 0.15 },
};
const WHICH = [[/^(tee|tank|sailor|long)/, 'jersey'], [/^turtle/, 'knit'], [/^hoodie/, 'fleece'], [/^(shorts|pants|wide|apron|backpack)/, 'twill'], [/^jacket/, 'wool'], [/^(skirt|midi|dress)/, 'wool'], [/^cape/, 'velvet'], [/^scarf/, 'knit'], [/^tights/, 'nylon'], [/^(ankle|knee|thigh)/, 'sock'], [/^(sneaker|boots|choker)/, 'leather']];
const fabricOf = (id) => FABRIC[(WHICH.find(([re]) => re.test(id)) || [0, 'solid'])[1]];

const NOISE = `
float fHash(vec3 p){ p = fract(p * 0.3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float fNoise(vec3 x){ vec3 i = floor(x), f = fract(x); f = f*f*(3.-2.*f);
  return mix(mix(mix(fHash(i),fHash(i+vec3(1,0,0)),f.x),mix(fHash(i+vec3(0,1,0)),fHash(i+vec3(1,1,0)),f.x),f.y),mix(mix(fHash(i+vec3(0,0,1)),fHash(i+vec3(1,0,1)),f.x),mix(fHash(i+vec3(0,1,1)),fHash(i+vec3(1,1,1)),f.x),f.y),f.z); }`;
const FABRIC_GLSL = `${NOISE}
varying vec3 vRest; varying vec2 vCloth; uniform float uFold, uScale, uDepth; uniform int uWeave;
float foldAt(vec3 p){
  // 斜着拉的长褶：手臂上顺着手臂走，身上竖着走
  bool arm = abs(p.x) > .2; vec3 q = arm ? vec3(p.x*9., p.y*26., p.z*26.) : vec3(p.x*24., p.y*7., p.z*22.);
  q += 2.2*vec3(fNoise(p*9.+3.), fNoise(p*9.+7.), fNoise(p*9.+11.));
  float a = 1.-abs(2.*fNoise(q)-1.), b = 1.-abs(2.*fNoise(q*1.9+5.)-1.);
  // 手肘、腰、膝盖处褶子多
  float w = .55 + .7*exp(-pow((abs(p.x)-.40)/.06,2.)) + (arm?0.:.5*exp(-pow((p.y-1.0)/.07,2.)) + .5*exp(-pow((p.y-.47)/.07,2.)));
  return (a*a*.7 + b*b*.3) * w;
}
float weaveAt(vec2 u){
  vec2 q = u / uScale; float f = 1. - smoothstep(.25, .7, max(fwidth(q.x), fwidth(q.y))); if (f <= 0. || uWeave == 0) return 0.;
  float h = 0.;
  if (uWeave == 1) h = .5 + .5*sin(6.2832*q.x)*sin(6.2832*q.y + 1.2*sin(6.2832*q.x));
  if (uWeave == 2) { float c = fract(q.x) - .5; h = sqrt(max(0., 1.-4.*c*c)) * (.72 + .28*sin(6.2832*(q.y*1.5 + abs(c)*1.6))); }
  if (uWeave == 3) h = fNoise(vec3(q*1.7, 0.))*.6 + fNoise(vec3(q*3.9, 4.))*.4;
  if (uWeave == 4) h = .5 + .5*sin(6.2832*(q.x+q.y)) * (.8+.2*sin(6.2832*(q.x-q.y)*.5));
  return h * f;
}
vec3 bump(vec3 pos, vec3 n, float h, float dir){
  vec3 dx = dFdx(pos), dy = dFdy(pos), r1 = cross(dy, n), r2 = cross(n, dx); float det = dot(dx, r1) * dir;
  vec3 g = sign(det) * (dFdx(h)*r1 + dFdy(h)*r2); return normalize(abs(det)*n - g);
}`;
// 皮肤：明暗交界处变宽、发红，像光透进去一点
const SKIN_LIGHT = `float ndl = dot( geometryNormal, directLight.direction ); float dotNL = saturate( ndl );
  vec3 skinWrap = vec3( uWrap, uWrap * .45, uWrap * .3 );
  vec3 irradiance = saturate( ( ndl + skinWrap ) / ( 1. + skinWrap ) ) * directLight.color;`;

function patchSkin(m, wrap) {
  m.onBeforeCompile = (s) => {
    s.uniforms.uWrap = { value: wrap };
    const chunk = THREE.ShaderChunk.lights_physical_pars_fragment;
    const lit = chunk.replace(/float dotNL = saturate\( dot\( geometryNormal, directLight\.direction \) \);\s*vec3 irradiance = dotNL \* directLight\.color;/, SKIN_LIGHT);
    if (lit === chunk) console.error('[desk-pet] three 的光照代码变了，皮肤透光没生效');
    s.fragmentShader = s.fragmentShader.replace('#include <lights_physical_pars_fragment>', `uniform float uWrap;\n${lit}`);
  };
  m.customProgramCacheKey = () => 'skin';
}
function patchFabric(m, f, meters) {
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uFold: { value: f.fold }, uScale: { value: f.scale }, uDepth: { value: f.depth }, uWeave: { value: f.weave }, uMeters: { value: meters } });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vRest; varying vec2 vCloth; uniform vec2 uMeters;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = position; vCloth = uv * uMeters;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${FABRIC_GLSL}`)
      .replace('#include <map_fragment>', '#include <map_fragment>\nfloat fd = uFold > 0. ? foldAt(vRest) : 0., wv = weaveAt(vCloth);\ndiffuseColor.rgb *= (uFold > 0. ? mix(.86, 1.05, fd) : 1.) * (uWeave > 0 ? mix(.9, 1.06, wv) : 1.);')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = bump(-vViewPosition, normal, fd * uFold + wv * uDepth, faceDirection);');
  };
  m.customProgramCacheKey = () => 'fabric';
}

/** 桌宠只有几百像素高，4K 贴图白占显存 */
function shrink(tex, max) {
  const w = tex.image.width, h = tex.image.height; if (w <= max && h <= max) return tex;
  const k = max / Math.max(w, h), c = document.createElement('canvas'); c.width = w * k; c.height = h * k; c.getContext('2d').drawImage(tex.image, 0, 0, c.width, c.height);
  const t = tex.clone(); t.source = new THREE.Source(c); t.needsUpdate = true; if (tex.image.close) tex.image.close(); return t;
}

export function createFinish({ renderer, scene, sun, ambient, root }) {
  let env = null, on = false, rim = null;
  const toonLight = { sun: sun.intensity, sunColor: sun.color.clone(), ambient: ambient.intensity };
  const tints = new WeakMap(), probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true }); probe.canvas.width = probe.canvas.height = 1;
  const tint = (map) => { if (!map || !map.image) return new THREE.Color(1, 1, 1); if (!tints.has(map)) { probe.drawImage(map.image, 0, 0, 1, 1); const d = probe.getImageData(0, 0, 1, 1).data; tints.set(map, new THREE.Color().setRGB(d[0] / 255, d[1] / 255, d[2] / 255, THREE.SRGBColorSpace)); } return tints.get(map); };
  const made = new Map(); // 动画材质 → 质感材质
  const hidden = new THREE.MeshBasicMaterial({ visible: false });

  function lights(rich) {
    if (rich && !env) {
      const pm = new THREE.PMREMGenerator(renderer), room = new RoomEnvironment(); env = pm.fromScene(room, 0.05).texture; pm.dispose(); room.dispose();
      rim = new THREE.DirectionalLight(0xcfe0ff, 0); scene.add(rim, rim.target);
      sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.012; sun.shadow.radius = 5;
      Object.assign(sun.shadow.camera, { left: -1.1, right: 1.1, top: 1.2, bottom: -1.2, near: 0.1, far: 8 }); sun.shadow.camera.updateProjectionMatrix();
      sun.target.position.set(0, 0.95, 0); scene.add(sun.target);
    }
    scene.environment = rich ? env : null; scene.environmentIntensity = 0.42;
    sun.castShadow = rich; renderer.shadowMap.enabled = rich; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    sun.intensity = rich ? 2.15 : toonLight.sun; ambient.intensity = rich ? 0.42 : toonLight.ambient;
    sun.color.set(rich ? 0xfff1e2 : 0xffffff);
    if (rim) rim.intensity = rich ? 1.1 : 0;
  }

  function rich(toon, mesh) {
    const name = toon.name || '', cloth = /^衣服_/.test(mesh.name) ? mesh.name.slice(3) : null;
    let m = made.get(toon);
    if (!m) {
      if (/SKIN/.test(name) && !cloth) { m = new THREE.MeshPhysicalMaterial({ roughness: 0.56, sheen: 0.25, sheenRoughness: 0.5, sheenColor: new THREE.Color('#ffd9cc'), specularIntensity: 0.45 }); patchSkin(m, 0.42); m.envMapIntensity = 0.9; }
      else if (/HAIR/.test(name) && !cloth) { m = new THREE.MeshPhysicalMaterial({ roughness: 0.42, anisotropy: 0.85, anisotropyRotation: Math.PI / 2, specularIntensity: 0.75, sheen: 0.3, sheenRoughness: 0.35 }); }
      else {
        const f = cloth ? fabricOf(cloth) : FABRIC.solid;
        m = new THREE.MeshPhysicalMaterial({ roughness: f.rough, sheen: f.sheen, sheenRoughness: 0.6, specularIntensity: f.rough < 0.6 ? 0.8 : 0.35 });
        if (cloth) { const img = toon.map && toon.map.image, big = img && img.width > 300; patchFabric(m, f, big ? new THREE.Vector2(img.width / 1210, img.height / 1210) : new THREE.Vector2(0.1, 0.1)); } // 自带贴图 1 米 = 1210 像素，其余一格 10 厘米
      }
      m.name = name; made.set(toon, m);
      toon.addEventListener('dispose', () => { m.dispose(); made.delete(toon); });
    }
    if (m.map !== toon.map) { m.map = toon.map; m.needsUpdate = true; }
    m.color.copy(toon.color); m.side = toon.side; m.alphaTest = toon.alphaTest; m.transparent = toon.transparent;
    if (m.sheen && !/SKIN/.test(name)) m.sheenColor.copy(cloth ? tint(toon.map) : toon.color).multiplyScalar(0.8).addScalar(0.015); // 绒毛光跟着布的颜色走，黑衣服才不会发灰
    return m;
  }
  const isToon = (m) => m && m.isMToonMaterial;
  // 眼睛、眉毛、嘴的线条本来就是画的，保持动画材质
  const convert = (m) => isToon(m) && (/SKIN|HAIR/.test(m.name) || !/^(Face|Eye|N00)/i.test(m.name.replace(/^N\d+_\d+_\d+_/, '')) );

  return {
    get on() { return on; },
    /** 换回动画材质（捏脸代码只认动画材质，改之前先调用） */
    restore() { root.traverse((o) => { if (o.userData.toon) { o.material = o.userData.toon; delete o.userData.toon; o.castShadow = o.receiveShadow = false; } }); },
    apply(want) {
      if (want !== on) { on = want; lights(on); root.traverse((o) => { if (!o.isMesh) return; [].concat(o.material).forEach((m) => { m.needsUpdate = true; }); });
        // three 每帧只上传一次网格，投影那一遍会把下一帧也记成「传过了」；关掉投影后的第一帧就漏传，脸和头发从此画不出来。推进一帧避开。
        if (!on) renderer.info.render.frame++;
      }
      if (!on) return;
      root.traverse((o) => {
        if (!o.isMesh || !o.visible || o.userData.toon) return;
        const list = [].concat(o.material); if (!list.some(convert)) return;
        o.userData.toon = o.material; o.castShadow = o.receiveShadow = true;
        const next = list.map((m) => (m.isOutline ? hidden : convert(m) ? rich(m, o) : m));
        o.material = Array.isArray(o.material) ? next : next[0];
      });
    },
    /** 灯跟着镜头转；a：镜头绕角色的弧度 */
    aim(a) { if (rim) rim.position.set(-1.6 * Math.cos(a) - 2 * Math.sin(a), 2.4, -2 * Math.cos(a) + 1.6 * Math.sin(a)); if (on) sun.position.set(1.3 * Math.cos(a) + 2 * Math.sin(a), 2.9, 2 * Math.cos(a) - 1.3 * Math.sin(a)); },
    /** 写实角色：保留模型自带的贴图，换上皮肤透光、头发高光 */
    realistic() {
      on = true; lights(true);
      root.traverse((o) => {
        if (!o.isMesh) return; o.castShadow = o.receiveShadow = true;
        o.material = [].concat(o.material).map((src) => {
          const n = `${o.name} ${src.name}`.toLowerCase(), m = new THREE.MeshPhysicalMaterial(); THREE.MeshStandardMaterial.prototype.copy.call(m, src); m.defines = { STANDARD: '', PHYSICAL: '' };
          if (/body/.test(n)) { m.roughness = 0.52; m.specularIntensity = 0.5; m.sheen = 0.25; m.sheenRoughness = 0.45; m.sheenColor.set('#ffcdbb'); patchSkin(m, 0.38); }
          else if (/hair|pony/.test(n)) { m.color.set('#b98d6c'); m.roughness = 0.62; m.specularIntensity = 0.3; m.envMapIntensity = 0.5; m.anisotropy = 0.4; m.anisotropyRotation = Math.PI / 2; m.transparent = false; m.alphaTest = 0.25; m.alphaToCoverage = true; } // 发丝边缘交给抗锯齿，不然像剪纸
          else if (/brow/.test(n)) { m.color.set('#4a3426'); m.roughness = 0.9; m.specularIntensity = 0.1; }
          else if (/lash/.test(n)) { m.color.set('#1c1411'); m.roughness = 0.9; o.castShadow = false; }
          else if (/high-poly|eye_|eyes/.test(n)) { m.roughness = 0.08; m.clearcoat = 1; m.clearcoatRoughness = 0.03; m.envMapIntensity = 1.4; }
          else if (/suit|cloth/.test(n)) { m.sheen = 0.3; m.sheenRoughness = 0.6; m.sheenColor.set('#ffffff'); }
          for (const k of ['map', 'normalMap']) if (m[k]) m[k] = shrink(m[k], k === 'map' && /body/.test(n) ? 2048 : 1024);
          return m;
        })[0];
      });
    },
  };
}
