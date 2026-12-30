# 《弹射防线》2.0 存档专项验收记录（V2_SAVE_ACCEPTANCE）

日期：2026-12-30
阶段：G5 T3
实现文件：`assets/scripts/v2/adapters/V2SaveAdapter.ts`、`assets/scripts/v2/config/V2SaveSchema.ts`、`assets/scripts/v2/progression/V2Progression.ts`、`assets/scripts/v2/battle/V2BattleSettlement.ts`
自动化测试：`tests/v2/V2G5SaveAndLifecycle.test.ts`、`tests/v2/V2G4Rewards.test.ts`、`tests/v2/V2SaveAdapter.test.ts`、`tests/v2/V2AppContext.test.ts`

## 1. 测试环境

- Node v24.16.0，内存存储 `createMemoryStorage`（模拟 localStorage/wx storage）
- Cocos Creator 3.8.8 真实预览 + 浏览器 localStorage（真实预览回归中验证 `tance_save_v2` 持久化与 `tance_save_v1` 不变）
- 真机微信存储：未验证

## 2. 验收表

| 项 | 测试环境 | 步骤 | 预期 | 实际 | 结果 |
|---|---|---|---|---|---|
| 首次启动创建新存档 | Node 单元测试 | 空存储创建 `V2AppRuntime` | 默认存档（unlockedLevel=1、coins=0、空星级） | `createDefaultV2Save()` 一致 | 通过 |
| 通关后退出重新启动 | Node 单元测试 | 通关 level-01 3 星 + 领首通 → 重置单例同存储重建 | 金币/星级/解锁保持 | coins=140、stars=3、unlocked=2 | 通过 |
| 退出重进（真实预览） | Cocos 预览 | 六关通关后重载 Main → V2Main → V2LevelSelect | `tance_save_v2` 序列化一致 | `save_before === save_after`（626 字节） | 通过（预览） |
| 首通奖励不重复 | Node | 同一关重复 `settleBattleResult` | 仅首次发首通 100 | 第 1 次 190，第 2 次 40，重启后 40 | 通过 |
| 三星奖励不重复 | Node（V2G4Rewards） | 先 2 星后 3 星再 3 星 | 仅首次 3 星发 30 | 第 1 次无，第 2 次 +40（level-02 三星 40），第 3 次 0 | 通过 |
| Boss 首杀奖励不重复 | Node（V2G4Rewards） | 三次通关含 Boss | 仅首次发 Boss 首杀 | 第 1 次 0（未击败），第 2 次 +30，第 3 次 0 | 通过 |
| 旧 V2 存档读取（缺 G4 字段） | Node 单元测试 | 读取无 `bossFirstKillClaimed`/`threeStarBonusClaimed` 的旧 JSON | 正常读取并补齐空数组 | 旧存档 coins=77、unlocked=3 保留；新字段补 `[]` | 通过 |
| 存档字段缺失兼容 | Node 单元测试 | 缺 `upgrades.baseHealth`、`statistics.totalLosses`、`settings.volume` 等 | 缺失字段回退默认值 | upgrades 补齐；statistics 补齐；volume=1 | 通过 |
| 存档损坏读取失败 | Node 单元测试 | 写入 `{broken`、JSON 非对象、`getItem` 抛错 | 回退默认值不抛异常 | `sanitizeV2Save` 返回默认；读取抛错回退默认 | 通过 |
| 写入失败不重复奖励 | Node 单元测试 | 写入时 `setItem` 抛错后结算 | `saved=false`、rewardCoins=0、金币/星级/领取标记回滚 | 断言全部通过；恢复写入后再次结算正常 190 | 通过 |
| v1 存档完全不受影响 | Node 单元测试 + 真实预览 | 预置 `tance_save_v1`，执行 v2 通关/领奖/写存档 | v1 原始字符串不变 | `storage.getItem(SAVE_KEY)` 与预览中 `v1_before === v1_after` | 通过 |
| 数据污染/越界裁剪 | Node（V2SaveAdapter） | 写入 `unlockedLevel:99`、星级 5、升级 9/-3、金币 12.9 | 裁剪到合法范围 | unlocked=6，星级仅 1..3，升级 0..5，金币 12 | 通过 |
| 真机 wx storage 读写 | 真机 | 微信 `setStorageSync/getStorageSync` | 持久化正常 | 无真机 | 未验证 |

## 3. 关键实现说明

- v2 独立存储 key：`tance_save_v2`；v1 为 `tance_save_v1`，两者完全隔离。
- `sanitizeV2Save` 对损坏/非法数据回退默认值，对越界数值 clamp。
- `V2Progression.completeLevel / claimFirstClearReward / claimThreeStarBonus / claimBossFirstKillReward / addCoinsForReward` 均在持久化失败时回滚内存状态并返回失败。
- 存档结构新增 G4 字段 `bossFirstKillClaimed`、`threeStarBonusClaimed`（可选，向后兼容旧存档）。

## 4. 结论

本地（Node 单元测试 + Cocos 真实预览）存档专项全部通过，未发现金币重复、进度丢失、存档污染或 v1 数据变化。真机微信存储读写：**未验证**。
