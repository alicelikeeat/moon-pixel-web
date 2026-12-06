# MoonPixel 网页版

在浏览器里运行的 MoonPixel。游戏核心和 iOS 版、PC 版是**同一份 Swift 代码**，编译成 WebAssembly；画面用 Three.js 绘制。打开网址就能玩，手机和电脑都不用安装。

**在线游玩：** https://alicelikeeat.github.io/moon-pixel-web/

## 仓库结构

| 路径 | 内容 |
| --- | --- |
| `core/` | 游戏核心（子模块，指向 iOS 仓库 alicelikeeat/moonpixel 的某个提交；iOS、PC、网页共用） |
| `bridge/` | 把核心编译成 `MoonPixelWeb.wasm` 的接口层。函数与 PC 版 `moonpixel.h` 相同（`mp_world_create`、`mp_people_near`、`mp_chunk_mesh`……），另加浏览器需要的内存分配和贴图 |
| `web/` | 网页：`js/worker.js` 在后台线程运行核心，`js/main.js` 用 Three.js 绘制地形、建筑、草木和居民 |
| `tools/` | `smoke.mjs`（在 Node 里调用核心）、`shot.mjs`（在 Chromium 里打开网页截图） |

每次推送到 `main`，GitHub Actions 会：用 Swift 6.2.1 和官方 WebAssembly SDK 编译核心 → 在 Node 里跑一遍核心 → 在 Chromium 里打开网页截图 → 发布到 GitHub Pages，并把网站压缩包和截图放到 Releases 的 `web-latest`。

更新核心：`git submodule update --remote core`，提交后推送即可。

## 操作（第一版）

- **拖动**旋转镜头，**滚轮 / 双指**缩放，**右键拖动 / 双指拖动**平移，**WASD** 移动，**Q / E** 转向。
- 手机上左下角有摇杆。
- 顶部可切换速度：暂停、1×、4×、16×。按 **P** 显示性能数据。
- 网址参数：`?seed=42` 换世界种子，`?villages=6&per=30` 改村庄数与每村人数，`?view=2` 改视野（区块数）。

## 现在的状态（第一版：先跑通）

- 已有：同一个模拟（村民生活、三国、时间流逝）、3D 地形与建筑、草木石头、居民模型与动作。
- 还没有：2D 视角、存档、三国 / 纪事 / 建造等面板、玩家角色与战斗观战。
- 纳米蜂群依赖 Metal，网页版暂不提供；照片生成角色依赖 Apple Vision，网页版暂不提供。

## 许可

MIT，见 [LICENSE](LICENSE)。Three.js（MIT）和 browser_wasi_shim（MIT / Apache-2.0）的许可证在 `web/js/vendor/`。
