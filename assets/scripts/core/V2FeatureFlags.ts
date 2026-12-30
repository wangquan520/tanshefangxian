/**
 * v2 改造的显式功能开关。
 *
 * 第一轮只交付无 Cocos 依赖的领域层，不接入正式入口、BattleSimulation 或 UI。
 * 因此默认所有 v2 能力均关闭；即使解析到 URL/localStorage/全局变量，也只代表
 * 开发者显式开启了对应实验模块，不会改变正式游戏流程。
 */

export interface V2FeatureFlags {
    /** 招募、库存、部署、合成等纯领域逻辑。 */
    domain: boolean;
    /** 多炮塔真实战斗内核；后续阶段接入。 */
    battle: boolean;
    /** v2 招募/部署/合成界面；后续阶段接入。 */
    ui: boolean;
}

export interface V2FeatureFlagSource {
    search?: string;
    storage?: {
        getItem(key: string): string | null;
    } | null;
    global?: Record<string, unknown> | null;
    env?: Record<string, string | undefined> | null;
}

export const V2_FEATURE_FLAG_KEYS = Object.freeze({
    url: 'v2',
    domainUrl: 'v2Domain',
    storage: 'tance_v2_enabled',
    global: '__TANCE_V2_ENABLED__',
    envDomain: 'TANCE_V2_DOMAIN',
    envBattle: 'TANCE_V2_BATTLE',
    envUi: 'TANCE_V2_UI',
} as const);

export const DEFAULT_V2_FEATURE_FLAGS: V2FeatureFlags = Object.freeze({
    domain: false,
    battle: false,
    ui: false,
});

function isTruthyFlag(value: unknown): boolean {
    if (value === true || value === 1 || value === '1' || value === 'true' || value === 'yes') {
        return true;
    }
    if (typeof value === 'string') {
        return value.trim().toLowerCase() === '1' || value.trim().toLowerCase() === 'true';
    }
    return false;
}

function hasUrlParam(search: string | undefined, key: string): boolean {
    if (!search) {
        return false;
    }
    const normalized = search.startsWith('?') ? search.slice(1) : search;
    return normalized.split('&').some((pair) => {
        const [rawKey] = pair.split('=');
        return decodeURIComponent(rawKey) === key;
    });
}

function readStorageFlag(source: V2FeatureFlagSource, key: string): boolean {
    try {
        return isTruthyFlag(source.storage?.getItem(key));
    } catch {
        return false;
    }
}

function readGlobalFlag(source: V2FeatureFlagSource, key: string): boolean {
    return isTruthyFlag(source.global?.[key]);
}

function readEnvFlag(source: V2FeatureFlagSource, key: string): boolean {
    return isTruthyFlag(source.env?.[key]);
}

/**
 * 解析 v2 开关。显式 `v2=1` 只打开第一轮领域层；战斗和 UI 仍需各自独立开关，
 * 避免尚未完成的模块被误接入正式入口。
 */
export function parseV2FeatureFlags(source: V2FeatureFlagSource = {}): V2FeatureFlags {
    const explicitDomain =
        hasUrlParam(source.search, V2_FEATURE_FLAG_KEYS.url) ||
        hasUrlParam(source.search, V2_FEATURE_FLAG_KEYS.domainUrl) ||
        readStorageFlag(source, V2_FEATURE_FLAG_KEYS.storage) ||
        readGlobalFlag(source, V2_FEATURE_FLAG_KEYS.global) ||
        readEnvFlag(source, V2_FEATURE_FLAG_KEYS.envDomain);

    return {
        domain: explicitDomain,
        battle:
            explicitDomain &&
            (readEnvFlag(source, V2_FEATURE_FLAG_KEYS.envBattle) ||
                hasUrlParam(source.search, 'v2Battle')),
        ui:
            explicitDomain &&
            (readEnvFlag(source, V2_FEATURE_FLAG_KEYS.envUi) ||
                hasUrlParam(source.search, 'v2Ui')),
    };
}

export function isV2DomainEnabled(source?: V2FeatureFlagSource): boolean {
    return parseV2FeatureFlags(source).domain;
}
