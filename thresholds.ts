// 阈值和 Roam 压缩设置之间的换算。

/**
 * 没有单独设置停下来等的位置时，从开始后台压缩到对话停下来，中间还能增长的 token 数。对话停下来时，Roam 会另开一次压缩，
 * 未完成的后台压缩随之作废，所以比 Roam 的默认值大，留出后台压缩所需的时间。
 */
export const BACKGROUND_TOKENS = 100_000;

/** Roam 默认的 `backgroundTokens`。 */
const DEFAULT_BACKGROUND_TOKENS = 32_768;

/** Roam 默认为回答预留的 token 数。预留更少时，摘要和回答可能放不下。 */
const DEFAULT_RESERVE_TOKENS = 16_384;

/** 能设的最小阈值。压缩后仍会保留约 20K 最近的内容，加上系统提示词和摘要，再小就会反复压缩。 */
export const MIN_THRESHOLD = 40_000;

/** 一个模型的 token 数：开始压缩的位置，或停下来等的位置。 */
export type Threshold = { readonly model: string; readonly tokens: number };

/** 换算只用到的模型字段。 */
export type ModelWindow = { readonly model: string; readonly contextWindow: number };

/** 对话在窗口为 `contextWindow` 的模型上最晚停下来等的位置，也是 Roam 默认的位置。 */
export function latestWait(contextWindow: number): number {
	return Math.floor(contextWindow) - DEFAULT_RESERVE_TOKENS;
}

/** 没有设置阈值时，Roam 在窗口为 `contextWindow` 的模型上开始后台压缩的位置，也是能设的最大阈值。 */
export function defaultThreshold(contextWindow: number): number {
	return latestWait(contextWindow) - DEFAULT_BACKGROUND_TOKENS;
}

/** 单独设置的停下来等的位置 `wait`。没有设置，或不大于开始压缩的位置 `tokens` 时为 `undefined`，即使用默认间隔。 */
export function validWait(tokens: number | undefined, wait: number | undefined): number | undefined {
	return tokens === undefined || wait === undefined || wait <= tokens ? undefined : wait;
}

/** 从 `tokens` 开始后台压缩时，对话停下来等的位置。`wait` 是单独设置的位置。窗口放不下时提前到 `latestWait`。 */
export function waitPosition(contextWindow: number, tokens: number, wait?: number): number {
	return Math.min(validWait(tokens, wait) ?? tokens + BACKGROUND_TOKENS, latestWait(contextWindow));
}

/**
 * Roam 的 `compaction.modelOverrides`，键为「供应商 ID/模型 ID」。`reserveTokens` 决定停下来等的位置，后台压缩比它早
 * `backgroundTokens` 开始。阈值达到或超过默认位置的模型不写覆盖项，沿用 Roam 的默认值。
 */
export function overridesFor(
	thresholds: readonly Threshold[],
	waits: readonly Threshold[],
	providers: readonly { readonly provider: string; readonly models: readonly ModelWindow[] }[],
): Record<string, { reserveTokens: number; backgroundTokens: number }> {
	const tokensOf = new Map(thresholds.map(({ model, tokens }) => [model, tokens]));
	const waitOf = new Map(waits.map(({ model, tokens }) => [model, tokens]));
	const overrides: Record<string, { reserveTokens: number; backgroundTokens: number }> = {};
	for (const { provider, models } of providers) {
		for (const { model, contextWindow } of models) {
			const tokens = tokensOf.get(model);
			if (tokens === undefined || tokens >= defaultThreshold(contextWindow)) continue;
			const wait = waitPosition(contextWindow, tokens, waitOf.get(model));
			overrides[`${provider}/${model}`] = {
				reserveTokens: Math.floor(contextWindow) - wait,
				backgroundTokens: wait - tokens,
			};
		}
	}
	return overrides;
}

/** 解析输入的 token 数：`350000`、`350,000`、`350K`、`1.2M`。无法解析时返回 `undefined`。 */
export function parseTokens(text: string): number | undefined {
	const match = /^(\d+(?:\.\d+)?)([km]?)$/i.exec(text.replace(/[,，_\s]/g, ""));
	if (match === null) return undefined;
	const unit = match[2]!.toLowerCase();
	const tokens = Math.round(Number(match[1]) * (unit === "m" ? 1_000_000 : unit === "k" ? 1_000 : 1));
	return Number.isSafeInteger(tokens) ? tokens : undefined;
}

/** token 数的显示形式，如 `350K`、`1M`。用 K 或 M 会丢失精度时写出完整数字，因为它也用于编辑框的初值和范围提示。 */
export function formatTokens(tokens: number): string {
	if (tokens >= 1_000_000 && tokens % 10_000 === 0) return `${tokens / 1_000_000}M`;
	if (tokens >= 1_000 && tokens % 100 === 0) return `${tokens / 1_000}K`;
	return tokens.toLocaleString("en-US");
}
