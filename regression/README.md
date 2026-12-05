# 河东残鼎回归测试

在开发工程根目录使用 Node.js 18 或更新版本运行。

| 命令 | 覆盖范围 |
| --- | --- |
| `node test-regression.js` | 日常快测。覆盖移动动画、附庸战事、宣称冷却、驻防、斥候、游牧兵额、掠令目标、援军与坏档。 |
| `node test-regression.js list` | 显示功能标签及对应脚本和用例。 |
| `node test-regression.js patrol saves` | 组合运行巡卫和存档回归。重合的脚本与用例只执行一次。 |
| `node test-regression.js recon archery` | 运行斥候规则、相关人口逻辑和弓箭固定场景。 |
| `node test-regression.js recon-world archery-balance` | 运行实地图斥候探索和完整的 32 种子弓箭战斗矩阵。 |
| `node test-regression.js nomad` | 运行王庭会师与攻城、部落迁徙、被掳户口和诸侯讨伐的完整场景。 |
| `node test-regression.js migration` | 运行流民结匪、救济、营寨生命周期和定居短场景。 |
| `node test-regression.js migration-long` | 运行多种子的 12 年观战和沙盘遥测。 |
| `node test-regression.js browser desktop performance` | 依次验证真实浏览器按键、桌面自检及跨重启存档、洪峰性能。 |
| `node test-regression.js companion` | 陪玩固定剧本、沙盘、外部桥接、侦察和工程、真实库存交易。 |
| `node test-regression.js companion-browser` | 单独跑沙盘陪玩的真实浏览器端到端。 |
| `node test-regression.js territory` | 领地圈层及 300 上限：在途占位、存读档、立村和腾位。 |
| `node test-regression.js full` | 发版全验。运行根目录 `verify_*.js` 与 `verify_*.cjs`，包括历史战役、长局、浏览器及桌面。 |

默认用两个独立 Node.js 进程跑普通任务。可用 `--jobs=1` 顺序复查。入口显示每个任务的耗时，任一任务失败时继续执行剩余任务，最终返回非零退出码并展示失败日志。

日常执行快测及受改动影响的功能组。历史战役完整流程仍可用 `warfare` 或 `saves` 单独运行。浏览器检查需要具有内置 `WebSocket` 的 Node.js 22 或更新版本、可本地启动的桌面端，以及 Chrome 或 Edge。自定义浏览器路径可设置 `HEDONG_CHROME_PATH`。地图专项读取开发工程的 `output_v9` 与 `base_hedong_v6`，历史战役读取验收存档 `saves/acceptance_658bce_yuban.json`。

仍可单独运行原脚本。部分综合脚本支持重复指定 `--case`，例如 `node verify_v71.js --case=town-patrol --case=patrol-in-combat`。需要查看完整弓箭数据时运行 `node verify_v91_archer_skirmish.js --case=matrix --json`。

新增脚本沿用 `verify_*.js` 或 `verify_*.cjs` 命名即可进入完整回归。修改已有规则时，优先在 `regression/catalog.js` 标注的功能组内增加用例。合并测试时保留独有断言，并同步修改功能组。七日落草及中途读档由 `verify_v90_roaming_bandits.js` 保留，救济复位、洪水停计和撤营各走原有独立场景。征兵及巡防人数曲线由 `verify_levy_pool_v98.js` 统一检查。洪峰性能应在机器空闲时单独观察数值，沿用现有 80 毫秒门槛。

旧 150 上限脚本保留在 `regression/archive/` 供追溯，不从当前项目直接执行；现行边界用例请用 `territory`。

## 外部陪玩连接状态验收

- 打开「AI 陪玩」，未收到当前局的在线信号时显示「尚未接入」，并保留「备用方式：手动 JSON」。轮次单独显示，非阻塞轮不写「时钟已暂停」。
- 本机 HTTP 客户端持续监听当前局时，每 15 秒向已有本机桥的 `POST /api/bridge/presence` 上报一次状态。服务端仍仅监听回环地址。示例（时间填写发送时的 UTC ISO 8601 值）：

  ```json
  {"protocol":"hedong_external_bridge_v1","sessionId":"<当前局号>","method":"local_http","active":true,"seenAt":"2026-12-05T13:00:00.000Z"}
  ```

- 玩家打开面板后每 3 秒读取信号。同一局的信号连续 45 秒未更新，面板显示「连接已中断」；同局恢复监听后自动恢复「已连接」。正常退出可发送 `active:false`，不要让独立定时器在客户端停止监听后继续假报在线。
- 换局后旧信号无效。旧版客户端不发送信号时仍可正常提交指令，只是不显示「已连接」。信号不创建回合、不暂停时钟、不提交指令。
- 运行 `node verify_external_bridge.js` 验证空状态、换局过滤、连接、超时和主动断开，以及既有陪玩回合协议。
