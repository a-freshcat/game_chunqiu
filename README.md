# 河东残鼎 · v0.1.5.2

以春秋时期河东与晋地为背景的单人大战略游戏。开局踏勘立社，经营聚落、拓展道路与水利，参与诸侯外交、战争和历史战役。

## 下载正式版

- [GitHub Release v0.1.5.2](https://github.com/a-freshcat/game_chunqiu/releases/tag/v0.1.5.2) · [双端游玩包](https://github.com/a-freshcat/game_chunqiu/releases/download/v0.1.5.2/hedong-v0.1.5.2-play.zip) · [工程与验收包](https://github.com/a-freshcat/game_chunqiu/releases/download/v0.1.5.2/hedong-v0.1.5.2-engineering.zip)
- 工程与验收包用于开发和测试；游玩请下载双端游玩包。

## v0.1.5.2 更新

- **主城告急与紧急动员**：确认敌军主力来攻后，守方召回部队并分批征召。只有已到位的部队才计入守军。
- **全军突击**：改为每方每场战斗限用一次、只持续一回合的命令，受士气和前排兵力限制，突击时前排承伤增加。
- [完整更新说明](https://github.com/a-freshcat/game_chunqiu/releases/tag/v0.1.5.2)

## 开始游玩

- Windows 桌面端。完整解压后运行 **河东残鼎_桌面端.exe**。
- 网页端。在解压后的目录（包含 `mvp_web/`）运行 `python -m http.server 8000 --bind 127.0.0.1`，浏览器打开 [游戏入口](http://127.0.0.1:8000/mvp_web/)。

普通单人存档沿用原有存档槽。战争簿记录战斗、战果、历史战役和议和。

## 开发

- `mvp_web/` 包含游戏逻辑、界面和运行资源。
- `HedongDesktop.cs` 是 Windows 启动器和本地存档服务。
- 安装 Node.js 后运行 `node test-regression.js quick` 做快速回归，运行 `node run_regression.js` 检查现役发布套件。参见[功能标签和使用说明](regression/README.md)。
