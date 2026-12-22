// 核对跳舞用的「领舞」：动作是算出来的，每一刻每段骨头该朝哪都有标准答案。一拍 0.5 秒，b 是第几拍。
const S = Math.sin, PI = Math.PI, up = (x) => Math.max(0, x), wave = (b, n) => (1 - Math.cos((b * PI) / n)) / 2;
export const MOVES = {
  波浪手: (b) => ({ armL: { abd: 90 + 45 * S(b * PI / 2), bend: 40 * S(b * PI / 2 - 0.9) }, armR: { abd: 90 - 45 * S(b * PI / 2), bend: -40 * S(b * PI / 2 - 0.9) }, bodyRoll: 6 * S(b * PI / 2) }),
  举手下蹲: (b) => { const q = wave(b, 2), leg = { abd: 14, fwd: 50 * q, knee: 95 * q }, arm = { abd: 20 + 145 * q, bend: 8 }; return { armL: arm, armR: arm, legL: leg, legR: leg }; },
  高抬腿: (b) => { const l = up(S(b * PI / 2)), r = up(-S(b * PI / 2)); return { legL: { abd: 5, fwd: 75 * l, knee: 90 * l }, legR: { abd: 5, fwd: 75 * r, knee: 90 * r }, armL: { abd: 35, bend: 70 + 50 * r }, armR: { abd: 35, bend: 70 + 50 * l } }; },
  转身甩手: (b) => ({ bodyYaw: 55 * S(b * PI / 3), armL: { abd: 60 + 30 * S(b * PI / 3), bend: 20 }, armR: { abd: 60 - 30 * S(b * PI / 3), bend: 20 }, legL: { abd: 10 }, legR: { abd: 10 } }),
  左右踏步: (b) => { const x = S(b * PI / 4), l = up(S(b * PI)), r = up(-S(b * PI)); return { x: 0.3 * x, legL: { abd: 8 + 12 * l, knee: 25 * l, fwd: 12 * l }, legR: { abd: 8 + 12 * r, knee: 25 * r, fwd: 12 * r }, armL: { abd: 50 + 40 * x, bend: 60 }, armR: { abd: 50 - 40 * x, bend: 60 } }; },
  开合跳: (b) => { const q = wave(b, 1), p = b % 1, arm = { abd: 15 + 150 * q, bend: 8 }, leg = { abd: 3 + 20 * q }; return { lift: 0.22 * 4 * p * (1 - p), legL: leg, legR: leg, armL: arm, armR: arm }; },
  原地转圈: (b) => ({ spin: 360 * wave(Math.min(b, 6), 6), armL: { abd: 75, bend: 10 }, armR: { abd: 75, bend: 10 }, legL: { abd: 8 }, legR: { abd: 8 } }),
  交替出拳: (b) => { const l = up(S(b * PI / 2)), r = up(-S(b * PI / 2)), arm = (q) => ({ abd: 30 + 50 * q, bend: 95 * (1 - q), fwd: 70 * q, foreFwd: 35 + 40 * q }), leg = { abd: 14, fwd: 15, knee: 25 }; return { armL: arm(l), armR: arm(r), legL: leg, legR: leg }; },
};
export const SEG = 4;
