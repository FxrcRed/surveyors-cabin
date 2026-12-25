# 林中小屋 · 实时漫游

[English](README.md) · `rebuild/blender-gi`

站在门口，听着雨声把门关上。上阁楼听雨点敲屋顶，或沿着林间小路走到尽头，看船身、系缆和湖面一起起伏。

当前分支的入口是 `index.html`。场景由 Three.js 实时绘制，室内使用 Blender Cycles 分通道烘焙的光照。开场可选择自由漫游或 54 秒实时导览。导览可以暂停或跳段，结束时会恢复原来的场景状态。

## 在本机运行

在本目录启动静态服务器，打开 [本机预览](http://127.0.0.1:8765/)。使用支持 WebGL 2 的现代浏览器并启用硬件加速。模型、贴图、字体和声音均从本地读取。

```sh
python -m http.server 8765 --bind 127.0.0.1
```

| 操作 | 桌面端 |
| --- | --- |
| 移动、跑步、蹲下 | WASD、Shift、C |
| 开门、拨灯、拉抽屉 | 对准目标，按 E 或单击 |
| 上下阁楼 | L |
| 切换机位、天气、时间、灯光、语言或声音 | Esc 打开环境菜单 |
| 播放或暂停昼夜变化，约一分钟走完一天 | T 或时间滑杆旁的「昼夜」 |
| 隐藏或显示界面 | H |
| 摄影 | P 进入，拖动取景，点按对焦，按快门导出 PNG。Esc 或 P 退出 |

想看极光，可以直接选导览第 9 段。漫游时打开环境菜单，切到「码头尽头」，选「极光」。晴朗的午夜，抬头看林梢，再低头看水面。

导览中按 P 或点右上角相机可定格拍照。退出摄影会回到刚才的镜头，按播放继续。

也可以从影片进入摄影。把 `#reel-wide-2250` 加到本地预览地址末尾，会接过正片第 37.5 秒的极光机位。试试 `#reel-rain-0008` 拍木板上的雨滴。拖动镜头换角度，按 P 收起相机，回到附近能步行的地方。影片里的文字和转场不会带进场景。

昼夜流转保留当前天气。拖动时间滑杆可以停在指定时刻。滑杆有焦点时，用方向键可在 00:00 至 23:59 间逐分钟调节。进入摄影或导览时，原场景的时间暂停，返回后继续。

触屏可用左侧摇杆移动，右侧拖动转向，点按目标提示交互。摄影和导览入口在环境菜单里。

相机默认随屏，也可在右上角选择横幅、方形或竖幅。选 9:19.5 就可以用电脑拍手机壁纸。点按对焦后，变焦或切换画幅会保留选中的焦点。焦点离开画面后，相机会回到中央对焦。桌面照片长边最高 3840 像素，触屏设备会限制输出像素数。照片生成过程中再次按快门可以取消。

模型与图像的使用范围见 [许可文件](LICENSE)。[音效记录](sfx/CREDITS.md) 与下方旧版署名只适用于对应素材。当前版新增的纹理需要单独核实授权。

---

<details>
<summary>历史版本 · 剧情短篇的介绍、操作和素材记录</summary>

以下是剧情版的存档说明。公开试玩地址、剧情、角色及结局对应当时的版本。

<div align="center">

# 无名测绘员的遗稿 · The Surveyor's Cabin

**北方森林里一座小屋的书桌上，压着一页调查记录。是你那位书记员的笔迹，写的是你们还没做的事。**
三十年来，林子里的测绘员每年开春寄回一份报告，今年没有来。你是被派来看看的老稽查。一个第一人称的悬疑短篇，在浏览器里打开就能玩。

三天 · 约 20 分钟 · 四个结局 · 中英双语，有配音

[**▶ 在浏览器里打开**](https://fxrcred.github.io/surveyors-cabin/) · [English](README.md) · three.js · 无需构建

<a href="https://fxrcred.github.io/surveyors-cabin/"><img src="docs/social.jpg" width="820" alt="雪夜针叶林里的原木小屋，窗里和门廊亮着灯，上方是标题《无名测绘员的遗稿》"></a>

</div>

## 玩起来是这样

**林子里的三天。** 你是三十年前在他委任状上签字的老稽查，同行的是读过他每一份报告的年轻书记员。
- **第一天**：大门虚掩，门廊灯亮着，炉子冷透了。在屋里找他留下了什么。
- **第二天**：起雾了，林子里有东西等你跟上去。
- **第三天**：走到尽头，做一个选择。
- 找到的东西都记进 **遗稿**（《无名测绘员的遗稿》）：上面是老式英文，下面是中文原文。

**怎么玩。** 第一人称：WASD 走动，鼠标看，点一下细看，E 拿取、上下梯子。手机上点哪儿就走到哪儿，也可以用「房间」。进度存在浏览器里，关掉网页下次还能接着玩。

## 小屋周围的世界

小屋是一个小小的模拟场景，你不看它，它也在走。日光、黄昏和灯火，天气，屋顶积雪，烟囱的烟随风飘；门、灯、炉子、水壶、摇椅都能用。另有天气和时间面板，想看小屋在别的钟点什么样，可以自己调。

<table>
<tr>
<td><img src="docs/snow-night.jpg" alt="雪夜里的小屋，窗里透出灯光"></td>
<td><img src="docs/rain.jpg" alt="下午雨中的小屋"></td>
</tr>
<tr>
<td><img src="docs/parlour.jpg" alt="起居室：穿格子衬衫的老人坐在木沙发上"></td>
<td><img src="docs/loft.jpg" alt="屋顶下的阁楼，有床和摇椅"></td>
</tr>
</table>

电脑和手机都能看（手机上单指转视角，粒子和树会少一些）。页面不请求任何外网：three.js、解码器、字体都在仓库里，国内网络也能正常打开。

## 本地运行

任何静态文件服务器都行，用 Python：

```
git clone https://github.com/FxrcRed/surveyors-cabin.git
cd surveyors-cabin
python -m http.server 8765
```

然后打开 http://127.0.0.1:8765/ 。直接双击 `index.html` 打不开：浏览器不允许从 `file://` 加载 `.glb` 模型。

## 怎么做的

- **小屋**在 Rhino 里建模，家具按真实尺寸（屋内约 3.5 × 3.5 米，一层加一个阁楼），用 Draco 压缩导出成 `cabin.glb`。网页按 Rhino 图层名分组，靠这个认出哪个是门、哪个是灯、哪个是盖子。
- **老人**用的是 Quaternius 的基础人物，在 Blender 里配衣服（用身体网格做）和动作，导出成 `characters/man.glb`。
- **女书记员**穿的是 Quaternius 的服装。看书、写字、爬梯子的姿势是在 Blender 里用脚本按真实家具和梯子尺寸用 IK 摆的，导出成 `characters/woman.glb`。
- **其余全是代码**，都在一个 `index.html` 里（three.js r169，ES 模块，不打包）：天空和太阳、雨雪粒子、积雪和水洼着色器、烟、水、火、镜头飞行和第一人称操控。碰撞和点选用 [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh)。
- **故事**先用中文写成，再译成老式英文，每件能点的东西都有一段。

和 Claude 一起 vibe coding 做的。

## 素材与许可

| | 来源 | 许可 |
|---|---|---|
| 树 | [Quaternius](https://quaternius.com/)，从 [poly.pizza](https://poly.pizza/) 下载 | CC0 |
| 人物和动作 | Quaternius *Universal Base Characters*、*Modular Character Outfits – Fantasy*、*Universal Animation Library* 1 和 2 | CC0 |
| 英文字体 | IM Fell English（Igino Marini） | SIL OFL 1.1 |
| 中文字体 | [汇文明朝体 改进版](https://github.com/bosswnx/huiwenmincho-improved)（子集） | CC0 |
| 音效、背景音乐、小溪 | [OpenGameArt](https://opengameart.org/)，作者和链接见 [sfx/CREDITS.md](sfx/CREDITS.md) | CC0 |
| 地面贴图 | [ambientCG](https://ambientcg.com/) Ground 037，见 [textures/README.md](textures/README.md) | CC0 |
| 配音 | 用 [Chatterbox](https://github.com/resemble-ai/chatterbox)（Resemble AI）AI 合成，音色克隆自 [LibriVox](https://librivox.org/) 上 Peter Yearsley、Ruth Golding 的朗读 | MIT（Chatterbox）；LibriVox 录音为公有领域 |
| 库 | [three.js](https://threejs.org/)、[three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh)、[Draco](https://github.com/google/draco) | MIT、MIT、Apache 2.0 |

[MIT 许可](LICENSE) 限于 `index.html` 中的源代码。小屋模型、故事和截图 © Fxrc，保留所有权利，转载或使用请先联系。

</details>
