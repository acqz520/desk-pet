// VRoid 做的角色材质、骨骼、脸贴图都是同一套规格，这里是捏脸的女孩和现成的角色共用的处理。
import * as THREE from 'three';

/** 是不是 VRoid 做的模型：材质命名统一，才知道哪块是脸、哪块是头发 */
export const isVroid = (names) => names.some((n) => /Face_\d+_SKIN/.test(n)) && names.some((n) => /HAIR/.test(n));
/** 材质的平均颜色（线性空间）；接近纯黑的是贴图底色，不算 */
export function averageColor(m) {
  const n = 64, c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true }), sum = new THREE.Color(0, 0, 0), one = new THREE.Color(); c.width = c.height = n; let k = 0;
  if (m.map) { x.drawImage(m.map.image, 0, 0, n, n); const d = x.getImageData(0, 0, n, n).data; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 127 && d[i] + d[i + 1] + d[i + 2] > 45) { sum.add(one.setRGB(d[i] / 255, d[i + 1] / 255, d[i + 2] / 255, THREE.SRGBColorSpace)); k++; } }
  return k ? sum.multiplyScalar(1 / k).multiply(m.color) : m.color.clone();
}
/** 眉毛和睫毛透过刘海隐约可见（动漫常用画法），不然表情有一半被头发挡住。o：眉毛或睫毛的网格；材质变色时要自己同步 */
export function createPeek(o) {
  const src = [].concat(o.material)[0], mat = src.clone(); mat.name = `PEEK_${src.name}`; mat.transparent = true; mat.opacity = 0.42; mat.depthWrite = false;
  const own = mat.onBeforeCompile, key = mat.customProgramCacheKey;
  mat.onBeforeCompile = (s, r) => { own(s, r); s.vertexShader = s.vertexShader.replace('#include <logdepthbuf_vertex>', '#include <logdepthbuf_vertex>\n{ vec4 q = projectionMatrix * vec4( mvPosition.xy, mvPosition.z + .034, 1. ); gl_Position.z = q.z / q.w * gl_Position.w; }'); }; // 只往镜头方向提前 3.4 厘米：压过刘海，压不过手和帽子
  mat.customProgramCacheKey = () => `${key()},peek`;
  const p = new THREE.SkinnedMesh(o.geometry, mat); p.name = 'peek'; p.frustumCulled = false; p.renderOrder = 30; o.parent.add(p); p.bind(o.skeleton, o.bindMatrix);
  p.morphTargetInfluences = o.morphTargetInfluences; p.morphTargetDictionary = null; return { o: p, mat, src };
}
export const isBrow = (name) => /FaceBrow|FaceEyeline/.test(name);
/** 嘴的线画深一点，小尺寸下也看得清在笑。x：脸贴图的画布，S 见方 */
export function drawMouth(x, S, color) { x.strokeStyle = color; x.lineCap = 'round'; x.lineWidth = 4.5 * (S / 1024); x.beginPath(); x.moveTo(0.448 * S, 0.7565 * S); x.lineTo(0.552 * S, 0.7565 * S); x.stroke(); }

/** 头整个放大 k 倍，头发的碰撞球跟着放大 */
export function bigHead(vrm, k) {
  const head = vrm.humanoid.getRawBoneNode('head'); head.scale.setScalar(k);
  for (const c of vrm.springBoneManager ? vrm.springBoneManager.colliders : []) { let b = c.parent; while (b && b !== head) b = b.parent; if (b && c.shape.radius) c.shape.radius *= k; }
}
/** 现成的角色（不能捏脸）：头放大到「动漫比例」，嘴描深，眉毛透出来。返回头放大了几倍 */
export function animeLook(vrm, toons) {
  const k = 1.2, meshes = []; bigHead(vrm, k);
  vrm.scene.traverse((o) => { if (o.isSkinnedMesh && isBrow([].concat(o.material)[0].name)) meshes.push(o); }); meshes.forEach(createPeek);
  const face = toons.filter((m) => /Face_\d+_SKIN/.test(m.name) && m.map), old = face.length && face[0].map;
  if (old) {
    const S = 1024, c = document.createElement('canvas'), x = c.getContext('2d'); c.width = c.height = S; x.drawImage(old.image, 0, 0, S, S); x.globalCompositeOperation = 'multiply'; drawMouth(x, S, 'rgba(171,81,76,.8)'); // 正片叠底：深肤色上也是同色系的深色
    const t = new THREE.CanvasTexture(c); for (const p of ['colorSpace', 'flipY', 'wrapS', 'wrapT', 'magFilter', 'minFilter', 'channel']) t[p] = old[p]; t.anisotropy = 4;
    for (const m of face) if (m.map === old) { m.map = t; if (m.shadeMultiplyTexture) m.shadeMultiplyTexture = t; }
  }
  return k;
}
