// 动作：姿势之间用弹簧过渡（胯先走，胸、头、手依次跟上，停下时冲过头一点再回来），待机时穿插小动作，点一下有反应。
// 纯计算，不碰画面，可单测。
import { Quaternion, Vector3 } from 'three';
import { ARMS, LEGS, flipArm, mirror, resolve, solvePose, swapArm } from './pose.mjs';

const TAU = Math.PI * 2, STEP = 1 / 90;
// [每秒几个来回, 阻尼]，阻尼小于 1 会冲过头
const FEEL = { hips: [1.9, 1], spine: [2, 0.9], chest: [2, 0.82], head: [2.2, 0.72], legs: [2.6, 1], Shoulder: [2.1, 0.9], UpperArm: [2, 0.82], LowerArm: [1.9, 0.7], Hand: [1.8, 0.6], finger: [2.6, 0.9] };
const GROUP = [...Array(6).fill('hips'), ...Array(3).fill('spine'), ...Array(3).fill('chest'), ...Array(3).fill('head'), ...Array(13).fill('legs'), 'chest', 'chest'];
const foot = (l) => [...l.at, l.out, l.heel, l.knee];
const pack = (p) => [...p.hips.at, ...p.hips.turn, ...p.spine, ...p.chest, ...p.head, ...foot(p.legs.left), ...foot(p.legs.right), p.legs.follow || 0, p.left.shrug || 0, p.right.shrug || 0];
const unpack = (x, p) => {
  const f = (i) => ({ at: [x[i], x[i + 1], x[i + 2]], out: x[i + 3], heel: x[i + 4], knee: x[i + 5] });
  return { ...p, hips: { at: x.slice(0, 3), turn: x.slice(3, 6) }, spine: x.slice(6, 9), chest: x.slice(9, 12), head: x.slice(12, 15), legs: { left: f(15), right: f(21), follow: x[27] }, left: { ...p.left, shrug: x[28] }, right: { ...p.right, shrug: x[29] } };
};
const ARM_BONE = /Shoulder|UpperArm|LowerArm|Hand|Index|Middle|Ring|Little|Thumb/, feelOf = (n) => FEEL[(n.match(/Shoulder|UpperArm|LowerArm|Hand/) || ['finger'])[0]];

/** 把目标姿势变成每帧的骨骼旋转。body 同 solvePose；体型变了重新建一个。 */
export function createMotion(body) {
  let x = null, v = null; const arms = new Map(), dq = new Quaternion(), e = new Vector3();
  return {
    /** 直接跳到目标，不过渡 */
    snap() { x = null; arms.clear(); },
    step(dt, goal, speed = 1) {
      const to = pack(goal), n = Math.max(1, Math.ceil(Math.min(dt, 0.1) / STEP)), h = Math.min(dt, 0.1) / n;
      if (!x) { x = [...to]; v = to.map(() => 0); }
      for (let s = 0; s < n; s++) for (let i = 0; i < x.length; i++) { const [f, z] = FEEL[GROUP[i]], w = TAU * f * speed; v[i] += (w * w * (to[i] - x[i]) - 2 * z * w * v[i]) * h; x[i] += v[i] * h; }
      const r = solvePose(unpack(x, goal), body);
      for (const [name, q] of Object.entries(r.bones)) {
        if (!ARM_BONE.test(name)) continue;
        let a = arms.get(name); if (!a) arms.set(name, a = { q: q.clone(), v: new Vector3() });
        const [f, z] = feelOf(name), w = TAU * f * speed;
        for (let s = 0; s < n; s++) {
          dq.copy(a.q).invert().premultiply(q); if (dq.w < 0) dq.set(-dq.x, -dq.y, -dq.z, -dq.w);
          const l = Math.hypot(dq.x, dq.y, dq.z), ang = 2 * Math.atan2(l, dq.w); e.set(dq.x, dq.y, dq.z).multiplyScalar(l > 1e-9 ? ang / l : 0);
          a.v.addScaledVector(e, w * w * h).multiplyScalar(1 / (1 + 2 * z * w * h));
          const t = a.v.length() * h; if (t > 1e-9) a.q.premultiply(dq.setFromAxisAngle(e.copy(a.v).normalize(), t)).normalize();
        }
        q.copy(a.q);
      }
      return r;
    },
  };
}

// ---- 小动作：一串步骤，每步写停多久、和平时站姿不同的部分；fx 是冒出来的漫画符号 ----
const plus = (a, b) => a.map((v, i) => v + b[i]), hips = (b, at, turn = [0, 0, 0]) => ({ at: plus(b.hips.at, at), turn: plus(b.hips.turn, turn) });
const both = (a) => ({ left: a, right: flipArm(a) }), tip = (l, heel) => ({ ...l, left: { ...l.left, heel }, right: { ...l.right, heel } });
const AIR = { follow: 1, left: { at: [-0.01, 0.03, -0.09], out: 2, heel: 36, knee: 0 }, right: { at: [0.01, 0.0, -0.03], out: 2, heel: 28, knee: 0 } };
export const ACTS = {
  tilt: (b) => { const s = b.head[2] > 0 ? -1 : 1; return [{ t: 2.1, head: [3, 0, s * 14], chest: plus(b.chest, [0, 0, -s * 3]), face: { smile: 0.8, brow: 0.7 }, fx: 'ask' }]; },
  peek: (b) => [{ t: 1.1, head: [1, 30, 4], chest: plus(b.chest, [0, 9, 0]), look: [1, 0.1], face: { brow: 0.6 } }, { t: 1.3, head: [-1, -30, -4], chest: plus(b.chest, [0, -9, 0]), look: [-1, -0.1], face: { brow: 0.6 } }, { t: 0.5, face: { smile: 0.7 } }],
  stretch: (b) => [
    { t: 0.5, ...both(ARMS.heart), hips: hips(b, [0, -0.02, 0], [3, 0, 0]), spine: [6, 0, 0], chest: [4, 0, 0], head: [8, 0, 0], face: { shut: 0.5 } },
    { t: 1.8, speed: 0.75, ...both(ARMS.up), hips: { at: [0, 0.035, 0.01], turn: [-3, 0, 0] }, spine: [-6, 0, 3], chest: [-8, 0, 3], head: [-12, 0, 5], legs: tip(LEGS.both, 26), face: { shut: 1, smile: 0.5, open: 0.25 }, shake: 0.5 },
    { t: 0.9, speed: 0.9, ...both(ARMS.side), hips: hips(b, [0, -0.012, 0], [3, 0, 0]), spine: [5, 0, 0], head: [6, 0, 3], face: { smile: 0.9, lid: 0.35 }, fx: 'note' }],
  yawn: (b) => [
    { t: 0.4, chest: plus(b.chest, [-4, 0, 0]), head: [-4, 0, 2], face: { lid: 0.4 } },
    { t: 1.7, speed: 0.8, left: { ...ARMS.yawn, shrug: 5 }, chest: plus(b.chest, [-5, 0, 0]), head: [-10, 0, 6], face: { shut: 1, yawn: 1, sad: 0.5 } },
    { t: 1.0, speed: 0.8, head: [9, 0, 4], face: { lid: 0.7, tiny: 0.6 } }],
  sway: (b) => [0, 1, 0, 1].map((k, i) => { const s = k ? 1 : -1; return { t: 0.62, speed: 1.1, ...both(ARMS.back), hips: { at: [s * 0.04, 0.012, 0], turn: [2, s * 6, s * 4] }, spine: [2, 0, -s * 4], chest: [0, 0, -s * 4], head: [1, 0, s * 9], legs: { left: { ...LEGS.both.left, heel: s < 0 ? 20 : 0 }, right: { ...LEGS.both.right, heel: s > 0 ? 20 : 0 } }, face: { smile: 0.9, joy: i === 3 ? 1 : 0 }, fx: i === 1 || i === 3 ? 'note' : null }; }),
  tuck: (b) => [
    { t: 0.75, left: ARMS.ear, head: [6, -10, -8], look: [-0.5, 0.2], face: { smile: 0.5, lid: 0.35 } },
    { t: 0.5, left: { ...ARMS.ear, to: ['head', 0.135, 1.37, -0.055], point: [-0.1, 0.9, -0.5] }, head: [6, -12, -9], look: [-0.5, 0.2], face: { smile: 0.5, lid: 0.35 } },
    { t: 0.7, head: [2, 0, -5], face: { smile: 0.8 } }],
  wave: (b) => [
    { t: 0.16, speed: 1.6, hips: hips(b, [0, -0.015, 0]), chest: plus(b.chest, [2, -5, -3]), face: { smile: 1 } },
    { t: 2.1, speed: 1.5, left: ARMS.wave, hips: hips(b, [0, 0, 0]), chest: plus(b.chest, [-1, 4, 2]), head: [0, 2, -9], face: { smile: 1, joy: 1, open: 0.5 }, fx: 'note' }],
  hop: (b) => [
    { t: 0.17, speed: 2.4, hips: hips(b, [0, -0.085, -0.02], [10, 0, 0]), spine: [8, 0, 0], head: [2, 0, 0], legs: LEGS.both, ...both({ ...ARMS.side, to: ['hips', 0.25, 0.92, -0.08] }), face: { smile: 1, joy: 1 } },
    { t: 0.34, speed: 1.85, hips: { at: [0, 0.13, 0], turn: [-3, 0, 0] }, spine: [-3, 0, 0], chest: [-4, 0, 0], head: [-3, 0, 5], legs: AIR, ...both(ARMS.cheer), face: { smile: 1, joy: 1, open: 1 }, fx: 'spark' },
    { t: 0.16, speed: 2.6, hips: { at: [0, -0.06, -0.01], turn: [7, 0, 0] }, spine: [6, 0, 0], head: [3, 0, 4], legs: LEGS.both, ...both({ ...ARMS.cheer, to: ['chest', 0.26, 1.42, 0.06] }), face: { smile: 1, joy: 1, open: 0.8 } },
    { t: 1.1, speed: 1.4, ...both(ARMS.heart), hips: { at: [0, -0.006, 0], turn: [0, 0, 2] }, spine: [0, 0, -2], head: [2, 0, 8], legs: LEGS.toeIn, face: { smile: 1, open: 0.45 } }],
  heart: () => [{ t: 2.3, speed: 1.3, ...resolve('heart'), fx: 'heart' }],
  peace: () => [{ t: 2.3, speed: 1.4, ...resolve('peace'), fx: 'spark' }],
  // 被摸头：缩一下脖子，眯眼笑，脸红
  pat: () => [
    { t: 0.28, speed: 1.5, hips: { at: [0, -0.02, 0], turn: [2, 0, 0] }, head: [12, 0, 0], legs: LEGS.toeIn, ...both({ ...ARMS.cheek, shrug: 7 }), face: { shut: 1, blush: 0.8, tiny: 0.5 } },
    ...[1, -1, 1].map((s, i) => ({ t: 0.6, hips: { at: [s * 0.01, -0.016, 0], turn: [2, 0, s * 2] }, spine: [2, 0, -s * 2], head: [9, 0, s * 7], legs: LEGS.toeIn, ...both({ ...ARMS.cheek, shrug: 6 }), face: { joy: 1, smile: 1, blush: 1, open: i === 1 ? 0.35 : 0 }, fx: i === 0 || i === 2 ? 'heart' : null }))],
  // 被戳烦了
  pout: (b) => [
    { t: 0.2, speed: 2, hips: hips(b, [0, -0.02, 0]), head: [4, 0, 0], face: { angry: 1, pout: 1, blush: 0.5 }, fx: 'angry' },
    { t: 2.6, speed: 1.3, ...resolve('hip', { left: ARMS.hip }), hips: { at: [0, -0.004, 0], turn: [-2, 14, 0] }, spine: [-2, 6, 0], chest: [-4, 8, 0], head: [-7, 34, -4], legs: LEGS.wide, look: [0.6, -0.2], face: { angry: 0.9, pout: 1, blush: 0.6, shut: 1 } }],
  startle: (b) => [{ t: 0.9, speed: 2.2, hips: hips(b, [0, 0.01, -0.03], [-4, 0, 0]), spine: [-4, 0, 0], head: [-4, 0, 0], ...both({ ...ARMS.heart, shrug: 9 }), legs: LEGS.toeIn, face: { wide: 1, brow: 1, open: 0.4 }, fx: 'bang' }],
  land: (b) => [
    { t: 0.2, speed: 2.4, hips: hips(b, [0, -0.11, -0.03], [13, 0, 0]), spine: [9, 0, 0], head: [2, 0, 0], legs: LEGS.wide, ...both({ ...ARMS.side, to: ['hips', 0.3, 1.0, 0.08] }), face: { shut: 1, tiny: 0.6 } },
    { t: 0.9, speed: 1.3, head: [5, 0, 7], face: { smile: 0.5, sad: 0.6, lid: 0.2 }, fx: 'sweat' }],
};
/** 平时轮着做的小动作 */
const QUIET = ['tilt', 'peek', 'tuck', 'sway', 'stretch', 'yawn'];
// 被拎着时：先吓一跳，然后张开手当翅膀慢慢扇，像要飞起来；拖得越快扇得越快，拎着不动 3 秒就扇累了垂下来
const STARTLE = 0.35, TIRED = 3;
const HELD = resolve('stand', { hips: { at: [0, 0.03, 0], turn: [-4, 0, 0] }, spine: [2, 0, 0], chest: [2, 0, 0], head: [4, 0, 4], ...both(ARMS.dangle), legs: { follow: 1, left: { at: [-0.01, 0.015, 0.03], out: 0, heel: 38, knee: 0 }, right: { at: [0.01, 0.0, -0.05], out: 0, heel: 44, knee: 0 } }, face: { wide: 0.8, brow: 1, open: 0.35, blush: 0.4 } });

/** 看穿戴挑姿势：第一个是招牌姿势，出现得最多。look 为空就是默认女孩。 */
export function posesFor(look) {
  const rest = ['stand', 'lean', 'shy', 'hip', 'hair'];
  if (!look) return rest;
  const P = look.picks, has = (id) => look.acc.includes(id);
  if (P.pose && P.pose !== 'auto') return [P.pose];
  const mark = has('halo') || (has('wings') && !has('horns')) ? 'pray' : has('catEars') ? 'cat' : has('witch') ? 'brim' : has('beret') ? 'beret' : has('horns') ? 'tease' : has('headphones') ? 'ear' : has('scarf') ? 'scarf' : P.outer === 'apron' ? 'greet' : P.top === 'hoodie' ? 'pocket' : P.top === 'sailor' ? 'peace' : 'stand';
  const no = has('wings') || has('backpack') ? ['lean'] : []; // 背后有东西就不背手
  return [mark, ...rest.filter((p) => p !== mark && !no.includes(p))];
}
const SKIRTS = ['skirt', 'midi', 'dress'];

/** 决定这一刻该摆什么姿势、什么表情。rnd 可替换，方便测试。 */
export function createDirector({ rnd = Math.random } = {}) {
  let list = posesFor(null), still = null, held = false;
  const fly = { t: 0, phase: 0, kick: 0, vel: 0, drive: 0, idle: 0, tired: false, feather: 0 };
  const fx = [], between = (a, b) => a + rnd() * (b - a);
  let base = null, act = null, step = 0, left = 0, time = 0, nextBase = between(9, 15), nextAct = between(4, 8), lastAct = '';
  /** 裙摆撑得比腿宽，垂着的手往外让一点；身前有兜的只有卫衣，别的上衣改成叉腰；Q 版手短，举手换个举法 */
  let swaps = { pocket: 'hip' };
  const set = (id) => { const p = resolve(id); base = id !== list[0] && rnd() < 0.5 ? mirror(p) : p; };
  const enter = () => { const s = act[step]; left = s.t; if (s.fx) fx.push(s.fx); };
  set(list[0]);
  /** 被拎着这一刻的姿势 */
  function flying(dt) {
    fly.t += dt;
    fly.drive += (fly.vel - fly.drive) * (1 - Math.exp(-dt * 4));
    fly.idle = fly.drive < 0.2 ? fly.idle + dt : 0;
    if (fly.t < STARTLE) return HELD;
    if (!fly.tired && fly.idle > TIRED) { fly.tired = true; fx.push('sweat'); }
    if (fly.tired && fly.drive > 0.4) fly.tired = false;
    if (fly.tired) return { ...HELD, head: [10, 0, 8], face: { sad: 0.8, lid: 0.4, open: 0.25, blush: 0.4 } };
    // 像芭蕾的「天鹅臂」：慢慢地扇，手腕比手臂慢半拍（往上抬时手腕垂着、肘先走，往下压时手腕翘起），整条胳膊像一道波浪
    const e = Math.min(1, fly.drive / 1.5), amp = 0.7 + 0.3 * e, hz = 0.8 + 0.6 * e;
    fly.phase += dt * TAU * hz; fly.kick += dt * TAU * 0.45;
    if (e > 0.35 && (fly.feather -= dt * e) <= 0) { fly.feather = 1.1; fx.push('feather'); }
    const wing = (lag) => {
      const a = ARMS.wing, ph = fly.phase - lag, w = Math.sin(ph) * amp, rise = Math.cos(ph) * amp; // rise > 0：正在往上抬
      return { ...a, to: [a.to[0], a.to[1] - 0.04 * Math.abs(w), a.to[2] + 0.2 * w, a.to[3] + 0.03 * rise], point: [0.85, 0.15 * w - 0.6 * rise, 0.1], palm: [0, -1, 0.25 * rise] };
    };
    // 腿并拢、脚尖绷直，跟着轻轻前后荡，不乱蹬
    const sway = Math.sin(fly.kick), leg = (c) => ({ at: [-0.008 * c, 0.02 + (c > 0 ? 0.012 : 0), 0.025 * sway * c - (c > 0 ? 0 : 0.03)], out: 0, heel: 46 + (c > 0 ? 0 : 6), knee: c > 0 ? 0 : 8 });
    const lift = 0.018 * amp * Math.sin(fly.phase + Math.PI * 0.6); // 往下压的时候身子往上提
    return {
      ...HELD, speed: 1.5,
      hips: { at: [0, 0.03 + lift, 0], turn: [-3 - 2 * e, 2 * sway, 0] }, spine: [-2, 0, 0], chest: [-3 - 2 * e, 0, 0], head: [-4 - 3 * e, 0, 6 + 2 * Math.sin(fly.phase * 0.5)],
      left: wing(0), right: flipArm(wing(0.1)),
      legs: { follow: 1, left: leg(1), right: leg(-1) },
      face: { smile: 0.9, lid: 0.35, open: 0.15 + 0.15 * e, blush: 0.45 },
    };
  }
  return {
    /** 换了衣服：重新挑姿势 */
    dress(next) {
      const to = posesFor(next), same = String(to) === String(list); list = to;
      swaps = { ...(SKIRTS.includes(next.picks.bottom) && { side: 'out' }), ...(next.picks.top !== 'hoodie' && { pocket: 'hip' }), ...(next.picks.ratio === 'chibi' && { up: 'banzai', cheer: 'banzai', brim: 'brimSide' }) };
      if (still || same) return; // 只是换颜色、拖滑杆，不打断她正在做的事
      act = null; set(list[0]); nextBase = between(9, 15);
    },
    /** 固定在某个姿势不动（拍照、核对用）；null 恢复 */
    still(id) { still = id; act = null; fx.length = 0; nextAct = between(4, 8); nextBase = between(9, 15); if (id) { base = typeof id === 'string' ? resolve(id) : id; } else set(list[0]); },
    play(name) { if (!ACTS[name] || held) return false; act = ACTS[name](base); step = 0; enter(); lastAct = name; nextAct = between(6, 12); return true; },
    hold(on) { if (on === held) return; held = on; act = null; if (!on) this.play('land'); else { fx.push('bang'); Object.assign(fly, { t: 0, phase: 0, kick: 0, vel: 0, drive: 0, idle: 0, tired: false, feather: 0.6 }); } },
    /** 拎着移动的速度（米/秒，不分方向），决定扇得多快 */
    flap(v) { fly.vel = Math.abs(v) || 0; },
    get busy() { return !!act || held; },
    get acting() { return act ? lastAct : held ? (fly.t < STARTLE ? 'held' : fly.tired ? 'tired' : 'flap') : ''; },
    update(dt) {
      time += dt;
      if (act && (left -= dt) <= 0) { step += 1; if (step < act.length) enter(); else act = null; }
      if (!act && !held && !still) {
        if ((nextBase -= dt) <= 0) { nextBase = between(9, 17); const main = rnd() < 0.5; set(main ? list[0] : list[Math.floor(rnd() * list.length)]); }
        if ((nextAct -= dt) <= 0) { const pick = QUIET.filter((a) => a !== lastAct && !(a === 'sway' && !list.includes('lean') && list.length > 1)); this.play(pick[Math.floor(rnd() * pick.length)]); }
      }
      const s = act && act[step], p = held ? flying(dt) : s ? { ...base, ...s } : base;
      // 呼吸和轻微的重心晃动，一直都有
      const k = still ? 0 : 1, br = Math.sin(time * 1.7) * k, a = Math.sin(time * 0.55) * k, c = Math.sin(time * 0.37 + 1) * k, sh = p.shake ? Math.sin(time * 38) * p.shake : 0;
      const wag = (arm) => { if (!arm.swing) return arm; const w = Math.sin(time * TAU * arm.swing[3]); return { ...arm, to: [arm.to[0], ...arm.to.slice(1).map((q, i) => q + arm.swing[i] * w)], point: [arm.point[0] + 0.55 * w * Math.sign(arm.swing[0] || 1), arm.point[1], arm.point[2]] }; };
      const L = wag(still ? p.left : swapArm(p.left, swaps)), R = wag(still ? p.right : swapArm(p.right, swaps));
      return {
        pose: { ...p, hips: { at: plus(p.hips.at, [0.004 * a, -0.0015 * br + (p.float || 0) * Math.sin(time * 1.5) * k, 0]), turn: plus(p.hips.turn, [0, 1.4 * c, 0.9 * a]) }, spine: plus(p.spine, [0.5 * br, 0, -0.9 * a]), chest: plus(p.chest, [-1.1 * br, -0.8 * c, sh]), head: plus(p.head, [0.7 * Math.sin(time * 0.8) * k, 1.6 * c, 1.3 * Math.sin(time * 0.5 + 2) * k]), left: { ...L, shrug: (L.shrug || 0) + 1.3 * br }, right: { ...R, shrug: (R.shrug || 0) + 1.3 * br } },
        face: p.face || {}, look: p.look || null, speed: (s && s.speed) || (held ? p.speed || 1.6 : 1), fx: fx.splice(0),
      };
    },
  };
}
