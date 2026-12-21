#!/usr/bin/env bash
# 下载 Live2D Cubism Core 运行时和官方示例模型 Hiyori（Live2D Free Material License，仅限个人/评估使用），
# MediaPipe 人脸关键点模型和人体姿态模型，以及 MediaPipe 官方示例人像（面捕自测用）。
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
[ -f vendor/pose_landmarker_lite.task ] || curl -fsSL -o vendor/pose_landmarker_lite.task https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task
[ -f vendor/face_landmarker.task ] || curl -fsSL -o vendor/face_landmarker.task https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task
mkdir -p test/fixtures
[ -f test/fixtures/portrait.jpg ] || curl -fsSL -o test/fixtures/portrait.jpg https://storage.googleapis.com/mediapipe-assets/portrait.jpg
echo "ok: vendor/live2dcubismcore.min.js, vendor/face_landmarker.task, vendor/pose_landmarker_lite.task, models/Hiyori, test/fixtures/portrait.jpg"
