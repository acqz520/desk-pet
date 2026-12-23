// 3D 角色（VRM）：加载、待机动作、把面捕参数和全身识别结果变成表情和骨骼动作。桌宠和演示页共用。
// 依赖页面先加载 tracking/body-solver.js（全局 BodySolver），并用 importmap 提供 three、three/addons/、@pixiv/three-vrm。
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { clampEdges, createFinish } from './finish.mjs';
import { animeLook, averageColor, isVroid } from './vroid.mjs';
import { createClearance } from './clearance.mjs';
import { canCustomize, createCustomizer } from './vrm-custom.mjs';
import { sanitizeLook } from './look.mjs';
import { PART_NAMES, faceParts, facePresets, faceTargets, gaze, readFaceTraits, weakGrin } from './vrm-face.mjs';
import { reachFoot } from './leg-ik.mjs';
import { REST } from './pose.mjs';
import { createDirector, createMotion } from './motion.mjs';
import { createEffects } from './effects.mjs';

const FOV = 20;
const FINGERS = ['Index', 'Middle', 'Ring', 'Little'];
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const rad = (d) => (d * Math.PI) / 180, TAU = Math.PI * 2;
const euler = (x, y, z) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z, 'YXZ'));

export async function createVrmAvatar({ canvas, url, width, height, pixelRatio = window.devicePixelRatio || 1, mirror = true }) {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(pixelRatio);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 50);
  const sun = new THREE.DirectionalLight(0xffffff, Math.PI * 0.85);
  sun.position.set(0.6, 1.4, 2);
  const ambient = new THREE.AmbientLight(0xffffff, 0.9);
  scene.add(sun, ambient);

  const loader = new GLTFLoader();
  loader.register((p) => new VRMLoaderPlugin(p));
  const gltf = await loader.loadAsync(url);
  const vrm = gltf.userData.vrm;
  VRMUtils.removeUnnecessaryVertices(gltf.scene);
  VRMUtils.rotateVRM0(vrm); // VRM 0.x 默认背对镜头
  vrm.scene.traverse((o) => { o.frustumCulled = false; });
  clampEdges(vrm.scene);
  scene.add(vrm.scene);
  if (vrm.lookAt) { vrm.lookAt.target = null; vrm.lookAt.autoUpdate = false; }

  // ---- 骨骼：T 字姿势下的位置交给换算代码，各模型比例不同也能用 ----
  const h = vrm.humanoid;
  h.resetNormalizedPose();
  vrm.scene.updateMatrixWorld(true);
  const rest = {}, node = {};
  for (const name of Object.keys(h.humanBones)) {
    const n = h.getNormalizedBoneNode(name);
    if (!n) continue;
    node[name] = n;
    rest[name] = n.getWorldPosition(new THREE.Vector3()).toArray();
  }
  const makeSolver = () => self.BodySolver.createBodySolver({ mirror, rest: { ...self.BodySolver.defaultRest(), ...rest } });
  let solver = makeSolver();
  // 镜头数值是按 pixiv 女孩（身高 1.54 米）调的，别的角色按身高等比缩放
  const box = new THREE.Box3().setFromObject(vrm.scene);
  const size = (box.max.y - box.min.y) / 1.54;
  let hipsRestY = node.hips.position.y;
  const feet = ['leftFoot', 'rightFoot', 'leftToes', 'rightToes'].filter((n) => node[n]);

  // ---- 面捕时，识别不到的部位停在这个站姿（换算代码按它算的） ----
  const relaxed = {};
  for (const [side, s] of [['left', 1], ['right', -1]]) {
    relaxed[side + 'UpperArm'] = euler(0, 0, -s * rad(72));
    relaxed[side + 'LowerArm'] = euler(0, -s * rad(12), 0);
    FINGERS.forEach((f, i) => {
      for (const [seg, a] of [['Proximal', 14], ['Intermediate', 20], ['Distal', 12]]) relaxed[side + f + seg] = euler(0, 0, -s * rad(a + i * 3));
    });
  }
  let time = 0, focus = { x: 0, y: 0 }, nextBlink = 2, tracking = null;
  const IDENT = new THREE.Quaternion();
  function idlePose() {
    const br = Math.sin(time * 1.6), p = { ...relaxed, hips: euler(0, 0, rad(0.8) * Math.sin(time * 0.7)), spine: euler(rad(1) * br, 0, -rad(0.8) * Math.sin(time * 0.7)), chest: euler(rad(0.8) * br, 0, 0) };
    p.leftUpperArm = euler(0, 0, -rad(72 + 1.5 * br)); p.rightUpperArm = euler(0, 0, rad(72 + 1.5 * br));
    return p;
  }

  // ---- 捏脸 ----
  const custom = canCustomize(vrm) ? createCustomizer(vrm, node) : null; // 要趁还是 T 字姿势时记录原始状态
  const finish = createFinish({ renderer, scene, sun, ambient, root: vrm.scene, ownHair: !custom });
  const toons = []; vrm.scene.traverse((o) => { for (const m of [].concat(o.material || [])) if (m.isMToonMaterial) toons.push(m); });
  const anime = toons.length > 0; let headK = 1;
  if (!anime) finish.realistic();
  else if (!custom && isVroid(toons.map((m) => m.name))) { // VRoid 做的现成角色不能捏脸，画法和比例跟捏脸的女孩默认一样：原样的光太亮，脸会冲成黄白
    headK = animeLook(vrm, toons);
    const [skin, hair] = [/Face_\d+_SKIN/, /_HAIR/].map((re) => averageColor(toons.find((m) => re.test(m.name))));
    finish.tones(skin, hair); finish.chin(rest.neck[1]); finish.apply(true);
  }
  let look = null;
  // ---- 平时的姿势和小动作（pose.mjs、motion.mjs） ----
  const director = createDirector(), effects = createEffects(scene);
  /** 身体和衣服的面（T 字姿势），手臂、头发、尾巴这类配饰不算 */
  function trunk() {
    const limbs = new Set(['head', 'leftShoulder', 'rightShoulder', 'leftUpperArm', 'rightUpperArm'].map((n) => h.getRawBoneNode(n))), known = new Map(), out = [], v = new THREE.Vector3();
    const skip = (b) => { if (!b) return false; if (!known.has(b)) known.set(b, limbs.has(b) || skip(b.parent)); return known.get(b); };
    vrm.scene.traverse((o) => {
      if (!o.isSkinnedMesh || !o.geometry.index || /^acc/i.test([].concat(o.material)[0].name)) return;
      const { index, attributes: { position: p, skinIndex: j, skinWeight: w } } = o.geometry, seen = new Map();
      const at = (i) => { if (!seen.has(i)) { let k = 0; for (let q = 1; q < 4; q++) if (w.getComponent(i, q) > w.getComponent(i, k)) k = q; seen.set(i, skip(o.skeleton.bones[j.getComponent(i, k)]) ? null : v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld).toArray()); } return seen.get(i); };
      for (let i = 0; i < index.count; i += 3) { const t = [0, 1, 2].map((q) => at(index.getX(i + q))); if (t.every(Boolean)) out.push(t); }
    });
    return out;
  }
  const motion = createMotion(custom ? { rest, place: custom.place } : {
    rest, place: (seg, p) => p.map((v, i) => rest[seg][i] + size * (seg === 'head' ? headK : 1) * (v - REST[seg][i])),
    clear: createClearance(trunk(), { axis: [rest.hips[0], rest.hips[2]], span: [rest.hips[1] - 0.24 * size, rest.hips[1] + 0.15 * size], k: size }),
  });
  const swing = { a: 0, v: 0, to: 0 }; // 被拎着时身子像钟摆一样晃
  let fade = 0; const from = {}, fromHips = new THREE.Vector3(); // 在面捕和待机之间切换时的过渡
  const glance = { x: 0, y: 0, next: 1 };

  /** 换上捏脸数据（look.mjs 的格式）；live：正在拖滑杆，表情先不重算。模型不支持时抛错。 */
  function setLook(raw, opts) {
    if (!custom) throw new Error('这个模型还不支持捏脸，目前只支持 3D 女孩');
    look = sanitizeLook(raw);
    director.dress(look);
    finish.restore();
    const shaped = custom.apply(look, opts);
    finish.tones(custom.skinColor(), custom.hairColor(look)); finish.apply(look.picks.finish === 'soft'); finish.aim(rad(view.yaw || 0));
    if (!shaped) return;
    for (const name of Object.keys(node)) rest[name] = custom.restOf(name);
    finish.chin(rest.neck[1]);
    hipsRestY = node.hips.position.y;
    solver = makeSolver();
  }

  // ---- 每帧 ----
  const current = {};
  const traits = readFaceTraits(vrm);
  const face = { blinkL: 0, blinkR: 0, aa: 0, happy: 0, relaxed: 0, surprised: 0, yaw: 0, pitch: 0, blush: 0 };
  const expr = (name, v) => { if (vrm.expressionManager) vrm.expressionManager.setValue(name, clamp(v, 0, 1)); };
  // VRoid 模型的脸有几十个细分部件（笑眼、眯眼、虎牙……），直接用它们拼神态
  const partMeshes = [], parts = Object.fromEntries(PART_NAMES.map((n) => [n, 0])), bound = new Set();
  vrm.scene.traverse((o) => { if (!o.morphTargetDictionary) return; const at = {}; for (const [k, i] of Object.entries(o.morphTargetDictionary)) { const n = (k.match(/Fcl_(\w+)$/) || [])[1]; if (n in parts) at[n] = i; } if ('EYE_Joy_L' in at) partMeshes.push([o, at]); });
  const mouth = partMeshes.find(([o]) => /FaceMouth/.test([].concat(o.userData.toon || o.material)[0].name)), weak = mouth ? weakGrin(mouth[0].geometry.morphAttributes.position[mouth[1].MTH_Joy], size) : 0;
  for (const e of vrm.expressionManager ? vrm.expressionManager.expressions : []) for (const b of e.binds || e._binds || []) if (Number.isInteger(b.index)) for (const [o, at] of partMeshes) for (const n in at) if (at[n] === b.index && (b.primitives || []).includes(o)) bound.add(n);

  function update(dt) {
    dt = clamp(dt, 0, 0.1) || 0; // 网页第一帧的时间可能比起点还早，算出来是负数，不夹住表情会冲到几十亿、整张脸飞出画面
    time += dt;
    const p = tracking && tracking.params, bones = tracking && tracking.bones, driven = !!(bones && Object.keys(bones).some((k) => k !== 'headFallback'));
    if (driven !== !!update.driven) { update.driven = driven; fade = 1; for (const n of Object.keys(node)) (from[n] = from[n] || new THREE.Quaternion()).copy(node[n].quaternion); fromHips.copy(node.hips.position); for (const n of Object.keys(node)) current[n] = from[n].clone(); motion.snap(); }
    const now = director.update(driven || p ? 0 : dt);
    if (driven) trackedPose(dt, p, bones); else freePose(dt, p, now);
    if (fade > 0) { fade = Math.max(0, fade - dt / 0.4); const k = fade * fade * (3 - 2 * fade); for (const n of Object.keys(node)) node[n].quaternion.slerp(from[n], k); node.hips.position.lerp(fromHips, k); }

    // ---- 表情 ----
    nextBlink -= dt;
    const blink = nextBlink < 0.14 ? 1 - Math.abs(nextBlink - 0.07) / 0.07 : 0;
    if (nextBlink < 0) nextBlink = Math.random() < 0.15 ? 0.3 : 2 + Math.random() * 3; // 偶尔连眨两下
    let g, fp = null;
    if (p) g = { ...faceTargets(p, traits), blush: 0 };
    else {
      const f = { smile: 0.5, ...now.face }, head = now.pose.head;
      if ((glance.next -= dt) < 0) { glance.next = 0.9 + Math.random() * 2; glance.x = (Math.random() - 0.5) * 0.12; glance.y = (Math.random() - 0.5) * 0.08; } // 眼珠时不时微动，不发直
      // 头歪着、转着的时候，眼睛仍看向你（或者看鼠标）
      const see = now.look ? { x: now.look[0], y: -now.look[1] } : { x: focus.x * 0.6 - head[1] / 26, y: -focus.y * 0.6 + head[0] / 30 };
      g = { blinkL: blink, blinkR: blink, aa: 0, happy: 0, relaxed: 0, surprised: 0, blush: f.blush || 0, ...gaze(clamp(see.x + glance.x, -1, 1), clamp(see.y + glance.y, -1, 1), traits) };
      if (partMeshes.length) { fp = faceParts(f, face.blinkL, face.blinkR, weak); g.blinkL = g.blinkR = blink; } else { const q = facePresets(f, traits); Object.assign(g, q, { blinkL: Math.max(q.blinkL, blink * (1 - q.happy)), blinkR: Math.max(q.blinkR, blink * (1 - q.happy)) }); }
    }
    if (!anime) g.relaxed = Math.max(g.relaxed, 0.3 * clamp(1 - g.aa - g.happy - g.surprised, 0, 1)); // 真人脸完全没表情时像在生气，留一点笑意
    for (const k of Object.keys(face)) face[k] += (g[k] - face[k]) * (1 - Math.exp(-dt * (k.startsWith('blink') ? 45 : k === 'blush' ? 5 : 20)));
    const own = partMeshes.length && !p; // 细分部件自己画眨眼
    expr('blinkLeft', own ? 0 : face.blinkL); expr('blinkRight', own ? 0 : face.blinkR);
    for (const k of ['aa', 'happy', 'relaxed', 'surprised']) expr(k, face[k]);
    if (vrm.lookAt) { vrm.lookAt.yaw = face.yaw; vrm.lookAt.pitch = face.pitch; }
    for (const n of PART_NAMES) parts[n] += ((fp ? fp[n] : 0) - parts[n]) * (/Close/.test(n) && fp ? 1 : 1 - Math.exp(-dt * 16));
    finish.blush(face.blush);
    if (custom) custom.animate(time);
    vrm.update(dt);
    for (const [o, at] of partMeshes) for (const n in at) o.morphTargetInfluences[at[n]] = bound.has(n) ? o.morphTargetInfluences[at[n]] + parts[n] : parts[n]; // 标准表情也在用的部件每帧会被清零，加上去；其余直接写
    if (custom) custom.drape(dt);

    // ---- 漫画符号、影子 ----
    const hp = node.head.getWorldPosition(new THREE.Vector3()), k = custom ? custom.headScale() : size * headK;
    for (const f of now.fx) effects.spawn(f, { k, size: clamp(view.h / 1.35, 1, 1.5) }); // 镜头远时符号画大一点，小窗口里也看得清
    const low = Math.min(...feet.map((f) => node[f].getWorldPosition(new THREE.Vector3()).y - rest[f][1]));
    effects.update(dt, { x: hp.x, y: hp.y + 0.08 * k, z: hp.z, k }, { x: node.hips.position.x * 0.5 + (tracking ? move.x * size * 0.5 : 0), z: 0.01, lift: Number.isFinite(low) ? Math.max(0, low) : 0, w: 0.52 * size * (look && look.picks.ratio === 'chibi' ? 0.85 : 1) });
  }

  /** 平时：站姿 + 小动作，头和胸口跟着鼠标转一点；只识别到脸时头由面捕决定 */
  function freePose(dt, p, now) {
    const g = now.pose, head = p ? [-p.ParamAngleY, p.ParamAngleX, -p.ParamAngleZ] : [g.head[0] + focus.y * 13, g.head[1] + focus.x * 24, g.head[2] - focus.x * 3];
    const chest = p ? g.chest : [g.chest[0] + focus.y * 2, g.chest[1] + focus.x * 7, g.chest[2]];
    const r = motion.step(dt, { ...g, head, chest }, now.speed);
    for (const [name, n] of Object.entries(node)) n.quaternion.copy(r.bones[name] || IDENT);
    node.hips.position.copy(r.hips);
    // 被拎着：绕头顶摆
    swing.v += (-((TAU * 1.05) ** 2) * (swing.a - swing.to) - 2 * 0.16 * TAU * 1.05 * swing.v) * dt; swing.a = clamp(swing.a + swing.v * dt, -0.34, 0.34); swing.to *= Math.exp(-dt * 9);
    const py = rest.head[1] + 0.2 * size; vrm.scene.rotation.z = swing.a + (vrm.scene.userData.tilt || 0); vrm.scene.position.set(py * Math.sin(swing.a), py * (1 - Math.cos(swing.a)), 0);
  }

  const seenAt = {}, held = {}; // 每根骨骼上次看见是什么时候、什么角度
  const move = { x: 0, lift: 0 }; // 左右走动、跳起
  let dance = null; // 照着整段算好的舞跳：{ solver, data, sample, roam }
  const grip = {}, pin = { left: null, right: null }, hold = { left: 0, right: 0 }, smooth01 = (t) => t * t * (3 - 2 * t), slide = { x: 0, z: 0 }; // 每根骨头跟得多紧；踩实的脚钉在哪；为了不打滑整个人挪了多少
  /** 踩实的脚钉在原地、贴着地：真人和角色腿长比例不同，只照搬关节角度，脚会打滑、悬空。身子先挪一点，剩下的弯腿补上 */
  function plantFeet(dt, planted) {
    const v = new THREE.Vector3(), want = [], spot = {}; vrm.scene.updateMatrixWorld(true);
    for (const s of ['left', 'right']) {
      if (!node[s + 'Foot']) continue;
      hold[s] = clamp(hold[s] + (planted[s] ? dt : -dt) / 0.1, 0, 1); // 踩下、抬起各用 0.1 秒过渡，不跳
      if (!planted[s] && !hold[s]) { pin[s] = null; continue; }
      const p = node[s + 'Foot'].getWorldPosition(v); if (!pin[s]) pin[s] = { x: p.x + slide.x, z: p.z + slide.z };
      if (planted[s]) { pin[s].x += (p.x - pin[s].x) * dt * 0.6; pin[s].z += (p.z - pin[s].z) * dt * 0.6; want.push([pin[s].x - p.x, pin[s].z - p.z]); } // 慢慢松回画面里的真实位置，不越挪越远
      spot[s] = pin[s];
    }
    const to = want.length ? [0, 1].map((k) => clamp(want.reduce((q, w) => q + w[k], 0) / want.length, -0.3 * size, 0.3 * size)) : [slide.x * Math.exp(-dt * 2), slide.z * Math.exp(-dt * 2)];
    const k = 1 - Math.exp(-dt * 30); slide.x += (to[0] - slide.x) * k; slide.z += (to[1] - slide.z) * k;
    node.hips.position.x += slide.x; node.hips.position.z += slide.z; vrm.scene.updateMatrixWorld(true);
    const side = new THREE.Vector3(1, 0, 0).applyQuaternion(node.hips.getWorldQuaternion(new THREE.Quaternion()));
    for (const s of Object.keys(spot)) {
      const p = node[s + 'Foot'].getWorldPosition(new THREE.Vector3()), d = new THREE.Vector3(spot[s].x, rest[s + 'Foot'][1], spot[s].z).sub(p).multiplyScalar(smooth01(hold[s])).clampLength(0, 0.2 * size);
      if (d.length() > 1e-4) reachFoot(node[s + 'UpperLeg'], node[s + 'LowerLeg'], node[s + 'Foot'], p.add(d), side);
    }
  }
  function trackedPose(dt, p, bones) {
    const target = idlePose(); swing.a = swing.v = 0; vrm.scene.rotation.z = 0; vrm.scene.position.set(0, 0, 0);
    // 看得见的部位用识别结果，看不见的留在待机姿势
    for (const [k, q] of Object.entries(bones)) if (k !== 'headFallback') { target[k] = held[k] = new THREE.Quaternion(...q); seenAt[k] = time; }
    // 刚被挡住、转身时漏了几帧：先停在原处，别马上甩回待机
    for (const k of Object.keys(held)) if (!bones[k]) { if (time - seenAt[k] < 0.4) target[k] = held[k]; else delete held[k]; }
    // 头：有脸用面捕角度（+X 转向屏幕右、+Y 抬头、+Z 在画面里顺时针），没脸用耳朵和鼻子估计；都没有就看鼠标
    let head;
    if (p) head = euler(-rad(p.ParamAngleY), rad(p.ParamAngleX), -rad(p.ParamAngleZ));
    else if (bones.headFallback) head = new THREE.Quaternion(...bones.headFallback);
    else head = euler(rad(focus.y * 14), rad(focus.x * 28), 0);
    if (p && dance) { // 跟视频跳时脸的角度是相对镜头的，换成相对胸口的；脖子最多转 80 度
      const q = IDENT.clone(); for (const n of ['hips', 'spine', 'chest']) if (bones[n]) q.multiply(target[n]);
      head = q.invert().multiply(head); const a = 2 * Math.acos(Math.min(1, Math.abs(head.w))); if (a > rad(80)) head = IDENT.clone().slerp(head, rad(80) / a);
      if (bones.headFallback) head.slerp(new THREE.Quaternion(...bones.headFallback), clamp((Math.abs(p.ParamAngleX) - 18) / 10, 0, 1)); // 脸的角度到 30 度就封顶，再侧就看耳朵和鼻子
    }
    target.neck = IDENT.clone().slerp(head, 0.4);
    target.head = IDENT.clone().slerp(head, 0.6);

    for (const [name, n] of Object.entries(node)) {
      const t = target[name] || IDENT;
      const c = current[name] || (current[name] = t.clone());
      // 识别结果已经去过抖，这里跟紧，跳舞才不拖；看不见了、回待机时慢慢放下
      const k = held[name] ? 16 + 24 * Math.min(1, c.angleTo(t) / 0.5) : name === 'neck' || name === 'head' ? 14 + 16 * Math.min(1, c.angleTo(t) / 0.5) : 5;
      if (dance && bones[name]) { grip[name] = Math.min(1, (grip[name] ?? 1) + dt / 0.25); c.slerp(t, grip[name] >= 1 ? 1 : 1 - Math.exp(-dt * (8 + 50 * grip[name]))); } // 已经前后对照着去过抖，直接照做；刚重新看见的四分之一秒里跟上去
      else { grip[name] = 0; c.slerp(t, 1 - Math.exp(-dt * k)); }
      n.quaternion.copy(c);
    }
    // 脚踩地：蹲下、抬腿时把胯放到让最低的那只脚正好着地的高度
    node.hips.position.set(rest.hips[0], hipsRestY, rest.hips[2]);
    vrm.scene.updateMatrixWorld(true);
    const v = new THREE.Vector3();
    const drop = Math.min(...feet.map((f) => node[f].getWorldPosition(v).y - rest[f][1]));
    const root = tracking.root, near = 1 - Math.exp(-dt * 22);
    const flip = dance ? dance.data.mirror : mirror, far = dance ? dance.roam : 0.32;
    move.x += (clamp(root ? (flip ? -root.x : root.x) : 0, -far, far) - move.x) * (root ? (dance ? 1 : near) : 1 - Math.exp(-dt * 3));
    move.lift += ((root ? root.lift : 0) - move.lift) * (dance ? 1 : near);
    if (Number.isFinite(drop)) node.hips.position.y = hipsRestY - drop + move.lift * size;
    node.hips.position.x += move.x * size;
    if (dance && root) plantFeet(dt, flip ? { left: root.planted.right, right: root.planted.left } : root.planted);
  }

  // ---- 镜头 ----
  let view = { x: 0, y: 0.93 * size, h: 2.0 * size }; // 头顶留出气泡的位置
  /** x、y：画面中心对准的位置（米），h：画面高度对应多少米，yaw：绕角色转多少度。 */
  function setView(v) {
    view = { ...view, ...v };
    const d = view.h / 2 / Math.tan(rad(FOV / 2));
    const a = rad(view.yaw || 0); // 绕着角色转，灯跟着镜头走
    camera.position.set(view.x + Math.sin(a) * d, view.y, Math.cos(a) * d);
    camera.lookAt(view.x, view.y, 0);
    sun.position.set(0.6 * Math.cos(a) + 2 * Math.sin(a), 1.4, 2 * Math.cos(a) - 0.6 * Math.sin(a));
    finish.aim(a); finish.zoom(view.h / canvas.height);
  }
  function resize(w, hh) { renderer.setSize(w, hh, false); canvas.style.width = `${w}px`; canvas.style.height = `${hh}px`; camera.aspect = w / hh; camera.updateProjectionMatrix(); finish.zoom(view.h / canvas.height); }
  resize(width, height); setView({});

  return {
    vrm, renderer, camera, node, rest, face, size,
    meta: vrm.meta,
    get solver() { return solver; },
    get look() { return look; },
    setLook,
    /** 这个模型能不能捏脸 */
    get customizable() { return !!custom; },
    /** 屏幕上一个点对应多少米 */
    get metersPerPoint() { return view.h / (renderer.domElement.height / renderer.getPixelRatio()); },
    /** 头比原来大几倍 */
    get headScale() { return custom ? custom.headScale() : headK; },
    /** 画面上的一点（0..1，左上角为 0,0）落在头上还是身上 */
    partAt(x, y) { const k = custom ? custom.headScale() : size * headK, p = node.head.getWorldPosition(new THREE.Vector3()); p.y += 0.09 * k; const wide = view.h * camera.aspect; return Math.hypot((x - 0.5) * wide - (p.x - view.x), (0.5 - y) * view.h - (p.y - view.y)) < 0.135 * k ? 'head' : 'body'; },
    originalColor(id) { return custom && custom.originalColor(id); },
    /** 全身入镜的取景：脚的位置不变，长高了就拉远 */
    fitView() {
      if (look && look.picks.ratio === 'chibi') { const h = custom.top(look) / 0.83; return { x: 0, y: h * 0.46, h }; } // Q 版个子小，凑近拍
      const h = look ? Math.max(look.picks.ratio === 'real' ? 2 : 1.86, custom.top(look) + 0.27) : 2 * size; return { x: 0, y: h / 2 - 0.07 * size, h };
    },
    update, setView, resize,
    /** 姿势不变，让布料和头发自己晃 secs 秒停稳（拍照、核对用） */
    settle(secs) { for (let i = 0; i < secs * 30; i++) { vrm.update(1 / 30); if (custom) custom.drape(1 / 30); } },
    render() { renderer.render(scene, camera); },
    /** frame：{ params, pose:{lm,world}, hands:{left,right}, calibrating }，null = 交还给待机动作 */
    setTracking(frame) { tracking = frame ? { params: frame.params, bones: solver.solve(frame), root: frame.root } : null; return tracking; },
    recalibrate() { solver.recalibrate(); },
    /** 照着一段舞跳。data：DanceClean.cleanDance 的结果；roam：最多离中间多远（米）。之后每帧先调 danceAt(秒)，再 update */
    startDance(data, { roam = 0.32 } = {}) {
      dance = { data, roam, solver: self.BodySolver.createBodySolver({ mirror: data.mirror, rest: { ...self.BodySolver.defaultRest(), ...rest }, dead: { yaw: 0, pitch: 0, roll: 0 }, visible: 0.2, lean: data.lean }) };
      pin.left = pin.right = null; hold.left = hold.right = 0; slide.x = slide.z = 0;
    },
    /** 摆成第 t 秒的样子；跳完了返回 false */
    danceAt(t) {
      if (!dance || t > (dance.data.frames.length - 1) / dance.data.fps) return false;
      const f = self.DanceClean.sampleDance(dance.data, t); tracking = f && { params: f.params, bones: dance.solver.solve(f), root: f.root }; return true;
    },
    stopDance() { dance = tracking = null; },
    /** 正在被面捕驱动 */
    get tracked() { return !!tracking; },
    /** 眼神跟随：-1..1，x 正 = 屏幕右，y 正 = 屏幕下 */
    setFocus(x, y) { focus = { x: clamp(x, -1, 1), y: clamp(y, -1, 1) }; },
    /** 做一个动作，名字见 motion.mjs 的 ACTS */
    play(name) { return director.play(name); },
    wave() { director.play('wave'); },
    get acting() { return director.acting; },
    /** 固定在某个姿势（名字见 pose.mjs 的 POSES），不呼吸不眨眼不乱动，马上到位；null 恢复 */
    still(id) { director.still(id); motion.snap(); effects.clear(); nextBlink = id ? Infinity : 2 + Math.random() * 3; this.wake(); },
    /** 把眨到一半的眼睁开（拍照前调用，下一次 update 生效） */
    wake() { nextBlink = Math.max(nextBlink, 0.7); face.blinkL = face.blinkR = 0; },
    /** 被拎起来 / 放下 */
    hold(on) { director.hold(on); },
    /** 拎着移动：每秒往屏幕右边（vx）、往下（vy）移了多少米。横着拖身子会摆，拖得越快手扇得越快 */
    drag(v, vy = 0) { swing.to = clamp(-v * 0.2, -0.24, 0.24); director.flap(Math.hypot(v, vy)); },
    bonePosition(name) { return node[name].getWorldPosition(new THREE.Vector3()).toArray(); },
  };
}
