# 河东残鼎回归测试

在开发工程根目录使用 Node.js 18 或更新版本运行。

| 命令 | 覆盖范围 |
| --- | --- |
| `node test-regression.js` | 基本检查。覆盖历史战役、侧栏、附庸战事、都城与市场和小地图斥候规则。 |
| `node test-regression.js list` | 显示功能标签及对应脚本和用例。 |
| `node test-regression.js patrol saves` | 组合运行巡卫和存档回归。重合的脚本与用例只执行一次。 |
| `node test-regression.js recon archery` | 运行斥候规则、相关人口逻辑和弓箭固定场景。 |
| `node test-regression.js recon-world archery-balance` | 运行实地图斥候探索和完整的 32 种子弓箭战斗矩阵。 |
| `node test-regression.js desktop performance` | 分别执行桌面存档和洪峰性能，两项均独立运行。 |
| `node test-regression.js full` | 运行根目录全部 `verify_*.js`。桌面和洪峰性能安排在其他任务之后单独执行。 |

基础检查采用当前 V9.6 的都城城模和市场回归。默认用两个独立 Node.js 进程跑普通任务。可用 `--jobs=1` 顺序复查。入口显示每个任务的耗时，任一任务失败时继续执行剩余任务，最终返回非零退出码并展示失败日志。

日常执行基本检查及受改动影响的功能组。涉及仿真、战斗等共享逻辑的变更可以组合多个组。实地图探索和弓箭矩阵在相应机制调整时运行，也包含在发布前的完整回归中。

仍可单独运行原脚本。部分综合脚本支持重复指定 `--case`，例如 `node verify_v71.js --case=town-patrol --case=patrol-in-combat`。需要查看完整弓箭数据时运行 `node verify_v91_archer_skirmish.js --case=matrix --json`。

新增脚本沿用 `verify_*.js` 命名即可进入完整回归。修改已有规则时，优先在 `regression/catalog.js` 标注的功能组内增加用例。洪峰性能应在机器空闲时单独观察数值，沿用现有 80 毫秒门槛。

公开仓库的完整回归检查随仓库发布的游戏资源和玩法。原始地图制图报告、两张展示图和早期地图基准的验收放在工程包。已有这些源文件时，可直接为 verify_v74.js、verify_v90_true_geography.js 和 verify_v92_zhou_hexi_quanrong.js 加 --source-artifacts 执行相应检查。
