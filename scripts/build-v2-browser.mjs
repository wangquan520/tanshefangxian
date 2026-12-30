/**
 * F 阶段隔离浏览器原型构建脚本。
 *
 * 将 assets/scripts 编译为无类型检查的 ESM，并给相对导入补 .js 后缀，
 * 供 browser-prototype/index.html 直接通过静态服务器加载。
 * 不打包、不修改源码、不接入 Cocos 正式入口。
 */

import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const root = process.cwd();
const outDir = path.join(root, 'browser-dist');
fs.rmSync(outDir, { recursive: true, force: true });

const configFile = ts.readConfigFile(path.join(root, 'tsconfig.json'), ts.sys.readFile);
if (configFile.error) {
    console.error(ts.flattenDiagnosticMessageText(configFile.error.messageText, '\n'));
    process.exit(1);
}

const parsed = ts.parseJsonConfigFileContent(
    configFile.config,
    ts.sys,
    root,
    {
        noEmit: false,
        outDir,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        declaration: false,
        sourceMap: false,
        types: [],
    },
    path.join(root, 'tsconfig.json'),
);

// 浏览器入口只编译控制器依赖图；Cocos 视图依赖 'cc'，不进入静态浏览器构建。
const entryFiles = parsed.fileNames.filter((fileName) => {
    const normalized = fileName.replaceAll('\\', '/');
    return normalized.endsWith('/assets/scripts/v2playtest/V2PlaytestController.ts')
        || normalized.endsWith('/assets/scripts/v2playtest/V2PlaytestEconomy.ts');
});

const program = ts.createProgram({
    rootNames: entryFiles,
    options: {
        ...parsed.options,
        noEmitOnError: false,
        types: [],
    },
});

const emitResult = program.emit();
if (emitResult.emitSkipped) {
    const diagnostics = ts.getPreEmitDiagnostics(program).concat(emitResult.diagnostics);
    for (const diagnostic of diagnostics) {
        console.error(ts.formatDiagnostic(diagnostic, {
            getCurrentDirectory: () => root,
            getCanonicalFileName: (fileName) => fileName,
            getNewLine: () => '\n',
        }));
    }
    process.exit(1);
}

function appendJsExtension(specifier) {
    if (!specifier.startsWith('.') || /\.[a-zA-Z0-9]+$/.test(specifier)) {
        return specifier;
    }
    return `${specifier}.js`;
}

function rewriteImports(filePath) {
    const text = fs.readFileSync(filePath, 'utf8');
    const rewritten = text.replace(
        /(from\s*['"])(\.[^'"]+)(['"])|(import\(\s*['"])(\.[^'"]+)(['"]\s*\))/g,
        (match, fromPrefix, fromSpec, fromSuffix, dynamicPrefix, dynamicSpec, dynamicSuffix) => {
            if (fromSpec) {
                return `${fromPrefix}${appendJsExtension(fromSpec)}${fromSuffix}`;
            }
            return `${dynamicPrefix}${appendJsExtension(dynamicSpec)}${dynamicSuffix}`;
        },
    );
    if (rewritten !== text) {
        fs.writeFileSync(filePath, rewritten, 'utf8');
    }
}

function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            walk(full);
        } else if (entry.isFile() && entry.name.endsWith('.js')) {
            rewriteImports(full);
        }
    }
}

walk(outDir);
console.log(`v2 browser prototype compiled to ${path.relative(root, outDir)}`);
