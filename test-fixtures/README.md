# 河东残鼎 v0.1.4.5 攻防测试存档

这些是单人测试局的存档。`manifest.json` 记录建局种子、读档后使用的复跑种子、关键地块、起始日期和文件 SHA-256。每组对照用存档副本和相同复跑种子。以存档日作为第 0 天记录军令。

| 存档 | 适用场景 |
| --- | --- |
| `rui-t3-before-hire.json` | 河西真发育 T3，第 4052 日，雇骑尚未出发。目标固定为 `town_rui`，此局城名仍为芮城，实际在梁国手中。 |
| `zhou-coalition-before-dispatch.json` | 压力局第 72 日，玩家已夺轵关东麓，七国讨伐尚未出发。 |
| `north-frontier-day1.json` | 北原近边，T1 开局第 1 日，地格 168。 |
| `dongshan-frontier-day1.json` | 东山边地，T1 开局第 1 日，地格 2716。 |
| `hexi-frontier-day1.json` | 河西犬戎边地，T1 开局第 1 日，地格 1517。 |

从 v0.1.4.5 工程根目录运行 `node test-fixtures/verify-attack-defense-fixtures.cjs`。脚本核对存档和校验和，用相同种子加载并推进两次，对照芮城的原版掠袭、轵关的原版出兵和三个边地的起步状态。360 日攻防对照及新增机制断言按 dev1 验收计划执行。这个脚本锁定的是 v0.1.4.5 的基线结果。
