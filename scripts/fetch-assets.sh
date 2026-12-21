#!/usr/bin/env bash
# 下载 Live2D Cubism Core 运行时和官方示例模型 Hiyori（Live2D Free Material License，仅限个人/评估使用）。
# 这两样不进 git，换电脑后重新跑一次即可。
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p vendor models
curl -fsSL -o vendor/live2dcubismcore.min.js https://cubism.live2d.com/sdk-web/cubismcore/live2dcubismcore.min.js
if [ ! -d models/Hiyori ]; then
  tmp=$(mktemp -d)
  git clone --depth 1 --filter=blob:none --sparse https://github.com/Live2D/CubismWebSamples.git "$tmp/s" >/dev/null 2>&1
  git -C "$tmp/s" sparse-checkout set Samples/Resources/Hiyori >/dev/null
  cp -R "$tmp/s/Samples/Resources/Hiyori" models/Hiyori
  rm -rf "$tmp"
fi
echo "ok: vendor/live2dcubismcore.min.js, models/Hiyori"
