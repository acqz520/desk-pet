# 去哪找能商用的 3D 角色

2026-12-22 查的。授权会变，正式接入前再打开条款看一眼。

## 首选：VRoid 官方样例 AvatarSample A ~ Z（pixiv，共 26 个）

- **可以**：个人和企业商用、当应用里的角色、改造、免费再分发，不用署名。
- **不可以**：拿样例数据做角色制作服务、标成 CC0、没有正当理由收费转卖样例文件、暗示 pixiv 背书。所以它们只当**成品角色**放进菜单，`studio/` 捏脸的底子继续用 `Pixiv.vrm`。
- 条款：<https://vroid.pixiv.help/hc/ja/articles/4402394424089-AvatarSample-A-Z>。这个站拒绝自动访问，要人在浏览器里看。上面两条是从 YUI、Kokoro-Engine、AutoVtuber 三个项目引用的条款，和 `pixiv/ChatVRM` 里 B 的内嵌授权对出来的。D ~ Z 和 A ~ C 同一套条款，见 VRoid Studio 在 Steam 的 2024-12-26 公告，公告里也有全部角色的图。
- 原版：装免费的 VRoid Studio（Windows / Mac），开始页选样例，导出 VRM 1.0，授权按官方条款填成所有人可用、企业可商用、可改可再分发。VRoid Hub 下载要登录 pixiv 账号。

GitHub 上有不少转存的副本，适合先拍效果图。**内嵌授权是导出的人选的，默认最严**，所以同一个角色不同副本写得不一样：转存的人还可能换过头发、衣服，**文件名却不变**。每份都先 `npm run character -- inspect <网址>`，打开它存下来的头像和官方图比一比；定下来以后换成官方软件导出的原版再正式接入（B 本来就在 pixiv 官方仓库里，可以直接用）。

下面的地址都在 `https://raw.githubusercontent.com/` 下，骨骼、手指、表情体检都过（VRM 1.0，2.6 万 ~ 5.1 万面）：

| 样例 | 这份副本的样子 | 和官方图比 | 副本 | MB | 内嵌授权 |
|---|---|---|---|---|---|
| B | 深色皮肤、紫色双马尾、棒球外套 | 官方原文件 | `pixiv/ChatVRM/main/public/AvatarSample_B.vrm`（pixiv 官方仓库） | 21.0 | 企业可商用，免署名 |
| S | 银紫短发、黑外套 | 头像一致，没下载过 | `iwaszm/naim/HEAD/public/models-local/AvatarSample_S.vrm` | 19.1 | 同上 |
| Y | 校服短发 | 头像一致，没下载过 | `Kreqzxoo/Yume-Companion/HEAD/assets/emotions/vrm/Anime%20Girl.vrm` | 18.0 | 同上 |
| A | 开衫短发 | 头像一致，没下载过 | `arkavo-org/VRMMetalKit/HEAD/AvatarSample_A_1.0.vrm.glb` | 18.6 | 同上 |
| M | 米白长发、蓝色洋装 | 一致 | `arkavo-org/VRMMetalKit/HEAD/AvatarSample_M_1.0.vrm` | 20.9 | 同上，作者栏被改过 |
| U | 兽耳、酒红礼服、棕色双马尾 | 头发被换过，官方是酒红短卷发 | `arkavo-org/VRMMetalKit/HEAD/AvatarSample_U_1.0.vrm.glb` | 17.1 | 同上，作者栏被改过 |
| I | 粉色长发、巧克力甜点裙 | 头发衣服都被换过，官方是红旗袍、团子头 | `Ayushkumarpatel-AKP/diggy/HEAD/assets/avatar/AvatarSample_I.vrm` | 17.2 | 仅限个人非营利、要署名：只能试拍 |

2026-12-22 用桌宠的姿势试拍过四个：**B** 衣服细节最多，正面侧面都没穿帮，眼睛缩小了也清楚，已接进菜单（「3D 街头双马尾」）；**M** 干净，气质安静，颜色偏淡；U 的呆毛悬空，站着时尾巴从两腿间露出来；I 抬腿时裙子跟着掀起来。

H（白猫耳水手服）、W（浴衣）、K（霓虹短发）只找到写着「仅限作者」的副本，要用就从官方软件导出。

## 能当捏脸底子的：VRoid 早期 CC0 样例

`madjin/vrm-samples/master/vroid/beta/` 下的 Vivi、Vita、Victoria_Rubin、Sendagaya_Shino、Sendagaya_Shibu、Darkness_Shibu。文件里写明 CC0，没有「不能做角色制作服务」这一条。都是 VRM 0.x，表情形态 41 个（新样例 57 个）。惊讶表情在文件里叫 `Surprised`，桌宠只认 `surprised`，接入时要在 `renderer/vrm-face.mjs` 加一条对应，不然挑眉没反应。

## 看着好但不能用

- **mazat**（自称 MIT 的捏人工具）：最好看的几身衣服和官方样例 I、Q、R 的图案一样，素材文件名也是 VRoid Studio 内置素材的命名，仓库和官网都没写来源。官方条款禁止拿样例数据做角色制作服务，所以它给的 MIT 靠不住。
- **开源桌宠、聊天项目自带的角色**：项目的 MIT 只管代码。Amica、Alice（super-agent-party）、Elmer（desktop-homunculus）只限作者或获准的人用；Nike-chan（aituber-kit）商用要买授权；DeepSeek-chan 是 CC BY-NC-SA；ミライ小町禁止商用，也禁止当虚拟形象。

## 要独一无二的角色：从一张立绘做

Charakuru（`nanocle/Charakuru`）用 AI 把一张全身立绘做成 VRM 1.0，带骨骼、飘动和表情，做出来的模型归使用者，可以商用。还没试过。需要 Blender 5.2、Tripo Studio 账号和付费点数。年收入或累计融资达到 1 亿日元的公司要另签协议；工具本身不能再分发，也不能做进自己的产品。
