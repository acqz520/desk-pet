# desk-pet

Live2D 桌宠 MVP：Electron 透明置顶窗口 + PixiJS 6 + pixi-live2d-display（Cubism 4）。

## 跑起来

```bash
npm install
npm run setup   # 下载 Cubism Core 运行时和官方示例模型 Hiyori，不进 git
npm start
```

macOS 菜单栏会出现 🐾，可以显示/隐藏、回到右下角、切换置顶、打开调试工具、退出。

## 已有功能

- 透明无边框窗口，始终置顶，所有桌面空间可见，不占 Dock
- 按像素判断鼠标是否落在角色上：角色以外的区域点击穿透到下面的窗口
- 眼神和头跟随全局鼠标（鼠标在窗口外也跟）
- 按住角色拖动；单击触发 `TapBody` 动作和随机台词气泡，点头部会说「别摸头啦！」
- 调大小：托盘菜单「大小」选小/中/大/特大，或鼠标放在角色上按住 ⌘ 滚轮微调（40%–250%，不超过屏幕高度）；缩放时脚的位置不动，大小重启后保留
- 限 30fps，降低常驻耗电

## 换模型

任何 Cubism 3/4/5 导出的 `.model3.json` 都能用，比如 Sumus Live2D AI 导出的文件：

```bash
cp -R ~/Downloads/MyChar models/MyChar
PET_MODEL=models/MyChar/MyChar.model3.json npm start
```

点击动作用的是 `TapBody` 组，新模型没有这个组时点击只出气泡。

## 调试

`npm start` 的终端里能看到渲染层日志（`[renderer] ...`）。也可以不起 Electron，直接用静态服务器在浏览器里打开 `renderer/index.html` 调渲染和交互。

## 授权

- Cubism Core 和 Hiyori 模型属于 Live2D Inc.，个人和评估用途免费；商用前要看 Live2D 的 SDK 发布授权和模型的 Free Material License。
- 所以 `vendor/` 和 `models/` 都在 `.gitignore` 里。

## 下一步

- 接 LLM：输入框聊天，回复带情绪标签，映射成表情和动作
- TTS + 口型（音量驱动 `ParamMouthOpenY`）
- 接 qz-bot 事件（CI 挂了、发布单流转、告警）让桌宠播报
- 打包（electron-builder）
