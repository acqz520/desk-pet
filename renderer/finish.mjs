// 「插画」画风：照动漫上色的思路来，不追求真实。脸不按光照算明暗，只有刘海和下巴投下的影子；明暗两段、边缘干净，暗部换色相而不是变灰；
// 描边用各自的同色系；头发和身体背光一侧有一道轮廓光。切回「平涂」就是模型原样。
// 写实角色（非 MToon 材质的模型）走 realistic()：真实光照、皮肤透光、头发高光。
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const C3 = (r, g, b) => new THREE.Color().setRGB(r, g, b);
// 每类材质怎么画：shade 暗部乘的颜色，line 描边乘的颜色，toony 明暗边界多硬，shift 暗部占多少，flat 不按法线分明暗，warm 明暗交界处的暖色，rim 轮廓光，w 描边粗细
const KIND = {
  face: { shade: C3(0.98, 0.76, 0.72), line: C3(0.74, 0.42, 0.38), toony: 0.9, shift: 0, flat: 1, warm: 0.3, rim: 0, w: 0.95, lit: 0.955 },
  skin: { shade: C3(0.98, 0.74, 0.7), line: C3(0.74, 0.42, 0.38), toony: 0.9, shift: -0.08, flat: 0, warm: 0.3, rim: 0.12, w: 0.95, lit: 0.955 },
  hair: { shade: C3(0.68, 0.57, 0.74), line: C3(0.5, 0.4, 0.52), toony: 0.82, shift: -0.12, flat: 0, warm: 0.1, rim: 0, w: 0.85, lit: 1 },
  eye: { shade: C3(0.9, 0.83, 0.88), line: C3(1, 1, 1), toony: 0.9, shift: 0, flat: 1, warm: 0, rim: 0, w: 0, lit: 0.97 },
  lash: { shade: C3(0.9, 0.86, 0.9), line: C3(1, 1, 1), toony: 0.9, shift: 0, flat: 1, warm: 0, rim: 0, w: 0, lit: 1 },
  cloth: { shade: C3(0.68, 0.61, 0.78), line: C3(0.46, 0.4, 0.54), toony: 0.88, shift: -0.1, flat: 0, warm: 0.08, rim: 0.2, w: 1, lit: 1 },
  acc: { shade: C3(0.68, 0.58, 0.74), line: C3(0.46, 0.4, 0.54), toony: 0.88, shift: -0.08, flat: 0, warm: 0.08, rim: 0.12, w: 0.9, lit: 1 },
};
const kindOf = (name) => (/^ACC/i.test(name) ? 'acc' : /Face_\d+_SKIN/.test(name) ? 'face' : /SKIN/.test(name) ? 'skin' : /HAIR/i.test(name) ? 'hair' : /EyeIris|EyeWhite|EyeHighlight/.test(name) ? 'eye' : /FaceBrow|Eyeline|Eyelash|FaceMouth/.test(name) ? 'lash' : 'cloth');
/** 贴图坐标没出界的方向改成不首尾相接，不然镂空的边上会混进另一头的颜色：发梢、丝带尖外面飘着几个小点 */
export function clampEdges(root) {
  const inside = new Map(); // 贴图 → [横向, 纵向] 是否一直在 0..1 里，几个网格共用时要都满足
  root.traverse((o) => {
    const t = o.isMesh && o.geometry.attributes.uv; if (!t) return;
    const lo = [9, 9], hi = [-9, -9]; for (const i of o.geometry.index ? o.geometry.index.array : Array(t.count).keys()) [t.getX(i), t.getY(i)].forEach((v, k) => { lo[k] = Math.min(lo[k], v); hi[k] = Math.max(hi[k], v); });
    for (const m of [].concat(o.material)) for (const id of ['map', 'shadeMultiplyTexture', 'emissiveMap']) if (m[id]) inside.set(m[id], [0, 1].map((k) => lo[k] >= -0.001 && hi[k] <= 1.001 && (inside.get(m[id]) || [1, 1])[k]));
  });
  for (const [x, [s, t]] of inside) { if (s) x.wrapS = THREE.ClampToEdgeWrapping; if (t) x.wrapT = THREE.ClampToEdgeWrapping; x.needsUpdate = true; }
}
/** 针织的衣服画出针脚，其余布料保持干净 */
const KNIT = [[/^衣服_turtle/, 0.0085], [/^衣服_scarf/, 0.0085]];

const PAINT = `
uniform vec3 uRimDir, uSkin, uHemColor; uniform vec4 uHem; uniform float uFlat, uWarm, uRim, uBlush, uKnit, uHemLen, uThin; varying vec3 vTone; varying vec2 vCloth; float gLit = 1.;
float hemAt(){ if (uHemLen <= 0.) return 0.; float e = uHemLen - vCloth.y, w = fwidth(e) * .7 + 1e-5; vec2 a = smoothstep(uHem.xz - w, uHem.xz + w, vec2(e)), b = smoothstep(uHem.yw - w, uHem.yw + w, vec2(e)); return max(a.x - b.x, a.y - b.y); }
float knitAt(vec2 u){ if (uKnit <= 0.) return 1.; vec2 q = u / uKnit; float f = 1. - smoothstep(.25, .7, max(fwidth(q.x), fwidth(q.y))), c = fract(q.x) - .5; float h = sqrt(max(0., 1.-4.*c*c)) * (.72 + .28*sin(6.2832*(q.y*1.5 + abs(c)*1.6))); return mix(1., mix(.82, 1.05, h), f); }`;
/** 在 MToon 自己的着色代码里加画法。shared 是所有材质共用、每帧更新的参数 */
function patchPaint(m, kind, shared, knit, meters, hem) {
  const own = m.onBeforeCompile, key = m.customProgramCacheKey, K = KIND[kind], face = kind === 'face' || kind === 'eye' || kind === 'lash';
  m.onBeforeCompile = (s, r) => {
    own(s, r);
    Object.assign(s.uniforms, shared, { uFlat: { value: K.flat }, uWarm: { value: K.warm }, uRim: { value: K.rim }, uKnit: { value: knit }, uMeters: { value: meters }, uHemLen: { value: hem ? hem.len : 0 }, uHem: { value: new THREE.Vector4(...(hem ? hem.lines : [0, 0, 0, 0])) }, uHemColor: { value: new THREE.Color(hem ? hem.color : '#ffffff') } });
    const put = (stage, at, code) => { if (!s[stage].includes(at)) console.error('[desk-pet] three-vrm 的材质代码变了，插画画风不完整：', at); s[stage] = s[stage].replace(at, code); };
    put('vertexShader', '#include <common>', '#include <common>\nattribute vec3 aTone; varying vec3 vTone; varying vec2 vCloth; uniform vec2 uMeters; uniform vec3 uShift;');
    put('vertexShader', '#include <begin_vertex>', '#include <begin_vertex>\nvTone = aTone; vCloth = uv * uMeters;');
    // 脸上的影子：到稍微往上一点的地方去问「有没有被挡住」，刘海的影子就会落下来一截
    if (face) put('vertexShader', '#include <shadowmap_vertex>', '#include <shadowmap_vertex>\n#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0\n  vDirectionalShadowCoord[ 0 ] = directionalShadowMatrix[ 0 ] * vec4( worldPosition.xyz + uShift, 1. );\n#endif');
    put('fragmentShader', '#include <common>', `#include <common>\n${PAINT}`);
    put('fragmentShader', 'shading *= shadow;', `shading = max( shading, uFlat ) * smoothstep( .2, .8, shadow )${kind === 'skin' ? ' * ( 1. - smoothstep( .42, .58, vTone.x ) )' : ''}; gLit = shading;`); // 皮肤的 vTone.x：下巴底下固定留的影子
    put('fragmentShader', '#include <alphatest_fragment>', `#include <alphatest_fragment>\n${kind === 'hair' ? 'diffuseColor.rgb = mix( diffuseColor.rgb, uSkin, vTone.x * uThin );' : `diffuseColor.rgb *= 1. + ${kind === 'cloth' ? 'vTone' : 'vec3( 0., vTone.yz )'};`}\ndiffuseColor.rgb *= knitAt( vCloth );${kind === 'cloth' ? '\ndiffuseColor.rgb = mix( diffuseColor.rgb, uHemColor * ( 1. + vTone ), hemAt() );' : ''}`);
    put('fragmentShader', 'material.shadingShift = shadingShiftFactor;', `material.shadingShift = shadingShiftFactor;\n${kind === 'hair' ? 'material.shadeColor = mix( material.shadeColor, uSkin * shadeColorFactor / max( litFactor, vec3( .001 ) ), vTone.x * uThin );' : `material.shadeColor *= 1. + ${kind === 'cloth' ? 'vTone' : 'vec3( 0., vTone.yz )'};`}\nmaterial.shadeColor *= knitAt( vCloth );${kind === 'cloth' ? '\nmaterial.shadeColor = mix( material.shadeColor, uHemColor * ( 1. + vTone ) * shadeColorFactor / max( litFactor, vec3( .001 ) ), hemAt() );' : ''}`);
    put('fragmentShader', 'col += totalEmissiveRadiance;', `
  #if !defined( OUTLINE )
    col *= mix( vec3( 1. ), vec3( 1.04, .8, .72 ), 4. * gLit * ( 1. - gLit ) * uWarm );
    ${kind === 'face' ? `{ vec2 c = vec2( abs( vUv.x - .5 ) - .165, vUv.y - .648 ); float d = length( c * vec2( 1., 1.55 ) ); col = mix( col, col * vec3( 1., .62, .62 ), uBlush * ( 1. - smoothstep( .02, .1, d ) ) );
      float k = ( c.x + c.y * .45 ) / .026, line = ( 1. - smoothstep( .1, .17, abs( fract( k + .5 ) - .5 ) ) ) * step( abs( k ), 1.4 ) * ( 1. - smoothstep( .018, .026, abs( c.y ) ) ); col = mix( col, col * vec3( .95, .5, .5 ), line * smoothstep( .45, .9, uBlush ) * .8 ); }` : ''}
    float edge = smoothstep( .74, .84, 1. - saturate( dot( viewDir, nonPerturbedNormal ) ) ) * smoothstep( .2, .55, dot( nonPerturbedNormal, uRimDir ) );
    col += edge * uRim * ( .35 + col );
  #endif
  col += totalEmissiveRadiance * mix( .45, 1., gLit );`);
  };
  m.customProgramCacheKey = () => `${key()},paint-${kind}`;
}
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
/** 桌宠只有几百像素高，4K 贴图白占显存 */
function shrink(tex, max) {
  const w = tex.image.width, h = tex.image.height; if (w <= max && h <= max) return tex;
  const k = max / Math.max(w, h), c = document.createElement('canvas'); c.width = w * k; c.height = h * k; c.getContext('2d').drawImage(tex.image, 0, 0, c.width, c.height);
  const t = tex.clone(); t.source = new THREE.Source(c); t.needsUpdate = true; if (tex.image.close) tex.image.close(); return t;
}


/** ownHair：头发全是模型自带的；捏脸会另外加马尾，那些不往脸上投影 */
export function createFinish({ renderer, scene, sun, ambient, root, ownHair = false }) {
  let on = false, real = false, rim = null;
  const toonLight = { sun: sun.intensity, ambient: ambient.intensity };
  const painted = new Map(); // 原材质 → 插画版
  const hairShade = KIND.hair.shade.clone();
  const shared = { uBlush: { value: 0 }, uThin: { value: 1 }, uRimDir: { value: new THREE.Vector3(-0.72, 0.42, -0.2).normalize() }, uSkin: { value: C3(0.96, 0.8, 0.7) }, uShift: { value: new THREE.Vector3(0, 0.0095, 0.002) } };
  let px = 0.002; // 屏幕上一个像素对应多少米，描边粗细按它定

  function shadows(want) {
    sun.castShadow = renderer.shadowMap.enabled = want; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    if (!want) return;
    sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.012; sun.shadow.radius = 5;
    Object.assign(sun.shadow.camera, { left: -1.1, right: 1.1, top: 1.2, bottom: -1.2, near: 0.1, far: 9 }); sun.shadow.camera.updateProjectionMatrix();
    sun.target.position.set(0, 0.95, 0); scene.add(sun.target);
  }
  function lights(want) {
    shadows(want);
    if (!want) sun.target.position.set(0, 0, 0);
    // 亮部只比贴图本来的颜色亮一点点；原来的光过亮，肤色会被冲成黄白
    sun.intensity = want ? Math.PI * 0.76 : toonLight.sun; ambient.intensity = want ? Math.PI * 0.31 : toonLight.ambient;
  }

  function paint(toon, mesh) {
    const kind = kindOf(toon.name), K = KIND[kind];
    let m = painted.get(toon);
    if (!m) {
      const knit = (KNIT.find(([re]) => re.test(mesh.name)) || [0, 0])[1], img = toon.map && toon.map.image;
      m = toon.clone(); m.isOutline = toon.isOutline; m.side = toon.side;
      patchPaint(m, kind, shared, knit, img && img.width > 300 && /^衣服/.test(mesh.name) ? new THREE.Vector2(img.width / 1210, img.height / 1210) : new THREE.Vector2(0.1, 0.1), mesh.userData.hem); // 自带贴图 1 米 = 1210 像素，其余一格 10 厘米
      painted.set(toon, m); toon.addEventListener('dispose', () => { m.dispose(); painted.delete(toon); });
    }
    for (const k of ['map', 'normalMap', 'emissiveMap']) if (m[k] !== toon[k]) { m[k] = toon[k]; m.needsUpdate = true; }
    m.shadeMultiplyTexture = toon.map; m.color.copy(toon.color).multiplyScalar(K.lit); m.shadeColorFactor.copy(m.color).multiply(kind === 'hair' ? hairShade : K.shade); m.emissive.copy(toon.emissive); m.emissiveIntensity = toon.emissiveIntensity;
    m.shadingToonyFactor = K.toony; m.shadingShiftFactor = K.shift; m.parametricRimColorFactor.setRGB(0, 0, 0);
    m.update(0); // 镂空的门槛要靠它写进着色器，而加载时只有原材质会自动写
    if (toon.isOutline) { m.outlineColorFactor.copy(K.line); m.outlineLightingMixFactor = 1; m.outlineWidthMode = 'worldCoordinates'; m.userData.w = K.w; m.outlineWidthFactor = width(K.w); }
    return m;
  }
  // 头发只有下巴以上的部分投影：刘海在脸上的影子好看，长发落在衣服上的影子像沾了污渍
  const cut = { value: 0 }, hairDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  hairDepth.onBeforeCompile = (s) => {
    s.uniforms.uCut = cut;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying float vRestY;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvRestY = position.y;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uCut; varying float vRestY;').replace('void main() {', 'void main() {\n  if ( vRestY < uCut ) discard;');
  };
  hairDepth.customProgramCacheKey = () => 'hair-top';
  const lines = new Map();
  function lineOf(toon, geo) {
    if (geo && !geo.groups.length) { const n = geo.index ? geo.index.count : geo.attributes.position.count; geo.addGroup(0, n, 0); geo.addGroup(0, n, 1); }
    if (!lines.has(toon)) { const m = toon.clone(); m.isOutline = true; m.side = THREE.BackSide; lines.set(toon, m); toon.addEventListener('dispose', () => { m.dispose(); lines.delete(toon); }); }
    return lines.get(toon);
  }
  /** 硬边的配饰（蝴蝶结、帽子）另建一份法线连续的网格来描边，不然棱角处会断线、重影 */
  function outline(o, toon) {
    const src = o.geometry, g = new THREE.BufferGeometry(), p = src.attributes.position, seen = new Map(), id = [], pos = [], idx = [];
    for (let i = 0; i < p.count; i++) { const k = `${Math.round(p.getX(i) * 2e4)},${Math.round(p.getY(i) * 2e4)},${Math.round(p.getZ(i) * 2e4)}`; if (!seen.has(k)) { seen.set(k, pos.length / 3); pos.push(p.getX(i), p.getY(i), p.getZ(i)); } id.push(seen.get(k)); }
    const n = src.index ? src.index.count : p.count; for (let i = 0; i < n; i += 3) { const t = [0, 1, 2].map((k) => id[src.index ? src.index.getX(i + k) : i + k]); if (t[0] !== t[1] && t[1] !== t[2] && t[0] !== t[2]) idx.push(...t); }
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2)); g.setIndex(idx); g.computeVertexNormals();
    const l = new THREE.Mesh(g, lineOf(toon)); l.name = '描边'; l.frustumCulled = false; l.userData.isLine = true; o.add(l); o.userData.line = l;
    src.addEventListener('dispose', () => { g.dispose(); l.removeFromParent(); delete o.userData.line; });
  }
  /** 描边约 1.2 像素；凑近看时按实际粗细，不会越放越粗 */
  const width = (w) => w * Math.max(0.00085, px * 1.2);

  return {
    /** 换回原来的材质（捏脸代码只认它们，改之前先调用） */
    restore() {
      root.traverse((o) => {
        if (!o.userData.toon) return;
        if (o.userData.isLine) o.visible = false;
        o.material = o.userData.toon; delete o.userData.toon; o.castShadow = o.receiveShadow = false;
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
        if (!o.isMesh || !o.visible || o.userData.toon || o.name === 'peek') return;
        if (o.userData.isLine) { o.visible = true; o.userData.toon = o.material; o.material = paint(o.material, o); return; }
        const list = [].concat(o.material), base = list.find((m) => !m.isOutline); if (!base || !base.isMToonMaterial) return;
        const kind = kindOf(base.name);
        if (list.length === 1 && /^(acc|hair)$/.test(kind)) { if (o.isSkinnedMesh) list.push(lineOf(base, o.geometry)); else if (!o.userData.line) outline(o, base); } // 配饰和马尾原来没有描边，补上才和身体是一个画风
        const made = list.map((m) => paint(m, o));
        o.userData.toon = o.material; o.material = made.length > 1 ? made : made[0];
        // 脸不给自己投影，不然鼻子和眼窝会脏；帽子、耳机这类大件也不投，帽檐的影子横在脸上像戴了面罩
        if (kind === 'acc' && !o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
        const own = ownHair || !!o.geometry.attributes.aTone; if (kind === 'hair' && own) o.customDepthMaterial = hairDepth;
        o.castShadow = !['face', 'eye', 'lash'].includes(kind) && (kind !== 'hair' || own) && !(kind === 'acc' && !o.isSkinnedMesh && o.parent.children.some((c) => c.geometry && c.geometry.boundingSphere && c.geometry.boundingSphere.radius > 0.08)) && !o.userData.noShadow;
        o.receiveShadow = !/^衣服_(shorts|pants|wide)/.test(o.name); // 上衣下摆的影子落在裤子上，形状不好看
      });
    },
    get on() { return on; },
    /** 下巴在 T 字姿势下的高度 */
    chin(y) { cut.value = y; },
    /** 脸红 0..1 */
    blush(v) { shared.uBlush.value = v; },
    /** 肤色（刘海边缘透出来用）和发色（浅色头发的暗部画浅一点、暖一点，黑头发少透一点肤色，不然都像脏了），apply 之前给 */
    tones(skin, hair) { shared.uSkin.value.copy(skin); const l = 0.3 * hair.r + 0.59 * hair.g + 0.11 * hair.b; hairShade.copy(KIND.hair.shade).lerp(C3(0.84, 0.72, 0.78), THREE.MathUtils.smoothstep(l, 0.12, 0.6)); shared.uThin.value = 0.35 + 0.65 * THREE.MathUtils.smoothstep(l, 0.02, 0.1); },
    /** 一个像素对应多少米（镜头远近、窗口大小变了以后调用） */
    zoom(v) { px = v; for (const m of painted.values()) if (m.isOutline) m.outlineWidthFactor = width(m.userData.w); },
    /** 灯跟着镜头转；a：镜头绕角色的弧度 */
    aim(a) {
      if (rim) rim.position.set(-1.6 * Math.cos(a) - 2 * Math.sin(a), 2.4, -2 * Math.cos(a) + 1.6 * Math.sin(a));
      if (on || real) { const x = real ? 1.3 : 0.95, y = real ? 2.9 : 3.55; sun.position.set(x * Math.cos(a) + 2 * Math.sin(a), y, 2 * Math.cos(a) - x * Math.sin(a)); }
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
