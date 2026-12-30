# 《弹射防线》2.0 正式发布冒烟测试（V2_SMOKE_TEST）

日期：2026-12-30
阶段：G5 T1/T6
测试环境：
- Cocos Creator 3.8.8（Windows 11，Node v24.16.0）
- Cocos 预览服务 `http://127.0.0.1:7456/`（Chromium/Edge，视口 1100×760，deviceScaleFactor 1）
- 微信小游戏构建产物：`build/wechatgame/`（configPath=`temp/build-wechat-landscape.json`）
- 微信开发者工具：本机已安装 `D:\微信web开发者工具`；CLI 需以 `--enable-service-port` 启动工具后可用（已实测 CLI 连通），但工具当前**未登录**，`cli.bat open` 返回 `不存在此 AppID (code 10)`，**开发者工具导入/预览：未验证**

## 1. 微信构建产物检查（T1）

| 项 | 步骤 | 预期 | 实际 | 结果 |
|---|---|---|---|---|
| 构建命令 | `CocosCreator.exe --project <项目> --build "configPath=temp/build-wechat-landscape.json"` | 退出码 36（`BuildExitCode.BUILD_SUCCESS`），日志 0 warn / 0 error | 退出码 36；Cocos 3.8.8 源码枚举 `BuildExitCode = {PARAM_ERROR:32, BUILD_FAILED:34, BUILD_SUCCESS:36, BUILD_BUSY:37, UNKNOWN_ERROR:50}`，36 为构建成功；日志 `warn=0 error=0` | 通过 |
| 横屏 | 检查 `build/wechatgame/game.json` | `deviceOrientation: landscape` | `"deviceOrientation": "landscape"` | 通过 |
| 场景列表 | 检查 `build/wechatgame/assets/main/config.json` 与 `src/settings.json` | 5 场景（Main/V2Battle/V2LevelSelect/V2Main/V2Playtest） | `config.json` 含 5 场景；`launchScene=db://assets/scenes/Main.scene` | 通过 |
| 启动场景 | `settings.json` | 从 Main 进入 | `db://assets/scenes/Main.scene` | 通过 |
| 资源分包 | 检查 `game.json subpackages`、`subpackages/resources/config.json` | resources 作为子包，主包 ≤ 4MB | `subpackages: [{name:"resources",root:"subpackages/resources/"}]`；主包 1,658,902 字节（1.582MB）；分包 14.55MB；总包 16.13MB | 通过 |
| 引擎分包 | `game.json plugins.cocos` | 引擎插件化（separateEngine） | `plugins.cocos = {version:"3.8.8", provider:"wx0446ba2621dda60a"}`；cocos-js 0.43MB | 通过 |
| 模块裁剪 | `settings/v2/packages/engine.json` includeModules | 裁剪未使用的 3D/物理/骨骼/视频等 | cocos-js 从 3.54MB 降至 0.43MB；预览与真实战斗正常 | 通过 |
| 资源完整性 | 比对 `subpackages/resources/config.json` 与文件数 | 442 路径 / 444 文件（含 config 等） | `uuids=443 paths=442`，资源文件 444 | 通过 |
| AppID | `build/wechatgame/project.config.json` | `wx6ac3f5090a6b99c5`，`compileType: "game"` | 一致 | 通过 |
| 广告位配置 | 扫描构建产物 `*.js/*.json` | 不含测试广告位 ID | `adunit-` 命中 0；`adunit-test`/`adunit-override` 命中 0 | 通过 |
| 生产广告默认值 | 检查构建产物 `assets/main/index.js` 中 `createProductionAdAdapter` | 默认走生产适配器，不是 Mock 成功 | 存在 `createProductionAdAdapter` / `createUnavailableAdAdapter`；`createStubAdAdapter` 仅导出未被默认引用 | 通过 |
| 微信开发者工具导入 | `微信开发者工具.exe --enable-service-port` 启动后执行 `cli.bat open --project build/wechatgame` | 开发者工具正常打开 | CLI 服务端口已开启（`IDE server has started, listening on http://127.0.0.1:28457`），但工具未登录，`open` 返回 `不存在此 AppID (code 10)`（需登录有该 AppID 权限的微信账号）；导入/预览仍未完成 | 未验证 |

## 2. Cocos 真实预览冒烟（T1/T2/T4/T5）

执行：`python temp/cocos_g5_probe.py`（真实 Cocos 预览，非浏览器原型环境）

| # | 项 | 预期 | 实际 | 结果 |
|---|---|---|---|---|
| 1 | Main 场景加载 | Main 正常，v1 存档可读 | `v1 gold=4321` | 通过 |
| 2 | Main→V2Main | 点击「全新版本 2.0」进入 V2Main | 进入成功，因背景 Splash 节点是不裁切的 cover 图排除后越界 0 | 通过 |
| 3 | V2Main→V2LevelSelect | 进入关卡选择，六关展示完整 | 进入成功，越界 0 | 通过 |
| 4-9 | level-01～level-06 进入战斗并开始第 1 波 | 每关 levelId 正确、V2BattleRoot=1、可招募/部署/开始 RUNNING | 6/6 通过；每关 `state=RUNNING deployed=1 oob=0` | 通过 |
| 10 | V2LevelSelect 视口 1280×720 | 无越界 | oob=0 | 通过 |
| 11 | V2LevelSelect 视口 2340×1080（19.5:9） | 无越界 | oob=0 | 通过 |
| 12 | V2LevelSelect 视口 1024×768（4:3） | 无越界 | oob=0 | 通过 |
| 13 | 非微信环境默认广告适配器 | `gold_double`/`revive` 均不成功（`not_available`/`unavailable`） | `r1/r2 ok=false status=not_available reason=unavailable` | 通过 |
| 14 | 退出战斗回 V2Main 无残留 | Canvas 子节点含 V2MainRoot 且无 V2BattleRoot | `['Camera','V2MainRoot']` | 通过 |
| 15 | 控制台零错误 | 0 error | 0 | 通过 |

截图证据：`docs/release/evidence/g5-v2main.png`、`g5-v2levelselect.png`、`g5-battle-level01.png`

## 3. 脚本冒烟步骤（人工可复现）

1. 启动 Cocos Creator 打开项目，等待预览服务 `http://127.0.0.1:7456/` 就绪。
2. 浏览器打开 `http://127.0.0.1:7456/?scene=950ff0bc-597e-486e-991f-dc72f6bc501a`。
3. 点击「全新版本 2.0」→ V2 主菜单 → 「关卡选择」→ 选中关卡 → 「开始挑战」→ 进入 V2Battle。
4. 招募、部署、开始波次，直到结算；返回关卡选择。
5. 检查控制台无错误；切换浏览器窗口宽高比（16:9 / 19.5:9 / 4:3）检查 UI 不越界。

## 4. 未验证项（不得计为通过）

- 微信开发者工具导入/预览：未验证（需人工开启工具安全设置中的服务端口后执行 `cli.bat open --project <build/wechatgame>`）。
- 真机 Android/iPhone 运行：未验证（无真机与正式广告位 ID）。
- 真机广告播放：未验证（无正式广告位 ID；代码路径已通过模拟 wx 单元测试覆盖）。
