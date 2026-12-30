# 《弹射防线》2.0 F2 阶段 Cocos 真实引擎验证报告

日期：2026-12-30
范围：Cocos Creator 3.8.8 真实预览中的核心战斗闭环、失败结算、场景生命周期验证。
性质：只读验证 + 自动化脚本驱动，未修改任何业务代码、数值、场景或资源。

> 说明：本报告中的 Cocos 验收由真实引擎预览环境结合 Playwright 自动化操作完成，**不代表真人操作体验或微信真机兼容性已经通过**。

---

## 1. 结论摘要

| 验证项 | 结果 | 证据 |
| --- | --- | --- |
| 核心战斗闭环（招募→部署→合成→补招→五波→胜利→重开） | **通过** | [见 2.1](#21-核心战斗闭环) |
| 失败结算（生命归零→失败浮层→禁止操作→重开） | **通过** | [见 2.2](#22-失败结算) |
| 场景退出/重新进入生命周期 | **通过** | [见 2.3](#23-场景退出重新进入生命周期) |
| 输入问题（合成后刷新/开始波次无响应） | **关闭：当前环境无法复现，根因未最终确认** | [见 3](#3-输入问题关闭记录) |
| 真人操作验收 | 未完成 | 需用户实际鼠标/触摸操作 |
| 微信真机验证 | 未完成 | 需微信开发者工具/真机 |

F2 核心玩法准入条件：**通过**。
F 阶段整体验收：**待收尾**（真人操作验收待完成）。
Browser Prototype：**阶段性通过，已冻结**（不再新增功能，仅修阻断性缺陷）。

---

## 2. 验证详情

验证环境：Cocos Creator 3.8.8 预览 `http://127.0.0.1:7456/?scene=0915bdfb-142e-433f-9a03-8eb1e9cfb3bd&debug=1`；
Edge 1440×900 独立窗口；Playwright 按节点 screen 坐标真实 mouse click；`?debug=1` 开启 `[V2INPUT]` 诊断日志。

> 注：验证前 Cocos 编辑器预览构建曾卡在 15%，已重启 Cocos Creator 编辑器，重启后预览加载了最新脚本。

### 2.1 核心战斗闭环

| 步骤 | 结果 |
| --- | --- |
| 招募重炮 Lv1 | 能量 120→90；[V2INPUT] TOUCH_START → BUTTON_CALLBACK → TOUCH_END 完整 |
| 部署 slot-1 | 炮塔显示重炮 Lv1，deployedCount=1，canStartNextWave=true |
| 刷新选项 | TOUCH_START/BUTTON_CALLBACK/TOUCH_END 触发，重新生成 3 个选项 |
| 再招募重炮并部署 slot-2 | 能量 90→60，deployedCount=2 |
| 点击 slot-1 + slot-2 | 出现合成确认（重炮 Lv1→Lv2，费用 10，释放一个槽位） |
| 确认合成 | 能量 60→50，slot-1=重炮 Lv2，slot-2 释放为空，消息“合成成功：重炮 Lv2，释放一个部署位。” |
| 合成后刷新→招募连射→部署 slot-2 | 能量 50→30，deployedCount=2（Heavy Lv2 + Rapid Lv1） |
| 开始第 1 波 | 合成后 StartWave 按钮 enabled=true；点击后 TOUCH_START/BUTTON_CALLBACK(result:true)/TOUCH_END 均触发，phase ready→running |
| 第 1 波 | 清空，击杀 6，漏怪 0，生命 5/5，能量 +30 → 60 |
| 第 2 波 | 清空，击杀 14，漏怪 0，能量 90 |
| 第 3 波 | 清空，击杀 23，漏怪 0，能量 120 |
| 第 4 波 | 清空，击杀 34，漏怪 0，能量 150 |
| 第 5 波 | 清空，击杀 43，漏怪 0，生命 5/5，能量 150，phase=won，消息“全部原型波次完成，战斗胜利。” |
| 结算后限制 | canRefreshOffers=false（reason=ended），canStartNextWave=false |
| 点击 Restart | phase=ready，waveIndex=0，energy=120，lives=5，deployedCount=0 |
| 渲染/控制台 | Canvas 正常渲染（HUD、面板、按钮、路径、敌人可见）；控制台 error 0 条 |

### 2.2 失败结算

只部署 1 座连射 Lv1，开始第 1 波（6 个 normal）：

- 生命 5→0（漏怪 5，击杀 1），`phase=lost`，消息“防线被突破，战斗失败于第 1 波。”
- ResultPanel 可见，文本：`失败\n到达第 1 波，漏怪 5`
- `canStartNextWave=false`；失败后再次点击 StartWave：phase 保持 `lost`
- 点击 Restart：phase=ready、waveIndex=0、energy=120、lives=5、deployedCount=0

### 2.3 场景退出/重新进入生命周期

通过 `cc.director.loadScene('V2Playtest')` 连续重载场景 3 次：

| 检查项 | 初始 | reload 1 | reload 2 | reload 3 |
| --- | --- | --- | --- | --- |
| scene | V2Playtest | V2Playtest | V2Playtest | V2Playtest |
| V2PlaytestRoot 数量 | 1 | 1 | 1 | 1 |
| Canvas 子节点 | Camera, V2PlaytestRoot | 同左 | 同左 | 同左 |
| Bootstrap 存在 / View 存在 | true / true | true / true | true / true | true / true |
| phase / waveIndex | ready / 0 | ready / 0 | ready / 0 | ready / 0 |
| energy | 120 | 120 | 120 | 120 |
| lives | 5 | 5 | 5 | 5 |
| deployedCount | 0 | 0 | 0 | 0 |
| offers 数 | 3 | 3 | 3 | 3 |

每次重载后重新操作：招募→部署 slot-2，能量 120→90，deployedCount=1，正常工作。
已验证连续三次场景重载后，场景节点数量、控制器状态、事件订阅及基本操作正常。**未进行长时间运行和内存泄漏专项测试。**

源码层面：`V2PlaytestController` 在 EventBus 上的订阅保存到 `unsubscribers`，`destroy()` 时全部 unsubscribe；`V2PlaytestView.destroy()` 调用 `controller.destroy()` 和 `root.destroy()`；`BattleSimulation`/`battle` 目录内无 `setInterval`/`setTimeout`/`schedule()`。

---

## 3. 输入问题关闭记录

**问题**：合成后刷新/开始波次按钮在自动化输入下无响应。

**最终状态**：关闭（当前环境无法复现，根因未最终确认）

**排查结论**：

1. Cocos Creator 3.8.8 最新预览环境中（重启编辑器、加载最新脚本后）无法复现；
2. 完整输入事件链 `TOUCH_START → BUTTON_CALLBACK → TOUCH_END` 在招募、部署、刷新、合成确认、开始波次上均正常；
3. 合成后 `RefreshOffers` 与 `StartWave` 的 `inHier=true / enabled=true`，点击 `StartWave` 成功使 phase ready→running；
4. 完整五波战斗闭环通过；
5. 此前尝试的 `uiWidgets.createButton` 节点结构变更（Graphics/Label 移入 visual 子节点）已回退，未带入主线。

**可能原因**：此前编辑器预览构建未更新（chunk 为旧版本），或自动化点击坐标/窗口状态/输入事件合成存在问题。**未能证实原始故障的唯一根因。** 若后续再次出现，重新开启排查。

**保留的诊断能力**：`V2PlaytestView` 保留可开关的 `[V2INPUT]` 日志（URL `?debug=1` 或 `localStorage['v2_input_debug']='1'` 开启，默认关闭）。仅用于排查，不改变正常玩法。

---

## 4. 未验证项

- **真人操作验收**：需用户实际点击完整操作一局（招募、部署、合成、补招、战斗、结算、重开），观察点击命中、按钮反馈、合成确认、操作流畅度。
- **微信真机验证**：触摸事件、横屏适配、资源加载、帧率、内存、平台兼容性尚未在微信开发者工具/真机验证。
- **F 阶段全部验收**：在真人操作验收完成前不宣称全部通过。
