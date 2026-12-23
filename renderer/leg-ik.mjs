import { Quaternion, Vector3 } from 'three';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v)), at = (o) => o.getWorldPosition(new Vector3());
/** 在世界坐标里把骨头转 q：骨头的上级不动 */
function turn(bone, q) {
  const up = bone.parent ? bone.parent.getWorldQuaternion(new Quaternion()) : new Quaternion();
  bone.quaternion.premultiply(up.clone().invert().multiply(q).multiply(up)); bone.updateMatrixWorld(true);
}

/**
 * 把脚踝挪到 target（世界坐标）：大腿、小腿跟着转，长度不变，膝盖还朝原来那边弯，脚掌朝向不变。够不着就伸直了指向那里。
 * side：身体的左右方向，腿伸直时看不出膝盖该往哪弯，就绕着它弯
 */
export function reachFoot(upper, lower, foot, target, side) {
  const keep = foot.getWorldQuaternion(new Quaternion()), hip = at(upper), knee = at(lower), ankle = at(foot), a = hip.distanceTo(knee), b = knee.distanceTo(ankle);
  const want = clamp(hip.distanceTo(target), Math.abs(a - b) + 1e-3, (a + b) * 0.9995), t = knee.clone().sub(hip), s = ankle.clone().sub(knee), axis = t.clone().cross(s);
  if (axis.length() < 0.02 * a * b) axis.copy(side);
  axis.normalize();
  const now = Math.atan2(t.clone().cross(s).dot(axis), t.dot(s)), need = Math.acos(clamp((want * want - a * a - b * b) / (2 * a * b), -1, 1));
  turn(lower, new Quaternion().setFromAxisAngle(axis, need - now));
  turn(upper, new Quaternion().setFromUnitVectors(at(foot).sub(hip).normalize(), target.clone().sub(hip).normalize()));
  foot.quaternion.copy(lower.getWorldQuaternion(new Quaternion()).invert().multiply(keep)); foot.updateMatrixWorld(true);
}
