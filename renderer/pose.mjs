// 姿势：把「手搭在腰上、重心压在右腿、身子前倾」这类描述换算成骨骼旋转。只用 three 的数学类，可单测。
// 坐标都按 Pixiv 女孩的 T 字姿势写（米，+X 是角色左边，+Z 朝前），捏过体型或换成别的模型时由 body.place() 换算。
import { Matrix4, Quaternion, Vector3 } from 'three';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const rad = (d) => (d * Math.PI) / 180;
const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);
const turn = (axis, deg) => new Quaternion().setFromAxisAngle(axis, rad(deg));
/** [低头, 转向角色左边, 往角色右边歪]，度 */
export const euler3 = ([p, y, r]) => turn(Y, y).multiply(turn(X, p)).multiply(turn(Z, r));

export const REST = {
  hips: [0, 0.908, 0.004], spine: [0, 0.96, 0.016], chest: [0, 1.073, 0.019], upperChest: [0, 1.181, 0.004], neck: [0, 1.313, -0.034], head: [0, 1.386, -0.025],
  leftShoulder: [0.022, 1.286, -0.025], leftUpperArm: [0.109, 1.274, -0.025], leftLowerArm: [0.328, 1.274, -0.025], leftHand: [0.543, 1.274, -0.026],
  leftUpperLeg: [0.077, 0.868, 0], leftLowerLeg: [0.077, 0.515, -0.007], leftFoot: [0.077, 0.101, -0.032], leftToes: [0.077, 0.038, 0.078],
};
for (const k of Object.keys(REST)) if (k.startsWith('left')) REST[k.replace('left', 'right')] = [-REST[k][0], REST[k][1], REST[k][2]];

// ---- 手型：每根手指弯多少度，[食指, 中指, 无名指, 小指] 各为 [根, 中, 尖]，thumb 往掌心收多少，spread 张开多少 ----
const all = (a, b, c) => [[a, b, c], [a, b, c], [a, b, c], [a, b, c]];
export const HANDS = {
  soft: { f: [[12, 16, 8], [20, 24, 12], [26, 28, 14], [32, 30, 16]], thumb: 12 },
  open: { f: all(0, 4, 2), thumb: -10, spread: 15 },
  flat: { f: all(8, 10, 5), thumb: 6 },
  paw: { f: all(62, 78, 40), thumb: 30 },
  fist: { f: all(80, 95, 60), thumb: 38 },
  peace: { f: [[-2, 2, 0], [2, 2, 0], [82, 95, 60], [82, 95, 60]], thumb: 46, spread: 13 },
  point: { f: [[0, 4, 2], [78, 92, 60], [82, 95, 60], [82, 95, 60]], thumb: 40 },
  hold: { f: [[34, 44, 20], [40, 48, 22], [44, 50, 24], [46, 50, 24]], thumb: 26 },
  clasp: { f: all(46, 58, 22), thumb: 20 },
};
const FINGERS = ['Index', 'Middle', 'Ring', 'Little'], SEGS = ['Proximal', 'Intermediate', 'Distal'];
function fingers(out, side, shape) {
  const h = HANDS[shape] || HANDS.soft, s = side === 'left' ? 1 : -1;
  FINGERS.forEach((f, i) => SEGS.forEach((seg, j) => { const q = turn(Z, -s * h.f[i][j]); out[side + f + seg] = j ? q : turn(Y, s * (h.spread || 0) * (i - 1.2)).multiply(q); }));
  // 拇指在 T 字姿势里斜着朝前，往掌心收 = 绕前后轴和上下轴各转一点
  out[side + 'ThumbMetacarpal'] = turn(Y, s * h.thumb * 0.35).multiply(turn(Z, -s * h.thumb * 0.5));
  out[side + 'ThumbProximal'] = turn(Y, s * h.thumb * 0.7); out[side + 'ThumbDistal'] = turn(Y, s * h.thumb * 0.8);
}

// ---- 两节骨头够到一个点 ----
const M1 = new Matrix4(), M2 = new Matrix4();
/** 把一组方向（骨头朝向 d、弯曲朝向 f）转到另一组（u、g）的旋转 */
function align(d, f, u, g) {
  const f1 = f.clone().addScaledVector(d, -f.dot(d)).normalize(), g1 = g.clone().addScaledVector(u, -g.dot(u)).normalize();
  M1.makeBasis(u, g1, u.clone().cross(g1)); M2.makeBasis(d, f1, d.clone().cross(f1)).transpose();
  return new Quaternion().setFromRotationMatrix(M1.multiply(M2));
}
/** root→target；d1、d2 是两节骨头原本的朝向向量（带长度），flex 是关节原本往哪边弯，pole 是关节（手肘、膝盖）朝哪边凸。返回两节骨头的世界旋转。 */
export function twoBone(root, target, d1, d2, flex, pole) {
  const L1 = d1.length(), L2 = d2.length(), to = target.clone().sub(root), D = clamp(to.length(), Math.abs(L1 - L2) * 1.02 + 1e-4, (L1 + L2) * 0.9995);
  const dir = to.normalize(), side = pole.clone().addScaledVector(dir, -pole.dot(dir));
  if (side.lengthSq() < 1e-8) side.copy(Math.abs(dir.y) < 0.9 ? Y : Z).addScaledVector(dir, -dir.dot(Math.abs(dir.y) < 0.9 ? Y : Z));
  side.normalize();
  const cosA = clamp((L1 * L1 + D * D - L2 * L2) / (2 * L1 * D), -1, 1), sinA = Math.sqrt(1 - cosA * cosA);
  const u = dir.clone().multiplyScalar(cosA).addScaledVector(side, sinA), joint = root.clone().addScaledVector(u, L1), end = root.clone().addScaledVector(dir, D), w = end.clone().sub(joint).normalize();
  const g = side.clone().negate(), g2 = g.clone().addScaledVector(u, -g.dot(u)).normalize(), c = clamp(u.dot(w), -1, 1), s = Math.sqrt(1 - c * c);
  return { q1: align(d1.clone().normalize(), flex, u, g2), q2: align(d2.clone().normalize(), flex, w, g2.clone().multiplyScalar(c).addScaledVector(u, -s)), joint, end };
}

/** 换算一整套姿势。p：resolve() 出来的完整姿势；body：{ rest, place(seg, p), clear?(手腕, 指尖朝向) }，clear 让手避开裙子（clearance.mjs）。返回 { bones: {骨骼名: Quaternion}, hips: Vector3 } */
export function solvePose(p, body) {
  const { rest, place, clear } = body, bones = {}, V = (n) => new Vector3(...rest[n]);
  const legLen = (r) => Math.hypot(...r.leftUpperLeg.map((v, i) => v - r.leftLowerLeg[i])) + Math.hypot(...r.leftLowerLeg.map((v, i) => v - r.leftFoot[i]));
  const k = legLen(rest) / legLen(REST);

  // 躯干
  const Rw = {}, Pw = {};
  Rw.hips = euler3(p.hips.turn); Pw.hips = V('hips').add(new Vector3(...p.hips.at).multiplyScalar(k));
  // 脚
  const legs = ['left', 'right'].map((side) => {
    const s = side === 'left' ? 1 : -1, l = p.legs[side], ankle = V(side + 'Foot'), ball = rest[side + 'Toes'] ? V(side + 'Toes') : ankle.clone().add(new Vector3(0, -0.06 * k, 0.11 * k));
    const yaw = turn(Y, s * l.out), foot = yaw.clone().multiply(turn(X, l.heel)), off = new Vector3(l.at[0], l.at[1], l.at[2]).multiplyScalar(k);
    if (p.legs.follow) off.addScaledVector(new Vector3(...p.hips.at).multiplyScalar(k), p.legs.follow);
    const at = l.heel > 0 ? ball.clone().add(ankle.clone().sub(ball).applyQuaternion(foot)) : ankle.clone(); // 踮脚时绕脚掌转
    return { side, s, l, yaw, foot, target: at.add(off), knee: new Vector3(Math.sin(rad(s * (l.out * 0.7 + l.knee))), 0, Math.cos(rad(s * (l.out * 0.7 + l.knee)))) };
  });
  // 腿够不着地就把胯放低一点
  for (const g of legs) {
    const a = Pw.hips.clone().add(V(g.side + 'UpperLeg').sub(V('hips')).applyQuaternion(Rw.hips)), L = (V(g.side + 'LowerLeg').sub(V(g.side + 'UpperLeg')).length() + V(g.side + 'Foot').sub(V(g.side + 'LowerLeg')).length()) * 0.9985;
    const flat = Math.hypot(a.x - g.target.x, a.z - g.target.z), over = a.y - (g.target.y + Math.sqrt(Math.max(0, L * L - flat * flat)));
    if (over > 0 && !p.legs.follow) Pw.hips.y -= over;
  }
  bones.hips = Rw.hips.clone();
  const chain = ['hips', 'spine', 'chest', 'upperChest'].filter((n) => rest[n]), top = chain[chain.length - 1];
  const share = { spine: p.spine, chest: p.chest, upperChest: [0, 0, 0] };
  for (let i = 1; i < chain.length; i++) {
    const n = chain[i], up = chain[i - 1]; bones[n] = euler3(share[n]);
    Rw[n] = Rw[up].clone().multiply(bones[n]); Pw[n] = Pw[up].clone().add(V(n).sub(V(up)).applyQuaternion(Rw[up]));
  }
  // 头：角度是对着观众量的，身子怎么歪，脸都朝着该朝的方向；脖子和头分担
  const rel = Rw[top].clone().invert().multiply(euler3(p.head)), big = 2 * Math.acos(clamp(Math.abs(rel.w), 0, 1)); if (rel.w < 0) rel.set(-rel.x, -rel.y, -rel.z, -rel.w);
  if (big > rad(58)) rel.slerp(new Quaternion(), 1 - rad(58) / big);
  if (rest.neck) { bones.neck = new Quaternion().slerp(rel, 0.4); Rw.neck = Rw[top].clone().multiply(bones.neck); Pw.neck = Pw[top].clone().add(V('neck').sub(V(top)).applyQuaternion(Rw[top])); }
  const hu = rest.neck ? 'neck' : top; bones.head = (rest.neck ? bones.neck.clone().invert() : new Quaternion()).multiply(rel);
  Rw.head = Rw[hu].clone().multiply(bones.head); Pw.head = Pw[hu].clone().add(V('head').sub(V(hu)).applyQuaternion(Rw[hu]));
  Rw.face = Rw[top]; Pw.face = Pw.head; // 'face'：脸旁边的位置，但转头时不跟着转（比耶的手不会扫到脸前面）
  const seg = (n) => (Rw[n] ? n : n === 'upperChest' || n === 'chest' ? top : 'hips');
  const toWorld = (n, pt, point) => { const g = seg(n), at = place(n === 'face' ? 'head' : n, pt); if (n === 'face') return new Vector3(...at).sub(V('head')).applyQuaternion(Rw.face).add(Pw.face); return new Vector3(...(clear && /hips|spine/.test(n) ? clear(at, point) : at)).sub(V(g)).applyQuaternion(Rw[g]).add(Pw[g]); };

  // 手臂
  for (const side of ['left', 'right']) {
    const s = side === 'left' ? 1 : -1, a = p[side], [an, ...pt] = a.to, dir = (v, n) => new Vector3(...v).applyQuaternion(n === 'face' ? Rw.face : Rw[seg(n)]).normalize();
    // touch：离手腕这么远的地方（掌心、指尖）要正好碰到脸或帽子。头变大、手变小以后，保证碰到的还是同一个地方
    const pl = Math.hypot(...a.point), k0 = REST[side + 'Hand'], hs = place(side + 'Hand', [k0[0] + 1, k0[1], k0[2]])[0] - place(side + 'Hand', k0)[0];
    const target = a.touch ? toWorld(an, pt.map((v, i) => v + (a.point[i] / pl) * a.touch)).addScaledVector(dir(a.point, an), -a.touch * hs) : toWorld(an, pt, a.point);
    const hasSh = !!rest[side + 'Shoulder'], sh0 = V(hasSh ? side + 'Shoulder' : side + 'UpperArm').sub(V(top)).applyQuaternion(Rw[top]).add(Pw[top]);
    const armOff = V(side + 'UpperArm').sub(hasSh ? V(side + 'Shoulder') : V(side + 'UpperArm'));
    // 手举高时肩膀跟着抬，往前伸时肩膀跟着往前
    const reach = target.clone().sub(armOff.clone().applyQuaternion(Rw[top]).add(sh0)).applyQuaternion(Rw[top].clone().invert()).normalize();
    const shQ = hasSh ? turn(Z, s * (clamp(Math.asin(clamp(reach.y, -1, 1)) * 57.3 + 25, 0, 100) * 0.2 + (a.shrug || 0))).multiply(turn(Y, -s * clamp(reach.z, -0.6, 1) * 9)) : new Quaternion();
    if (hasSh) bones[side + 'Shoulder'] = shQ;
    const Rs = Rw[top].clone().multiply(shQ), root = sh0.clone().add(armOff.clone().applyQuaternion(Rs));
    const d1 = V(side + 'LowerArm').sub(V(side + 'UpperArm')), d2 = V(side + 'Hand').sub(V(side + 'LowerArm'));
    const r = twoBone(root, target, d1, d2, Z, dir(a.elbow, 'chest'));
    bones[side + 'UpperArm'] = Rs.clone().invert().multiply(r.q1);
    // 手掌：指尖朝 point，掌心朝 palm；前臂分担一半扭转，免得手腕拧成麻花
    const hand = align(new Vector3(s, 0, 0), new Vector3(0, -1, 0), dir(a.point, an), dir(a.palm, an)), axis = d2.clone().normalize();
    const local = r.q2.clone().invert().multiply(hand), tw = 2 * Math.atan2(new Vector3(local.x, local.y, local.z).dot(axis), local.w), t = Math.atan2(Math.sin(tw), Math.cos(tw));
    const lower = r.q2.clone().multiply(new Quaternion().setFromAxisAngle(axis, t * 0.55));
    bones[side + 'LowerArm'] = r.q1.clone().invert().multiply(lower);
    bones[side + 'Hand'] = lower.clone().invert().multiply(hand);
    fingers(bones, side, a.hand);
  }

  // 腿
  for (const g of legs) {
    const { side } = g, root = Pw.hips.clone().add(V(side + 'UpperLeg').sub(V('hips')).applyQuaternion(Rw.hips));
    const r = twoBone(root, g.target, V(side + 'LowerLeg').sub(V(side + 'UpperLeg')), V(side + 'Foot').sub(V(side + 'LowerLeg')), new Vector3(0, 0, -1), g.knee);
    bones[side + 'UpperLeg'] = Rw.hips.clone().invert().multiply(r.q1); bones[side + 'LowerLeg'] = r.q1.clone().invert().multiply(r.q2);
    bones[side + 'Foot'] = r.q2.clone().invert().multiply(g.foot); if (rest[side + 'Toes']) bones[side + 'Toes'] = g.foot.clone().invert().multiply(g.yaw);
  }
  return { bones, hips: Pw.hips, world: { R: Rw, P: Pw } };
}

// ---- 姿势库 ----
const arm = (to, elbow, point, palm, hand = 'soft', more) => ({ to, elbow, point, palm, hand, ...more });
/** 写在左边的手臂镜像到右边 */
export const flipArm = (a) => ({ ...a, to: [a.to[0], -a.to[1], a.to[2], a.to[3]], elbow: [-a.elbow[0], a.elbow[1], a.elbow[2]], point: [-a.point[0], a.point[1], a.point[2]], palm: [-a.palm[0], a.palm[1], a.palm[2]], ...(a.swing && { swing: [-a.swing[0], a.swing[1], a.swing[2], a.swing[3]] }) });
const both = (a) => ({ left: a, right: flipArm(a) });
/** 双手交叠：左手搭在右手上 */
const fold = (a, dy = -0.012, dz = -0.026) => ({ left: a, right: flipArm({ ...a, to: [a.to[0], a.to[1], a.to[2] + dy, a.to[3] + dz] }) });
export const ARMS = { // 都按左手写
  side: arm(['hips', 0.205, 0.87, 0.045], [0.35, 0, -1], [0.05, -1, 0.12], [-1, -0.1, -0.15]),
  out: arm(['hips', 0.245, 0.885, 0.01], [0.3, 0.1, -1], [0.45, -1, 0.05], [-0.7, -0.6, 0.1], 'flat'), // 手腕翘起来一点，裙摆边上用
  flare: arm(['hips', 0.27, 0.9, -0.01], [0.3, 0.1, -1], [0.62, -0.75, 0.1], [-0.4, -0.85, 0.1], 'flat'), // 手臂松松地张开，手腕翘起来
  hair: arm(['head', 0.12, 1.31, 0.075], [0.9, -0.8, 0.1], [-0.1, 1, -0.1], [-0.9, 0, -0.4], 'soft', { touch: 0.09 }),
  hip: arm(['spine', 0.176, 0.992, 0.004], [1, 0.05, -0.45], [-0.42, -0.3, 0.86], [-0.86, -0.1, -0.45], 'soft'),
  back: arm(['spine', 0.055, 0.945, -0.155], [1, 0, -0.75], [-0.9, -0.35, -0.05], [0, 0.1, -1], 'clasp'),
  front: arm(['spine', 0.072, 0.945, 0.168], [1, -0.1, -0.35], [-0.92, -0.42, 0.1], [0, -0.1, -1], 'flat'),
  pocket: arm(['spine', 0.085, 1.0, 0.105], [1, 0, -0.5], [-0.95, -0.25, 0.1], [0, 0, -1], 'flat'),
  cheek: arm(['head', 0.082, 1.318, 0.088], [0.7, -1, 0.15], [-0.1, 1, -0.05], [-0.8, 0.1, -0.6], 'flat', { touch: 0.08 }),
  paw: arm(['chest', 0.1, 1.275, 0.165], [0.7, -1, -0.1], [0.05, 0.1, 1], [0, -1, 0.1], 'paw'),
  peace: arm(['face', 0.15, 1.355, 0.165], [0.8, -1, -0.1], [0.12, 1, 0.12], [-0.1, -0.1, 1], 'peace'),
  pray: arm(['chest', 0.024, 1.13, 0.18], [0.75, -1, -0.1], [-0.12, 1, 0.12], [-1, 0, 0], 'flat', { touch: 0.15 }),
  brim: arm(['head', 0.19, 1.52, 0.105], [1, -0.5, 0.15], [-0.5, 0.85, 0.1], [-0.45, -0.2, -0.85], 'hold', { touch: 0.12 }),
  brimSide: arm(['head', 0.238, 1.462, 0.05], [1, -0.7, -0.2], [-0.3, 0.95, 0.05], [-0.7, -0.1, -0.7], 'hold', { touch: 0.12 }), // Q 版的帽子大、手短，捏着帽檐外侧，不挡脸
  beret: arm(['head', 0.2, 1.5, 0.05], [1, -0.6, 0], [-0.45, 0.88, 0.05], [-0.6, -0.2, -0.75], 'hold', { touch: 0.12 }),
  ear: arm(['head', 0.135, 1.4, 0.055], [1, -0.55, 0.1], [-0.12, 1, -0.15], [-1, -0.05, -0.15], 'flat', { touch: 0.08 }),
  scarf: arm(['chest', 0.066, 1.225, 0.16], [0.7, -1, -0.1], [-0.4, 0.85, 0.1], [-0.4, -0.1, -0.9], 'hold'),
  lip: arm(['head', 0.073, 1.226, 0.128], [0.7, -1, 0], [-0.3, 1, -0.24], [-0.6, 0, -0.75], 'point', { touch: 0.16 }),
  wave: arm(['face', 0.23, 1.43, 0.13], [0.8, -1, -0.15], [0.12, 1, 0.05], [0, 0, 1], 'open', { swing: [0.05, 0, 0, 2.3] }),
  up: arm(['chest', 0.055, 1.72, -0.005], [1, 0.1, 0.25], [-0.25, 1, 0], [0, 1, 0.2], 'clasp'),
  banzai: arm(['face', 0.235, 1.5, 0.03], [1, -0.5, 0], [0.3, 1, 0], [0, 0, 1], 'fist'), // Q 版手短，举过头顶会被头发挡住，改成往两边举
  cheer: arm(['chest', 0.2, 1.6, 0.06], [1, -0.2, 0], [0.15, 1, 0], [0, 0, 1], 'fist'),
  heart: arm(['chest', 0.06, 1.15, 0.185], [0.75, -1, -0.1], [-0.42, 0.86, 0.12], [-0.6, -0.15, -0.75], 'hold', { touch: 0.1 }),
  dangle: arm(['chest', 0.27, 1.42, 0.12], [0.9, -0.4, -0.3], [0.25, 0.1, 0.9], [0, -1, 0.1], 'soft'),
  wing: arm(['chest', 0.47, 1.29, 0.03], [0.2, -0.8, -0.6], [0.8, 0, 0.05], [0, -1, 0], 'open'), // 两臂平伸当翅膀，被拎着扑腾时上下扇（motion.mjs 里让它动起来）
  yawn: arm(['head', 0.066, 1.328, 0.128], [0.8, -1, 0.1], [-0.88, 0.48, 0], [-0.05, 0.05, -1], 'flat', { touch: 0.08 }), // 掌心正好盖住嘴，再高就成捂脸了
};
for (const k of Object.keys(ARMS)) ARMS[k].id = k;
const same = (a, b) => a.to.every((v, i) => v === b.to[i] || (i === 1 && v === -b.to[1]));
/** 按 map（{ 原名: 换成哪个 }）换掉现成的手臂姿势，改过位置的不动 */
export function swapArm(a, map) {
  const to = ARMS[map[a.id]]; if (!to || !same(a, ARMS[a.id])) return a;
  return { ...(a.to[1] === ARMS[a.id].to[1] ? to : flipArm(to)), ...(a.shrug && { shrug: a.shrug }) };
}
const leg = (x, z, out, more) => ({ at: [x, 0, z], out, heel: 0, knee: 0, ...more });
export const LEGS = {
  both: { left: leg(-0.012, 0, 8), right: leg(-0.012, 0, 8) },
  relax: { left: leg(0.012, 0.055, 20, { knee: -14 }), right: leg(0.014, -0.02, 7) }, // 重心在右腿，左脚往前搭
  kneeIn: { left: leg(-0.03, 0.03, -6, { heel: 26, knee: -16 }), right: leg(0.016, -0.012, 8) }, // 重心在右腿，左膝往里收、脚尖点地
  toeIn: { left: leg(-0.004, 0.012, -15, { knee: 2 }), right: leg(0.004, 0.0, -13, { knee: 2 }) }, // 内八
  wide: { left: leg(0.045, 0.01, 18), right: leg(-0.045, -0.01, 14) },
  step: { left: leg(-0.012, 0.085, 6, { heel: 0 }), right: leg(0.012, -0.075, 10, { heel: 24 }) }, // 身子前倾，后脚跟抬起
  kickBack: { left: leg(-0.035, -0.2, 4, { at: [-0.035, 0.17, -0.2], heel: 52 }), right: leg(0.035, 0, 6) }, // 左小腿往后翘
  relaxR: { left: leg(-0.014, -0.02, 7), right: leg(-0.012, 0.055, 20, { knee: -14 }) }, // 同上，重心在左腿
};
/** 每个姿势只写和基本站姿不同的部分 */
export const POSES = {
  plain: { ...both(arm(['hips', 0.255, 0.905, -0.01], [0.3, 0.1, -1], [0.35, -1, 0.05], [-0.8, -0.5, 0.1], 'soft')) }, // 板正站着：核对衣服和体型用
  // 默认站姿：重心在右腿，胯往右送，肩膀反着歪，头再歪回来；一只手背在身后，另一只松松地张开
  stand: { hips: { at: [-0.036, -0.004, 0], turn: [0, 8, -7] }, spine: [0, -2, 6], chest: [-3, -3, 5], head: [2, 2, -8], legs: LEGS.kneeIn, left: ARMS.flare, right: flipArm(ARMS.back), face: { smile: 0.6 } },
  hair: { hips: { at: [-0.036, -0.004, 0], turn: [0, 8, -7] }, spine: [0, -2, 6], chest: [-3, -3, 5], head: [2, 2, -8], legs: LEGS.kneeIn, left: ARMS.hair, right: flipArm(ARMS.flare), face: { smile: 0.8 } },
  // 背着手往前探身看你
  lean: { hips: { at: [0, -0.012, -0.035], turn: [12, -5, 1] }, spine: [6, 0, 0], chest: [3, 0, 0], head: [-1, 3, 8], legs: LEGS.step, ...both(ARMS.back), face: { smile: 0.8 } },
  // 双手在身前交握，内八
  shy: { hips: { at: [0.006, -0.012, -0.008], turn: [3, 4, 2] }, spine: [2, 0, -2], chest: [1, 0, -1], head: [6, -4, 7], legs: LEGS.toeIn, ...fold(ARMS.front), face: { smile: 0.5, blush: 0.6, brow: 0.4 } },
  hip: { hips: { at: [-0.03, -0.004, 0], turn: [0, 7, -6] }, spine: [0, -2, 5], chest: [-3, -3, 4], head: [0, 2, -5], legs: LEGS.kneeIn, right: flipArm(ARMS.hip), left: ARMS.flare, face: { smile: 0.7 } },
  peace: { hips: { at: [-0.028, -0.004, 0], turn: [0, 6, -6] }, spine: [0, -2, 5], chest: [-2, -3, 5], head: [2, 4, -9], legs: LEGS.kickBack, left: ARMS.peace, right: flipArm(ARMS.hip), face: { smile: 1, open: 0.55, wink: 'L' } },
  cat: { hips: { at: [0.012, -0.014, -0.02], turn: [4, -6, 4] }, spine: [3, 0, -4], chest: [2, 2, -3], head: [2, 2, 10], legs: LEGS.toeIn, left: ARMS.paw, right: flipArm({ ...ARMS.paw, to: ['chest', 0.1, 1.19, 0.185] }), face: { smile: 1, fang: 1, open: 0.45 } },
  brim: { hips: { at: [-0.026, -0.004, 0], turn: [0, 8, -6] }, spine: [0, -3, 5], chest: [-2, -3, 4], head: [5, 6, -6], legs: LEGS.relax, left: ARMS.brim, right: flipArm(ARMS.hip), face: { smile: 0.8, lid: 0.15 } },
  beret: { hips: { at: [-0.026, -0.004, 0], turn: [0, 8, -6] }, spine: [0, -3, 5], chest: [-2, -3, 4], head: [3, 4, -8], legs: LEGS.relax, left: ARMS.beret, right: flipArm(ARMS.hip), face: { smile: 0.9, blush: 0.2 } },
  pray: { hips: { at: [0, 0.09, 0], turn: [-3, 0, 0] }, spine: [2, 0, 0], chest: [0, 0, 0], head: [3, 0, 5], legs: { follow: 1, left: leg(-0.03, 0.015, -4, { at: [-0.03, 0.0, 0.015], heel: 34 }), right: leg(0.03, -0.045, -4, { at: [0.03, 0.045, -0.045], heel: 40 }) }, ...both(ARMS.pray), float: 0.022, face: { smile: 0.7 } },
  pocket: { hips: { at: [-0.03, -0.006, 0.01], turn: [-3, 6, -5] }, spine: [4, -2, 5], chest: [2, -2, 3], head: [-2, 6, -8], legs: LEGS.wide, ...both(ARMS.pocket), face: { smirk: 0.8, lid: 0.18 } },
  ear: { hips: { at: [-0.028, -0.004, 0], turn: [0, 6, -5] }, spine: [2, -2, 5], chest: [0, -2, 4], head: [4, 5, -10], legs: LEGS.kneeIn, left: ARMS.ear, right: flipArm(ARMS.pocket), face: { smile: 0.6, lid: 0.25 } },
  scarf: { hips: { at: [0.004, -0.01, 0], turn: [2, 3, 2] }, spine: [2, 0, -2], chest: [1, 0, -1], head: [5, -3, 7], legs: LEGS.toeIn, ...both({ ...ARMS.scarf, shrug: 6 }), face: { smile: 0.6, blush: 0.5 } },
  greet: { hips: { at: [0, -0.004, -0.012], turn: [5, 0, 0] }, spine: [3, 0, 0], chest: [2, 0, 0], head: [1, 0, 6], legs: LEGS.both, ...fold(ARMS.front), face: { smile: 1 } },
  tease: { hips: { at: [0.03, -0.006, 0], turn: [2, -8, 6] }, spine: [3, 3, -5], chest: [2, 3, -4], head: [3, -4, 8], legs: LEGS.relaxR, left: ARMS.lip, right: flipArm(ARMS.hip), face: { smirk: 1, fang: 1, wink: 'R' } },
  heart: { hips: { at: [-0.02, -0.006, 0], turn: [0, 4, -4] }, spine: [0, -1, 3], chest: [-2, 0, 3], head: [1, 2, -8], legs: LEGS.kickBack, ...both(ARMS.heart), face: { smile: 1, open: 0.4, blush: 0.4 } },
};
const ZERO = { hips: { at: [0, 0, 0], turn: [0, 0, 0] }, spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0], legs: LEGS.both, left: ARMS.side, right: flipArm(ARMS.side), face: {}, float: 0 };
/** 补全成完整姿势；patch 盖在上面 */
export const resolve = (id, patch) => ({ ...ZERO, ...POSES[id], ...patch });
/** 左右镜像 */
export function mirror(p) {
  const a3 = ([x, y, z]) => [x, -y, -z], f = p.face || {};
  return { ...p, hips: { at: [-p.hips.at[0], p.hips.at[1], p.hips.at[2]], turn: a3(p.hips.turn) }, spine: a3(p.spine), chest: a3(p.chest), head: a3(p.head), left: flipArm(p.right), right: flipArm(p.left),
    legs: { ...p.legs, left: { ...p.legs.right, at: [-p.legs.right.at[0], ...p.legs.right.at.slice(1)] }, right: { ...p.legs.left, at: [-p.legs.left.at[0], ...p.legs.left.at.slice(1)] } }, face: f.wink ? { ...f, wink: f.wink === 'L' ? 'R' : 'L' } : f };
}
