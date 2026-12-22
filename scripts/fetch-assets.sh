#!/usr/bin/env bash
# 下载 Live2D Cubism Core 运行时和官方示例模型 Mao、Hiyori（Live2D Free Material License，仅限个人/评估使用），
# MediaPipe 人脸关键点模型和人体姿态模型，以及 MediaPipe 官方示例人像（面捕自测用）。
# 这两样不进 git，换电脑后重新跑一次即可。
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p vendor models
# 已有就跳过。先下到 .part，下完才改名：中途断了，重跑时不会把半个文件当成下好了
get() { [ -f "$1" ] || { curl -fsSL -o "$1.part" "$2" && mv "$1.part" "$1"; }; }
curl -fsSL -o vendor/live2dcubismcore.min.js https://cubism.live2d.com/sdk-web/cubismcore/live2dcubismcore.min.js
# 按 model3.json 里列的文件逐个下（整仓 sparse clone 要拉全部示例的贴图，很慢）
fetch_model() {
  local m=$1 base=https://raw.githubusercontent.com/Live2D/CubismWebSamples/develop/Samples/Resources/$1
  [ -f "models/$m/.complete" ] && return
  mkdir -p "models/$m"
  curl -fsSL -o "models/$m/$m.model3.json" "$base/$m.model3.json"
  node -e '
    const r = require(process.argv[1]).FileReferences;
    const fs = [r.Moc, ...r.Textures, r.Physics, r.Pose, r.DisplayInfo, r.UserData, ...(r.Expressions || []).map((e) => e.File)];
    for (const g of Object.values(r.Motions || {})) for (const x of g) fs.push(x.File, x.Sound);
    console.log(fs.filter(Boolean).join("\n"));' "$PWD/models/$m/$m.model3.json" |
  while read -r f; do mkdir -p "models/$m/$(dirname "$f")"; curl -fsSL -o "models/$m/$f" "$base/$f"; done
  touch "models/$m/.complete"
}
fetch_model Mao
fetch_model Hiyori
get vendor/pose_landmarker_lite.task https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task
get vendor/face_landmarker.task https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task
get vendor/pose_landmarker_full.task https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task
get vendor/hand_landmarker.task https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task
# 3D 角色：模型文件里写明的授权都是所有人可用、企业可商用、可修改再分发；Seed-san 要求署名 VirtualCast, Inc.
# AvatarSample_B（街头双马尾）是 VRoid 官方样例，取自 pixiv 官方仓库；官方条款不许拿样例做捏人服务，只当成品角色用
mkdir -p models/vrm
get models/vrm/Pixiv.vrm https://raw.githubusercontent.com/pixiv/three-vrm/dev/packages/three-vrm/examples/models/VRM1_Constraint_Twist_Sample.vrm
get models/vrm/Seed-san.vrm https://raw.githubusercontent.com/vrm-c/vrm-specification/master/samples/Seed-san/vrm/Seed-san.vrm
get models/vrm/AvatarSample_B.vrm https://raw.githubusercontent.com/pixiv/ChatVRM/main/public/AvatarSample_B.vrm
# 写实女孩：TalkingHead 项目用 MakeHuman / MPFB 做的示例人物，作者写明 CC0（同目录其它人物只限非商用，别换错）
if [ ! -f models/vrm/Real.vrm ]; then
  tmp=$(mktemp -d); curl -fsSL -o "$tmp/mpfb.glb" https://raw.githubusercontent.com/met4citizen/TalkingHead/main/avatars/mpfb.glb
  node scripts/make-human.mjs "$tmp/mpfb.glb" models/vrm/Real.vrm; rm -r "$tmp"
fi
mkdir -p test/fixtures
for f in pose woman_hands victory pointing_up fist thumb_up; do get "test/fixtures/$f.jpg" "https://storage.googleapis.com/mediapipe-assets/$f.jpg"; done
get test/fixtures/portrait.jpg https://storage.googleapis.com/mediapipe-assets/portrait.jpg
echo "ok: vendor/live2dcubismcore.min.js, vendor/face_landmarker.task, vendor/pose_landmarker_lite.task, models/（Mao、Hiyori、vrm/Pixiv、vrm/Seed-san、vrm/AvatarSample_B、vrm/Real）, test/fixtures/*.jpg"
