# 河东残鼎 · v0.1.4.1

以春秋时期河东与晋地为背景的单人大战略游戏。开局踏勘立社，经营聚落、拓展道路与水利，参与诸侯外交、战争和历史战役。

## 开始游玩

- Windows 桌面端。完整解压后运行 **河东残鼎_桌面端.exe**。
- 网页端。在项目目录运行 `python -m http.server 8000 --bind 127.0.0.1`，浏览器打开 [游戏入口](http://127.0.0.1:8000/mvp_web/)。

普通单人存档沿用原有存档槽。战争簿记录战斗、战果、历史战役和议和。

## 开发

- `mvp_web/` 包含游戏逻辑、界面和运行资源。
- `HedongDesktop.cs` 是 Windows 启动器和本地存档服务。
- 安装 Node.js 后运行 `node test-regression.js quick` 做快速回归，运行 `node run_regression.js` 检查现役发布套件。参见[功能标签和使用说明](regression/README.md)。
