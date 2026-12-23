# desk-pet

Live2D 桌宠 MVP：Electron 透明置顶窗口 + PixiJS 6 + pixi-live2d-display（Cubism 4）。

## 跑起来

```bash
npm install
npm run setup   # 下载 Cubism Core、2D 和 3D 示例角色、MediaPipe 人脸 / 人体 / 手部模型、自测用示例人像，都不进 git
npm start
```

macOS 菜单栏会出现 🐾：**单击直接显示 / 隐藏桌宠**（隐藏时图标变成 💤，同时关掉面捕，重启后记住状态），右键或按住 Control 单击打开菜单（大小、面捕、回到右下角、置顶、调试工具、退出）。

Windows 托盘里是一个橘色爪印（隐藏时变灰），用法一样：单击显示 / 隐藏，右键打开菜单。Win11 默认把新图标收在任务栏「^」里，可以拖到外面常驻。图标在 `assets/`，改样子跑 `scripts/make-tray-icons.ps1`。

## 已有功能

- 透明无边框窗口，始终置顶，所有桌面空间可见，不占 Dock
- 按像素判断鼠标是否落在角色上：角色以外的区域点击穿透到下面的窗口
- 眼神和头跟随全局鼠标（鼠标在窗口外也跟）
- 按住角色拖动；单击出随机台词气泡并做动作：
  - 3D 角色：点头是摸头，点身体随机挥手 / 蹦一下 / 比心 / 比耶，三秒内连戳 6 下会生气；拖着走时整个人会晃，松手落地。没人理时自己歪头、伸懒腰、打哈欠、撩头发
  - 2D 角色：触发 `TapBody` 动作
- Q 版：托盘菜单「Q 版（四头身，更可爱）」一键切换，只对 3D 女孩和自己捏的角色有效
- 调大小：托盘菜单「大小」选小/中/大/特大，或鼠标放在角色上按住 ⌘ 滚轮微调（40%–250%，不超过屏幕高度）；缩放时脚的位置不动，大小重启后保留
- 换角色：托盘菜单「角色」选 3D 女孩（默认，全身、手指、腿都能动）、3D 街头双马尾、3D 少年 Seed-san、2D Mao、2D Hiyori，重启后记住
- 限 30fps，降低常驻耗电
- 面捕：摄像头驱动角色转头、点头、歪头、眨眼、眼珠、张嘴、笑、挑眉；拍得到上半身时还驱动身体转向、侧倾和手臂（头身分离），见下节

## 面捕

托盘菜单：

- **摄像头面捕**：第一次会弹 macOS 摄像头授权。开启后保持正脸不动约 1 秒完成校准，校准时的姿势就是零点，之后角色像镜子一样跟你动。
- **演示面捕**：不开摄像头，拿示例人像在画布上来回歪头，当"假摄像头"喂给识别模型，走的是同一条链路。
- **重新校准**：换了坐姿或摄像头位置后点一下。

链路：MediaPipe Face Landmarker（478 个关键点，浏览器内 wasm/GPU，单帧约 12–16ms）+ Pose Landmarker lite（33 个人体关键点，约 16ms）→ `renderer/tracking/face-mapping.js` 用几何量算头部角度、眼睛开合、视线、嘴型、眉毛 → One Euro 滤波去抖 → 每帧在 `beforeModelUpdate` 覆盖 Live2D 参数。各参数的正方向在文件头注释里，是在 Hiyori 上用网格顶点实测的。

头身分离：

- 只转头、肩膀没动 → 只有头转（`ParamAngleX/Z`），身体参数为 0。
- 肩膀也转了或整个人侧倾 → 身体跟着动（`ParamBodyAngleX/Z`，Hiyori 范围 ±10），头的参数换成"相对身体"的角度，所以头不会被转两遍。
- 转身角用 Pose 的 3D 世界坐标算（静止时抖 ±2°，图像深度 z 会抖 ±8°），再加 5° 转身 / 2° 侧倾的死区，坐着不动时身体不晃。
- 手臂：换算代码输出上臂、前臂的角度，`renderer/rigs.js` 再按模型翻译成它自己的参数。肘不可见的一侧不接管。
  - Mao：上臂张开驱动肩，前臂驱动肘；前臂举过 130° 换成举手的那套手臂（降到 100° 以下才放下），前臂左右摆就是挥手。
  - Hiyori：只有「张开」一个参数，最多约 20°，抬不过肩。
- 拍不到肩膀（只露脸）时身体固定不动，和以前一样只驱动头。

戴眼镜、光线暗：

- **先提亮再识别**（`renderer/tracking/enhance.mjs`）：量脸上有多亮，暗了就提亮、和前一帧叠加去噪再喂给模型；够亮时原样用，不花时间。
- **闭眼的门槛边用边学**：戴眼镜或光线暗时眼睛闭上了量出来仍有六成，写死门槛会当成半睁。从真实眨眼里学这个人、这个光线下「闭上」是多少。
- **转头用整张脸的变换矩阵**，不看鼻尖一个点，镜片反光时不乱晃；眼睛快闭上时视线沿用闭眼前的。
- 核对：`demo/tools/tracking-bench.html` 在真实人像上合成眼镜、反光、暗光和已知的眨眼，量每一项误差。

已知局限：

- Mao 的手臂是两套图切换：放下和举起之间是直接换过去的，没有中间过程；双手比心、抱臂这类姿势做不出来（抱臂时她会变成背着手）。
- 2D 角色的手指、手腕、腿都没有驱动，要这些用 3D 角色。
- 坐在桌前时摄像头一般拍不到手肘，2D 角色的手臂通常不会被驱动（3D 角色可以只露手，见下节）；身体转向和侧倾只要拍得到两肩就行。

- 只用几何关键点，没用 MediaPipe 的 52 个 blendshape（试过，戴眼镜、光线暗时分不清睁闭眼）；嘴型的灵敏度靠经验系数，换人可能要调。
- 镜片大面积反光、同时光线又暗时，眨眼和视线仍会偶尔不准：眼睛被反光盖住，画面里就没有信息了。转一下屏幕亮度或台灯角度最管用。
- 校准时如果在笑，笑会被当成零点；校准时的坐姿也会被当成身体的零点。

## 3D 角色（VRM）

`renderer/vrm-avatar.mjs`（three.js + @pixiv/three-vrm，MIT）负责加载、待机、表情和渲染，`renderer/tracking/body-solver.js` 把识别结果换算成骨骼旋转。

- **识别**：人脸 478 点 + 人体 33 点（full 模型）+ 每只手 21 点（电脑忙得过来就每帧识别，忙不过来隔一帧）。M 系列 Mac 上稳定 30 帧（2026-12-22：脸 12ms、身体 12ms、手约 20ms）。
- **驱动**：躯干、胯、大臂、小臂、手腕、每根手指 3 节、大腿、小腿、脚。手指第二、三节只能往手心弯，识别抖动不会把手指掰歪。
- **只露手也能带动整条手臂**：看不见手肘时，用手在画面里的大小估它离镜头多远，得出手腕相对肩膀的位置，再按两段骨头的长度反推手肘。手挡住脸也行。核对：`demo/tools/hands-check.html`。
- **看不见的部位回到待机**：坐在桌前只拍到上半身时，腿自己站着；手不在画面里时手指自然放松。
- **脚踩地、会走会跳**：蹲下、抬腿时按最低的那只脚着地来放高低；全身入镜时左右走动、跳起也跟（走动最多 0.32 米，5 厘米以内不算跳）。张开手快出窗口时镜头自动拉远。
- **跳舞**：静止时压抖动、动得快时几乎不压；一两帧左右认反会换回来；前后猜得太远的胳膊按画面里看到的长度收回来。核对：`demo/tools/dance-check.html`，让一个角色跳舞、另一个照着跳，量延迟和每段骨头的角度差。
- **拍不到脸也跟**：站远了或转过身，身体继续跟，头的方向由耳朵和鼻子估计。
- **认错人体时不跟**：手臂挡住上身时人体模型会认错（可信度照样报 1），所以拿脸核对：两肩左右、肩在脸下方、躯干方向对不上就不用。

局限（要更准用下一节的「照着跳舞」）：只识别一个人；单个摄像头看不出前后，朝镜头伸的手、正面深蹲的幅度会偏小；转身超过侧面、原地转圈、动作快到画面糊掉时会断；双手交叠、手指被挡住时会不准；背对镜头时左右可能认反；眉毛只有「惊讶」一种表情能表现。

## 照着跳舞

实时面捕每一帧只能看过去，转圈、背对镜头、快动作容易断。「照着跳」先把整段看完再跳，还原得多，也不拖后。只有 3D 角色能跳，状态栏菜单里：

- **学我跳舞**：倒数 5 秒后用摄像头录 10–60 秒，学完像照镜子一样跳给你看。
- **照着视频跳…**：选一个 mp4 / mov / webm，左右和画面一致，视频里的音乐一起放；最多学前 3 分钟。
- **再跳一遍**：最近一段存在本机，换角色、重启后还能跳。画面只在本机处理，不上传。

学的时间大约是舞长的 2–3 倍（M1）。出对比视频（左边原视频、右边角色）：`npm run character -- dance <视频> [模型名]`，要装 ffmpeg。

怎么拍效果好：全身从头到脚都在画面里，光线亮，衣服和背景颜色分得开，画面里只有一个人，镜头不动。

做法：`renderer/tracking/dance-scan.mjs` 逐帧认人体，再把脸和两只手放大单独认；`renderer/tracking/dance-clean.js` 前后对照纠错（左右认反、朝前朝后、骨头长度、漏帧、去抖）；`renderer/dance.mjs` 管录、学、跳、放音乐；踩实的脚钉在地上，不打滑、不悬空（`renderer/leg-ik.mjs`）。脸不到 100 像素高时眼睛看不清，只留眨眼，不学长时间闭眼。

准不准（2026-12-22，让一个角色按算好的动作跳，另一个照着跳，8 种动作）：每段骨头平均偏 5–14 度、没有延迟；实时面捕是 9–18 度、慢约 0.1 秒。重跑：`npm run demo` 后打开 `/demo/tools/dance.html?moves=举手下蹲,原地转圈&save=0`。这是动漫角色跳的。

真人视频没有标准答案，只能看画面：2026-12-23 用 Mixkit 的一段 34 秒街舞（[Woman dancing hip hop](https://mixkit.co/free-stock-video/woman-dancing-hip-hop-415/)，视频不在仓库里）核对过，1023 帧全认到人，转身、背身、下蹲、交叉步、伸手都对得上，踩实的脚每秒滑约 10 厘米（镜头在横移，算在里面）。还没用真摄像头录过。

局限：只跟一个人；躺地、翻滚、倒立没试过；镜头跟着人移动时，走动会算错；默认女孩的裙子在深蹲时会被腿顶开，露出打底裤。

## 捏脸换装

状态栏菜单点「捏脸…」，或者 `npm run studio` 后在浏览器打开 http://127.0.0.1:5179/studio/ 。底子是 3D 女孩，改完点「放到桌面」，桌宠马上换成「我捏的角色」。

- **头身比**：原样 / 动漫（头和眼睛稍大、下巴圆一点，默认）/ Q 版（约四头身）。
- **画风**：「平涂」是模型原来的画法；「插画」（默认）把阴影和描边换成同色系，刘海透一点肤色，眼睛重画高光和渐变，脸颊、膝盖、指尖带红，衣服有褶子和投影。
- **姿势**：「自动」按穿戴摆招牌姿势（猫耳配猫爪、耳机配扶耳机、翅膀配合十悬空），平时自己换着站；也可以固定成某一个。
- **风格**：8 套一键搭配；「我的角色」可以存 24 个，存在当前浏览器里（菜单打开的窗口和浏览器各存各的），换电脑用「分享码」。
- **脸 / 头发 / 体型**：脸型五官、妆容、异色瞳、发型、长度、发尾渐变、高矮胖瘦。
- **衣服**：上衣、下装、外套、袜子、鞋，花纹和胸前图案，胸前能写最多 8 个字。
- **配饰**：头上、脸上和脖子、身上三类。
- 每页都能「只随机这一页」；「拍照」存 1200×1600 的透明底 PNG。

代码：`renderer/look.mjs` 是数据格式和选项，`renderer/vrm-custom.mjs` 改身形和颜色，`renderer/wardrobe.mjs` 做衣服，`renderer/accessories.mjs` 做发型和配饰，`renderer/cloth-sim.mjs` 是裙子和围裙的布料模拟，`renderer/finish.mjs` 是插画画风和写实角色的灯光、材质，`renderer/pose.mjs` 是站姿和手势（写「手放哪、脚踩哪」，自动算关节），`renderer/motion.mjs` 排小动作和表情，`renderer/effects.mjs` 画爱心、星星和脚下的影子，`studio/` 是网页。改完跑 `npm run character -- looks`（约 45 秒，可加 `wear`、`pose`、`act` 等只出一张），再打开 `demo/out/look-*.jpg` 逐格看有没有穿模、好不好看。

局限：只支持这一个底子，别的角色不能捏（街头双马尾是官方条款不允许）；只有裙子和围裙有布料模拟，袖子、外套下摆不会飘；短裙高抬腿时会露出里面的黑色打底裤。

## 画风对比

几种画风和头身比的对比图：`npm run demo` 后打开 `/demo/tools/compare.html`，存到 `demo/out/compare.jpg`。

桌宠窗口里实测（M1，2026-12-22）：平涂、插画、Q 版都是 30 帧，渲染和 GPU 进程的 CPU 合计约 1%–3%。

写实女孩（MakeHuman / MPFB 人物）2026-12-22 从菜单和 `npm run setup` 里去掉了，只留动漫风角色。转换工具 `scripts/make-human.mjs` 还在：想再加写实人物，`node scripts/make-human.mjs <输入.glb> models/vrm/<名字>.vrm`，放进 `models/vrm/` 就自动出现在菜单里。

## 换角色

完整流程（查授权 → 体检 → 接入 → 核对 → 录视频）写在 [.claude/skills/desk-pet-character/SKILL.md](.claude/skills/desk-pet-character/SKILL.md)，踩过的坑在同目录 `PITFALLS.md`。在这个仓库里对 Claude Code 说「换成 xxx 角色」就会照着做；手动做用这几条命令（还在挑的角色放 `demo/out/trial/`，`compare` 也认，不会出现在菜单里）：

```bash
npm run character -- inspect models/vrm/MyChar.vrm   # 授权、骨骼、表情齐不齐，并存出自带头像（也支持 .model3.json；给网址时只读开头和头像，不用先下载）
npm run character -- compare MyChar=新角色 --video     # 3D：和默认女孩并排拍全身、脸两张图；--video 再录一段 23 秒动作，要装 ffmpeg
npm run character -- check MyChar                    # 3D：真实照片核对手脚和手指 + 表情拼图，约 10 秒
npm run character -- dance 我的舞.mp4 MyChar          # 3D：照着视频跳，出一段左右对比的视频
npm run character -- record MyChar                   # 录对比演示视频，约 1 分钟，要装 ffmpeg
```

3D：`.vrm`（VRoid Studio 可以免费做、导出）放进 `models/vrm/`，重启后自动出现在状态栏「角色」菜单里；只想先看一眼，用 `PET_MODEL=<文件>.vrm npm start`。VRoid 做的角色会自动用和 3D 女孩一样的插画画法，头放大 1.2 倍，手避开大裙摆；别家的模型按原样显示。能商用的现成角色见 [SOURCES.md](.claude/skills/desk-pet-character/SOURCES.md)。

2D：

任何 Cubism 3/4/5 导出的 `.model3.json` 都能用，比如 Sumus Live2D AI 导出的文件：

```bash
cp -R ~/Downloads/MyChar models/MyChar
PET_MODEL=models/MyChar/MyChar.model3.json npm start
```

手臂和嘴的参数命名各家不同，`renderer/rigs.js` 会按模型有哪些参数自动选适配；新模型的手臂不动时，在那里加一个适配，用 `demo/tools/probe-params.html?model=<目录名>` 看每个参数的实际效果。

点击动作用的是 `TapBody` 组，新模型没有这个组时点击只出气泡。

## 测试

```bash
npm test   # 关键点 → 参数、骨骼、表情的单测：方向、镜像、校准、不同模型的表情差异；捏脸、布料、姿势和小动作
```

端到端自测（不开摄像头）：浏览器打开 `renderer/index.html`，控制台里

```js
await __pet.startTracking({ source: 'demo' });
__pet.demo.state.auto = false; __pet.demo.state.rollDeg = 0;  // 先摆正，稳住后自动校准
__pet.tracker.recalibrate();
__pet.demo.state.rollDeg = 12;           // 照片在画面里顺时针歪 12°，等 2 秒
__pet.tracker.stats.lastParams.ParamAngleZ;  // 整张照片一起歪 = 身体侧倾，头相对身体只剩约 -2
__pet.tracker.stats.lastParams.ParamBodyAngleZ;  // 约 -5：镜像后身体往屏幕左边倒
```

## 面捕对比演示

左边是"你"（用真实人脸的 478 个关键点重建的面部，加一副 3D 骨架身体，按自拍镜像显示），右边是角色。2D 角色依次演示 17 个动作：校准、只转头（身体不动）、转身（头和身体一起）、抬头低头、只歪头、身体侧倾、眨眼、眨单眼、眼珠左右看、张嘴说话、微笑、开口大笑、挑眉、举手、挥手、组合。

```bash
npm run demo   # 起本地服务器（127.0.0.1:5179）
```

- 实时播放：打开 http://127.0.0.1:5179/demo/index.html ，点画面从头播放；默认是 3D 角色（14 个动作，含手指、抬腿、侧踢、深蹲）；`?model=AvatarSample_B`、`?model=Seed-san`、`?model=Mao`、`?model=Hiyori` 换角色
- 抽帧检查：`demo/index.html?record=1&snap=3.1,18` 用和录制相同的逐帧计算，只把这几个时刻存成 `demo/out/snap-<秒>.jpg`
- 录视频：`npm run character -- record <模型名>`

说明：左边的人脸是 `demo/face-rig.js`、身体是 `demo/body-rig.js`（输出 MediaPipe Pose 同格式的 33 点和 3D 世界坐标）在底模（`demo/base-face.json`，从 MediaPipe 示例人像提取的几何坐标，不含照片）上合成的动作，不是摄像头实拍；从关键点到角色参数的换算和桌宠用的是同一份代码。底模用 `demo/tools/extract-base.html` 重新提取。

## 调试

`npm start` 的终端里能看到渲染层日志（`[renderer] ...`）。也可以不起 Electron，直接用静态服务器在浏览器里打开 `renderer/index.html` 调渲染和交互。

## 授权

- 3D 女孩（pixiv）和 Seed-san（VirtualCast, Inc.，要求署名）：模型文件里写明所有人可用、企业可商用、可修改再分发。
- 3D 街头双马尾：VRoid 官方样例 `AvatarSample_B`，来自 pixiv 官方仓库 [ChatVRM](https://github.com/pixiv/ChatVRM)，企业可商用、可修改再分发、不用署名。[官方条款](https://vroid.pixiv.help/hc/ja/articles/4402394424089-AvatarSample-A-B-C)另外规定：不能拿它做捏人服务，不能收费转卖文件，不能暗示 pixiv 背书。
- Cubism Core 和 Mao、Hiyori 模型属于 Live2D Inc.，个人和评估用途免费；商用前要看 Live2D 的 SDK 发布授权和模型的 Free Material License。
- 所以 `vendor/` 和 `models/` 都在 `.gitignore` 里。

## 下一步

- 接 LLM：输入框聊天，回复带情绪标签，映射成表情和动作
- TTS + 口型（音量驱动 `ParamMouthOpenY`）
- 接 qz-bot 事件（CI 挂了、发布单流转、告警）让桌宠播报
- 打包（electron-builder）
