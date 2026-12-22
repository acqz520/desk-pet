// 3D 角色（VRM）：加载、待机动作、把面捕参数和全身识别结果变成表情和骨骼动作。桌宠和演示页共用。
// 依赖页面先加载 tracking/body-solver.js（全局 BodySolver），并用 importmap 提供 three、three/addons/、@pixiv/three-vrm。
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { createFinish } from './finish.mjs';
import { canCustomize, createCustomizer } from './vrm-custom.mjs';
import { sanitizeLook } from './look.mjs';
import { faceTargets, gaze, readFaceTraits } from './vrm-face.mjs';

const FOV = 20;
const FINGERS = ['Index', 'Middle', 'Ring', 'Little'];
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const rad = (d) => (d * Math.PI) / 180;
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

  // ---- 待机姿势 ----
  const relaxed = {};
  for (const [side, s] of [['left', 1], ['right', -1]]) {
    relaxed[side + 'UpperArm'] = euler(0, 0, -s * rad(72));
    relaxed[side + 'LowerArm'] = euler(0, -s * rad(12), 0);
    FINGERS.forEach((f, i) => {
      for (const [seg, a] of [['Proximal', 14], ['Intermediate', 20], ['Distal', 12]]) relaxed[side + f + seg] = euler(0, 0, -s * rad(a + i * 3));
    });
  }
  let time = 0, focus = { x: 0, y: 0 }, wave = 0, nextBlink = 2, tracking = null;
  const IDENT = new THREE.Quaternion();
  function idlePose() {
    const p = { ...relaxed };
    const br = Math.sin(time * 1.6);
    p.hips = euler(0, 0, rad(0.8) * Math.sin(time * 0.7));
    p.spine = euler(rad(1) * br, 0, -rad(0.8) * Math.sin(time * 0.7));
    p.chest = euler(rad(0.8) * br, 0, 0);
    p.leftUpperArm = euler(0, 0, -rad(72 + 1.5 * br));
    p.rightUpperArm = euler(0, 0, rad(72 + 1.5 * br));
    if (wave > 0) { // 点击时挥挥手（角色左手）
      const e = Math.min(1, wave * 3, (2.2 - wave) * 4);
      p.leftUpperArm = euler(0, 0, rad(-72 + 82 * e));
      p.leftLowerArm = euler(0, 0, rad((75 + 22 * Math.sin(time * 11)) * e));
      p.leftHand = euler(rad(-85 * e), 0, 0);
      FINGERS.forEach((f) => ['Proximal', 'Intermediate', 'Distal'].forEach((k) => { p['left' + f + k] = IDENT; }));
    }
    return p;
  }

  // ---- 捏脸 ----
  const custom = canCustomize(vrm) ? createCustomizer(vrm, node) : null; // 要趁还是 T 字姿势时记录原始状态
  const finish = createFinish({ renderer, scene, sun, ambient, root: vrm.scene });
  let anime = false; vrm.scene.traverse((o) => { if ([].concat(o.material || []).some((m) => m.isMToonMaterial)) anime = true; });
  if (!anime) finish.realistic();
  let look = null;
  /** 换上捏脸数据（look.mjs 的格式）；live：正在拖滑杆，表情先不重算。模型不支持时抛错。 */
  function setLook(raw, opts) {
    if (!custom) throw new Error('这个模型还不支持捏脸，目前只支持 3D 女孩');
    look = sanitizeLook(raw);
    finish.restore();
    const shaped = custom.apply(look, opts);
    finish.apply(look.picks.finish === 'soft'); finish.aim(rad(view.yaw || 0));
    if (!shaped) return;
    for (const name of Object.keys(node)) rest[name] = custom.restOf(name);
    hipsRestY = node.hips.position.y;
    solver = makeSolver();
  }

  // ---- 每帧 ----
  const current = {};
  const traits = readFaceTraits(vrm);
  const NEUTRAL = { ParamMouthForm: 0, ParamMouthOpenY: 0, ParamEyeLOpen: 1, ParamEyeROpen: 1, ParamEyeBallX: 0, ParamEyeBallY: 0, ParamBrowLY: 0, ParamBrowRY: 0 };
  const SMILE = { ...NEUTRAL, ParamMouthForm: 1, ParamEyeLOpen: 0.6, ParamEyeROpen: 0.6 };
  const face = { blinkL: 0, blinkR: 0, aa: 0, happy: 0, relaxed: 0, surprised: 0, yaw: 0, pitch: 0 };
  const expr = (name, v) => { if (vrm.expressionManager) vrm.expressionManager.setValue(name, clamp(v, 0, 1)); };

  function update(dt) {
    dt = Math.min(dt, 0.1);
    time += dt;
    if (wave > 0) wave = Math.max(0, wave - dt);
    const target = idlePose();
    const p = tracking && tracking.params;
    const bones = tracking && tracking.bones;
    if (bones) {
      // 看得见的部位用识别结果，看不见的留在待机姿势
      if (bones.chest) for (const k of ['hips', 'spine', 'chest']) target[k] = new THREE.Quaternion(...bones[k]);
      for (const [k, q] of Object.entries(bones)) if (k !== 'headFallback') target[k] = new THREE.Quaternion(...q);
    }
    // 头：有脸用面捕角度（+X 转向屏幕右、+Y 抬头、+Z 在画面里顺时针），没脸用耳朵和鼻子估计；都没有就看鼠标
    let head;
    if (p) head = euler(-rad(p.ParamAngleY), rad(p.ParamAngleX), -rad(p.ParamAngleZ));
    else if (bones && bones.headFallback) head = new THREE.Quaternion(...bones.headFallback);
    else head = euler(rad(focus.y * 14), rad(focus.x * 28), 0);
    target.neck = IDENT.clone().slerp(head, 0.4);
    target.head = IDENT.clone().slerp(head, 0.6);

    for (const [name, n] of Object.entries(node)) {
      const t = target[name] || IDENT;
      const c = current[name] || (current[name] = t.clone());
      // 差得少时慢慢跟（压抖动），差得多时快速跟（不拖泥带水）
      const k = 7 + 16 * Math.min(1, c.angleTo(t) / 0.6);
      c.slerp(t, 1 - Math.exp(-dt * k));
      n.quaternion.copy(c);
    }
    // 脚踩地：蹲下、抬腿时把胯放到让最低的那只脚正好着地的高度
    node.hips.position.y = hipsRestY;
    vrm.scene.updateMatrixWorld(true);
    const v = new THREE.Vector3();
    const drop = Math.min(...feet.map((f) => node[f].getWorldPosition(v).y - rest[f][1]));
    if (Number.isFinite(drop)) node.hips.position.y = hipsRestY - drop;

    // ---- 表情 ----
    let g;
    if (p) g = faceTargets(p, traits);
    else {
      g = { ...faceTargets(wave > 0 ? SMILE : NEUTRAL, traits), ...gaze(focus.x * 0.6, -focus.y * 0.6, traits) };
      nextBlink -= dt;
      if (nextBlink < 0.14) g.blinkL = g.blinkR = 1 - Math.abs(nextBlink - 0.07) / 0.07;
      if (nextBlink < 0) nextBlink = 2 + Math.random() * 3;
    }
    if (!anime) g.relaxed = Math.max(g.relaxed, 0.3 * clamp(1 - g.aa - g.happy - g.surprised, 0, 1)); // 真人脸完全没表情时像在生气，留一点笑意
    for (const k of Object.keys(face)) face[k] += (g[k] - face[k]) * (1 - Math.exp(-dt * (k.startsWith('blink') ? 45 : 20)));
    expr('blinkLeft', face.blinkL); expr('blinkRight', face.blinkR);
    for (const k of ['aa', 'happy', 'relaxed', 'surprised']) expr(k, face[k]);
    if (vrm.lookAt) { vrm.lookAt.yaw = face.yaw; vrm.lookAt.pitch = face.pitch; }
    if (custom) custom.animate(time);
    vrm.update(dt);
    if (custom) custom.drape(dt);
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
    finish.aim(a);
  }
  function resize(w, hh) { renderer.setSize(w, hh, false); canvas.style.width = `${w}px`; canvas.style.height = `${hh}px`; camera.aspect = w / hh; camera.updateProjectionMatrix(); }
  resize(width, height); setView({});

  return {
    vrm, renderer, camera, node, rest, face, size,
    meta: vrm.meta,
    get solver() { return solver; },
    get look() { return look; },
    setLook,
    originalColor(id) { return custom && custom.originalColor(id); },
    /** 全身入镜的取景：脚的位置不变，长高了就拉远 */
    fitView() { const h = look ? Math.max(2, custom.top(look) + 0.27) : 2 * size; return { x: 0, y: h / 2 - 0.07 * size, h }; },
    update, setView, resize,
    /** 姿势不变，让布料和头发自己晃 secs 秒停稳（拍照、核对用） */
    settle(secs) { for (let i = 0; i < secs * 30; i++) { vrm.update(1 / 30); if (custom) custom.drape(1 / 30); } },
    render() { renderer.render(scene, camera); },
    /** frame：{ params, pose:{lm,world}, hands:{left,right}, calibrating }，null = 交还给待机动作 */
    setTracking(frame) { tracking = frame ? { params: frame.params, bones: solver.solve(frame) } : null; return tracking; },
    recalibrate() { solver.recalibrate(); },
    /** 眼神跟随：-1..1，x 正 = 屏幕右，y 正 = 屏幕下 */
    setFocus(x, y) { focus = { x: clamp(x, -1, 1), y: clamp(y, -1, 1) }; },
    wave() { wave = 2.2; },
    bonePosition(name) { return node[name].getWorldPosition(new THREE.Vector3()).toArray(); },
  };
}
