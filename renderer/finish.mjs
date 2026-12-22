// 「质感」画风：仍是动画画法，脸、皮肤、头发用原来的材质（五官是按平涂设计的，套真实光照会像塑料娃娃），
// 只加柔和投影、同色系描边，衣服多了布料纹理、褶皱和渐变的明暗。切回「动画」就是原样。
// 写实角色（非 MToon 材质的模型）走 realistic()：真实光照、皮肤透光、头发高光。
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

// 布料：weave 纹理种类，scale 一格多少米，depth 纹理深浅（米），fold 褶皱深浅（米）
const FABRIC = {
  jersey: { weave: 0, scale: 1, depth: 0, fold: 0.0045 },
  knit: { weave: 2, scale: 0.0085, depth: 0.001, fold: 0.0012 },
  fleece: { weave: 0, scale: 1, depth: 0, fold: 0.006 },
  twill: { weave: 4, scale: 0.0034, depth: 0.00016, fold: 0.0045 },
  wool: { weave: 0, scale: 1, depth: 0, fold: 0.0045 },
  pleat: { weave: 0, scale: 1, depth: 0, fold: 0 },
  sock: { weave: 2, scale: 0.0045, depth: 0.0003, fold: 0 },
  leather: { weave: 0, scale: 1, depth: 0, fold: 0.0008, shine: 0.1 },
  solid: { weave: 0, scale: 1, depth: 0, fold: 0 },
};
const WHICH = [[/^(tee|tank|sailor|long)/, 'jersey'], [/^turtle/, 'knit'], [/^hoodie/, 'fleece'], [/^(shorts|pants|wide|apron|backpack)/, 'twill'], [/^jacket/, 'wool'], [/^(skirt|midi|dress)/, 'pleat'], [/^cape/, 'wool'], [/^scarf/, 'knit'], [/^tights/, 'solid'], [/^(ankle|knee|thigh)/, 'sock'], [/^(sneaker|boots|choker)/, 'leather']];
const fabricOf = (id) => FABRIC[(WHICH.find(([re]) => re.test(id)) || [0, 'solid'])[1]];

const NOISE = `
float fHash(vec3 p){ p = fract(p * 0.3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float fNoise(vec3 x){ vec3 i = floor(x), f = fract(x); f = f*f*(3.-2.*f);
  return mix(mix(mix(fHash(i),fHash(i+vec3(1,0,0)),f.x),mix(fHash(i+vec3(0,1,0)),fHash(i+vec3(1,1,0)),f.x),f.y),mix(mix(fHash(i+vec3(0,0,1)),fHash(i+vec3(1,0,1)),f.x),mix(fHash(i+vec3(0,1,1)),fHash(i+vec3(1,1,1)),f.x),f.y),f.z); }`;
const FABRIC_GLSL = `${NOISE}
varying vec3 vRest; varying vec2 vCloth; uniform float uFold, uScale, uDepth; uniform int uWeave;
float foldAt(vec3 p){
  // 大而少的软褶，集中在手肘、腋下、腰和膝盖；平整的地方留白
  bool arm = abs(p.x) > .2; vec3 q = arm ? vec3(p.x*13., p.y*7., p.z*7.) : vec3(p.x*9., p.y*8., p.z*9.);
  q += 1.3*vec3(fNoise(p*6.+3.), fNoise(p*6.+7.), fNoise(p*6.+11.));
  float a = 1.-abs(2.*fNoise(q)-1.);
  float w = arm ? .35 + .9*exp(-pow((abs(p.x)-.38)/.07,2.)) : .2 + .8*exp(-pow((p.y-.99)/.08,2.)) + .7*exp(-pow((p.y-.47)/.08,2.)) + .5*exp(-pow((abs(p.x)-.15)/.05,2.));
  return smoothstep(.35, 1., a) * w;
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
/** 给动画材质加布料：在它自己的着色代码里扰动法线，明暗跟着褶子走 */
function patchFabric(m, f, meters) {
  const own = m.onBeforeCompile, key = m.customProgramCacheKey;
  m.onBeforeCompile = (s, r) => {
    own(s, r);
    Object.assign(s.uniforms, { uFold: { value: f.fold }, uScale: { value: f.scale }, uDepth: { value: f.depth }, uWeave: { value: f.weave }, uMeters: { value: meters } });
    const put = (stage, at, code) => { if (!s[stage].includes(at)) console.error('[desk-pet] three-vrm 的材质代码变了，布料纹理没生效：', at); s[stage] = s[stage].replace(at, code); };
    put('vertexShader', '#include <common>', '#include <common>\nvarying vec3 vRest; varying vec2 vCloth; uniform vec2 uMeters;');
    put('vertexShader', '#include <begin_vertex>', '#include <begin_vertex>\nvRest = position; vCloth = uv * uMeters;');
    put('fragmentShader', '#include <common>', `#include <common>\n${FABRIC_GLSL}`);
    put('fragmentShader', 'vec3 nonPerturbedNormal = normal;', 'vec3 nonPerturbedNormal = normal;\nfloat fd = uFold > 0. ? foldAt(vRest) : 0., wv = weaveAt(vCloth);\nnormal = bump(-vViewPosition, normal, fd * uFold + wv * uDepth, faceDirection);');
    put('fragmentShader', 'vec3 col = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;', 'vec3 col = (reflectedLight.directDiffuse + reflectedLight.indirectDiffuse) * (uWeave > 0 ? mix(.86, 1.04, wv) : 1.);');
  };
  m.customProgramCacheKey = () => `${key()},fabric`;
}
/** 桌宠只有几百像素高，4K 贴图白占显存 */
function shrink(tex, max) {
  const w = tex.image.width, h = tex.image.height; if (w <= max && h <= max) return tex;
  const k = max / Math.max(w, h), c = document.createElement('canvas'); c.width = w * k; c.height = h * k; c.getContext('2d').drawImage(tex.image, 0, 0, c.width, c.height);
  const t = tex.clone(); t.source = new THREE.Source(c); t.needsUpdate = true; if (tex.image.close) tex.image.close(); return t;
}

export function createFinish({ renderer, scene, sun, ambient, root }) {
  let on = false, real = false, rim = null;
  const toonLight = { sun: sun.intensity, ambient: ambient.intensity };
  const cloths = new Map(); // 动画材质 → 带布料的版本

  function shadows(want) {
    sun.castShadow = renderer.shadowMap.enabled = want; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    if (!want) return;
    sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.012; sun.shadow.radius = 5;
    Object.assign(sun.shadow.camera, { left: -1.1, right: 1.1, top: 1.2, bottom: -1.2, near: 0.1, far: 8 }); sun.shadow.camera.updateProjectionMatrix();
    sun.target.position.set(0, 0.95, 0); scene.add(sun.target);
  }
  function lights(want) {
    shadows(want);
    if (!want) sun.target.position.set(0, 0, 0);
    sun.intensity = want ? toonLight.sun * 0.96 : toonLight.sun; ambient.intensity = toonLight.ambient; sun.color.set(want ? 0xfffaf4 : 0xffffff);
  }

  function cloth(toon, mesh) {
    let m = cloths.get(toon);
    if (!m) {
      const id = mesh.name.slice(3), f = FABRIC[(WHICH.find(([re]) => re.test(id)) || [0, 'solid'])[1]], img = toon.map && toon.map.image;
      m = toon.clone(); m.isOutline = false; m.side = toon.side;
      m.shadingToonyFactor = 0.12; m.shadingShiftFactor = -0.12; m.shadeColorFactor.setRGB(0.6, 0.5, 0.6); // 暗部偏暖紫，不发灰
      if (f.shine) { m.parametricRimColorFactor.setRGB(f.shine, f.shine, f.shine); m.parametricRimFresnelPowerFactor = 3; }
      patchFabric(m, f, img && img.width > 300 ? new THREE.Vector2(img.width / 1210, img.height / 1210) : new THREE.Vector2(0.1, 0.1)); // 自带贴图 1 米 = 1210 像素，其余一格 10 厘米
      cloths.set(toon, m); toon.addEventListener('dispose', () => { m.dispose(); cloths.delete(toon); });
    }
    m.map = m.shadeMultiplyTexture = toon.map; m.color.copy(toon.color).multiplyScalar(0.93); // 留点余量，白衣服才看得出褶子
    return m;
  }
  /** 描边从黑线换成同色系的深色细线 */
  function line(outline, base) {
    if (!outline.userData.line) outline.userData.line = [outline.outlineColorFactor.clone(), outline.outlineWidthFactor];
    const c = tint(base.map).clone().multiply(base.color); outline.outlineColorFactor.copy(c.multiplyScalar(0.32)); outline.outlineWidthFactor = outline.userData.line[1] * 0.8;
  }
  const tints = new WeakMap(), probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true }); probe.canvas.width = probe.canvas.height = 1;
  function tint(map) { if (!map || !map.image) return new THREE.Color(1, 1, 1); if (!tints.has(map)) { probe.drawImage(map.image, 0, 0, 1, 1); const d = probe.getImageData(0, 0, 1, 1).data; tints.set(map, new THREE.Color().setRGB(d[0] / 255, d[1] / 255, d[2] / 255, THREE.SRGBColorSpace)); } return tints.get(map); }

  return {
    /** 换回原来的材质（捏脸代码只认它们，改之前先调用） */
    restore() {
      root.traverse((o) => {
        if (!o.userData.toon) return;
        o.material = o.userData.toon; delete o.userData.toon; o.castShadow = o.receiveShadow = false;
        for (const m of [].concat(o.material)) if (m.userData.line) { m.outlineColorFactor.copy(m.userData.line[0]); m.outlineWidthFactor = m.userData.line[1]; delete m.userData.line; }
      });
    },
    apply(want) {
      if (want !== on) {
        on = want; lights(on);
        root.traverse((o) => { if (o.isMesh) [].concat(o.material).forEach((m) => { m.needsUpdate = true; }); });
        // three 每帧只上传一次网格，投影那一遍会把下一帧也记成「传过了」；关掉投影后的第一帧就漏传，脸和头发从此画不出来。推进一帧避开。
        if (!on) renderer.info.render.frame++;
      }
      if (!on) return;
      root.traverse((o) => {
        if (!o.isMesh || !o.visible || o.userData.toon) return;
        const list = [].concat(o.material), base = list.find((m) => !m.isOutline); if (!base || !base.isMToonMaterial) return;
        o.userData.toon = o.material; o.castShadow = true;
        o.receiveShadow = !/^Face|FaceEye|EyeIris|EyeHighlight|EyeWhite/.test(base.name.replace(/^N\d+_\d+_\d+_/, '')) || /SKIN/.test(base.name);
        for (const m of list) if (m.isOutline) line(m, base);
        if (/^衣服_/.test(o.name)) o.material = list.map((m) => (m.isOutline ? m : cloth(m, o)));
      });
    },
    /** 灯跟着镜头转；a：镜头绕角色的弧度 */
    aim(a) {
      if (rim) rim.position.set(-1.6 * Math.cos(a) - 2 * Math.sin(a), 2.4, -2 * Math.cos(a) + 1.6 * Math.sin(a));
      if (on || real) { const x = real ? 1.3 : 0.9, y = real ? 2.9 : 2.5; sun.position.set(x * Math.cos(a) + 2 * Math.sin(a), y, 2 * Math.cos(a) - x * Math.sin(a)); }
    },
    /** 写实角色：保留模型自带的贴图，换上皮肤透光、头发高光 */
    realistic() {
      real = true; shadows(true);
      const pm = new THREE.PMREMGenerator(renderer), room = new RoomEnvironment(); scene.environment = pm.fromScene(room, 0.05).texture; scene.environmentIntensity = 0.42; pm.dispose(); room.dispose();
      sun.intensity = 2.15; sun.color.set(0xfff1e2); ambient.intensity = 0.42;
      rim = new THREE.DirectionalLight(0xcfe0ff, 1.1); scene.add(rim, rim.target);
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
