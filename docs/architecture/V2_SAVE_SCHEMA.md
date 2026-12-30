# 《弹射防线》2.0 v2 存档结构（G0）

日期：2026-12-30

## 1. 存储隔离

| 存档 | key | 拥有者 | 说明 |
| --- | --- | --- | --- |
| v1 | `tance_save_v1` | `assets/scripts/progression/SaveManager.ts` | 不改结构、不改 key |
| v2 | `tance_save_v2` | `assets/scripts/v2/config/V2SaveSchema.ts` + `assets/scripts/v2/adapters/V2SaveAdapter.ts` | 独立存储 |

`V2SaveAdapter` 只读写 `tance_save_v2`，不会触碰 `tance_save_v1`（已由 `tests/v2G0Contract.test.ts` 验证）。
两者共享底层的 `StorageLike` 接口（localStorage / 微信 storage 包装）。

## 2. V2SaveData（version = 1）

```ts
interface V2SaveData {
    version: number;                    // V2_SAVE_VERSION = 1
    unlockedLevel: number;              // 1..6；第 1 关始终解锁
    levelStars: Record<string, number>; // levelId → 1..3（未通关不写）
    totalCoins: number;                 // v2 独立金币
    upgrades: {
        startingEnergy: number;         // 0..5
        towerDamage: number;            // 0..5
        baseHealth: number;             // 0..5
    };
    firstClearClaimed: string[];        // 已领取首通奖励的关卡 id
    settings: {
        sound: boolean;
        vibrate: boolean;
        muted: boolean;
        volume: number;                 // 0..1
    };
    tutorialDone: boolean;
    statistics: {
        totalWins: number;
        totalLosses: number;
        totalBossKills: number;
    };
}
```

## 3. 校验与回退

`sanitizeV2Save(raw)`：

- 非对象 / null / 数组 / 基本类型 → 返回默认存档；
- 数值字段统一裁剪：`unlockedLevel` 1..6、升级 0..5、星级仅接受 1/2/3、金币/统计非负整数；
- `firstClearClaimed` 去重、仅保留字符串；
- `settings.volume` 裁剪 0..1；非法布尔值回退默认；
- 任何异常都不抛出。

## 4. 适配器 API

`V2SaveAdapter`：

- `load()` / `getData()` / `save()` / `reset()`
- `addCoins(n)` / `spendCoins(n)`
- `setLevelStars(levelId, stars)`（只升不降）/ `getLevelStars(levelId)`
- `unlockLevel(order)`（只增不减）
- `markFirstClearClaimed(levelId)` → `boolean`（首次返回 true）
- `recordWin()` / `recordLoss()` / `recordBossKill()`
- `getVersion()`

## 5. 未来迁移

`V2SaveAdapter.getVersion()` 返回当前存档版本；`sanitizeV2Save` 中按版本号做字段补齐/迁移。当前只有 version 1。
