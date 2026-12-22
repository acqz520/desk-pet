// 各模型的参数适配。换算代码（face-mapping.js）输出的是「通用参数」：Hiyori 那套标准命名，
// 外加屏幕左右两侧手臂的绝对角度（_armSL_abd / _armSL_fore 等，度，从竖直向下量、往外为正）。
// 这里按模型实际有哪些参数，翻译成它自己的参数和部件显示。浏览器和 Node 单测共用。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PetRigs = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const stripInternal = (p) => Object.fromEntries(Object.entries(p).filter(([k]) => !k.startsWith('_')));
  const hasArms = (p) => Object.keys(p).some((k) => k.startsWith('_arm'));

  // Hiyori 这类：手臂只有一个张开参数（ParamArmLA/RA），识别到手臂时固定用自然下垂那套（PartArmA）。
  function standard() {
    return {
      name: 'standard',
      apply(p) {
        return { params: stripInternal(p), parts: hasArms(p) ? { PartArmA: 1, PartArmB: 0 } : {} };
      },
    };
  }

  // Mao（官方示例）：嘴是元音参数；两只手臂各有 A（自然下垂，肩/肘/腕三节）、B（举到头边）两套。
  // 2026-12-22 用 demo/tools/probe-params.html?model=Mao 实测：
  //   ParamArmXA01 0 → 30：手臂从下垂张开到约 60°；ParamArmXA02 -20 → 10：前臂往里收 → 往外伸
  //   ParamArmXB02 -30 → 30：举起的前臂往头这边 → 往外摆（挥手用它）
  //   ParamMouthUp 默认 1（她默认就是微笑），ParamA 0 → 1 张嘴「啊」
  // L / R 是角色自己的左右：角色左臂（LA/LB）在屏幕右侧。
  const RAISE_ON = 130, RAISE_OFF = 100; // 前臂朝向超过 130° 算举手，降到 100° 以下才放下（回差防闪）
  function mao() {
    const raised = { SL: false, SR: false };
    return {
      name: 'mao',
      apply(p) {
        const out = stripInternal(p);
        if ('ParamMouthOpenY' in p) out.ParamA = p.ParamMouthOpenY;
        if ('ParamMouthForm' in p) {
          out.ParamMouthUp = clamp(1 + Math.min(0, p.ParamMouthForm), 0, 1);
          out.ParamMouthDown = clamp(-p.ParamMouthForm, 0, 1);
        }
        delete out.ParamMouthOpenY; delete out.ParamMouthForm; delete out.ParamArmLA; delete out.ParamArmRA;

        // 待机动作里的光球、墨滴是跟着她手上动作走的，手臂归面捕管时关掉，否则会悬空
        if (hasArms(p)) { out.ParamSphereOn = 0; out.ParamInkDropOn = 0; }

        const parts = {};
        for (const [side, X] of [['SL', 'R'], ['SR', 'L']]) {
          const abd = p[`_arm${side}_abd`], fore = p[`_arm${side}_fore`];
          if (abd == null) continue;
          if (fore != null) raised[side] = raised[side] ? fore > RAISE_OFF : fore > RAISE_ON;
          else raised[side] = false;
          parts[`PartArm${X}A`] = raised[side] ? 0 : 1;
          parts[`PartArm${X}B`] = raised[side] ? 1 : 0;
          if (raised[side]) {
            out[`ParamArm${X}B01`] = clamp((abd - 90) * 0.5, -30, 30);
            out[`ParamArm${X}B02`] = clamp((175 - fore) * 1.2, -30, 30); // 180 = 竖直朝上，更小是往外倒，更大是往头这边收
          } else {
            out[`ParamArm${X}A01`] = clamp(((abd - 12) / 50) * 30, -10, 30);
            const bend = fore == null ? 0 : fore - abd; // 前臂相对上臂往外翻多少
            out[`ParamArm${X}A02`] = clamp(bend / 3, -20, 10);
          }
        }
        return { params: out, parts };
      },
    };
  }

  /** ids：模型的全部参数 id（coreModel 里读出来的）。 */
  function detectRig(ids) {
    const has = new Set(ids);
    if (has.has('ParamArmLA01') && has.has('ParamArmLB01') && has.has('ParamA')) return mao();
    return standard();
  }

  /** 从 pixi-live2d-display 的 coreModel 读出全部参数 id。 */
  function paramIds(core) {
    const m = core.getModel ? core.getModel() : core._model;
    if (m && m.parameters && m.parameters.ids) return Array.from(m.parameters.ids);
    const ids = [];
    for (let i = 0; i < core.getParameterCount(); i++) ids.push(core.getParameterId(i));
    return ids;
  }

  return { detectRig, paramIds };
});
