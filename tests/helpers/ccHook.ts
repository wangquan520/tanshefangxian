/**
 * ccHook —— Node 测试中把 `require('cc')` 重定向到 tests/mocks/ccMock.ts 的钩子
 *
 * 原理：测试编译产物（tsconfig.test.json，module=CommonJS）位于 .test-build/tests/...；
 * 业务组件编译后执行 `require("cc")`，用 `Module._resolveFilename` 拦截模块名 `'cc'`，
 * 改为返回 mock 文件的绝对路径。这样：
 *  - 不需要在 tsconfig 中配置 paths，不影响 `types/cc.d.ts` 的类型声明与 typecheck；
 *  - 不需要在 assets/ 中放任何 mock 文件；
 *  - 必须在 require 任何依赖 'cc' 的业务模块之前调用 `installCcMock()`（测试文件顶层先 import 本文件）。
 *
 * 测试文件顶部写法：
 *   import { installCcMock } from './helpers/ccHook';
 *   installCcMock();
 *   // 之后才能动态 require/import 业务模块：
 *   const { GameManager } = require('../assets/scripts/core/GameManager') as typeof import('../assets/scripts/core/GameManager');
 */

import * as path from 'node:path';
import { createRequire } from 'node:module';

/** 是否已经安装过 hook（幂等） */
let installed = false;

/**
 * 取 Node 的 Module 构造函数（CommonJS 下 `module` 导出即 Module 本身）。
 * 注意：不能用 `import * as nodeModule from 'node:module'`——TS 的 __importStar 会把属性复制成只读 getter，
 * 导致无法覆盖 `_resolveFilename`；改用 createRequire 拿到真实的 CJS `module` 对象。
 */
function getModuleCtor(): any {
    const nodeRequire = createRequire(__filename);
    const mod: any = nodeRequire('module');
    return mod && typeof mod._resolveFilename === 'function' ? mod : mod?.default;
}

/**
 * 安装 'cc' → tests/mocks/ccMock 的解析劫持（幂等）。
 * @returns mock 模块的绝对路径
 */
export function installCcMock(): string {
    // 编译产物位置：.test-build/tests/helpers/ccHook.js → mock 在 ../mocks/ccMock.js
    const mockPath = path.resolve(__dirname, '../mocks/ccMock.js');
    if (installed) {
        return mockPath;
    }
    installed = true;
    const ModuleCtor = getModuleCtor();
    if (!ModuleCtor || typeof ModuleCtor._resolveFilename !== 'function') {
        throw new Error('[ccHook] 无法获取 Module._resolveFilename，当前 Node 环境不支持 CJS 解析劫持');
    }
    const original = ModuleCtor._resolveFilename;
    ModuleCtor._resolveFilename = function patchedResolveFilename(
        request: string,
        parent: any,
        isMain: boolean,
        options: any,
    ): string {
        if (request === 'cc') {
            return mockPath;
        }
        return original.call(this, request, parent, isMain, options);
    };
    return mockPath;
}

/** 是否已安装 */
export function isCcMockInstalled(): boolean {
    return installed;
}
