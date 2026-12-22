import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BACKGROUND_TOKENS, defaultThreshold, formatTokens, overridesFor, parseTokens } from "../thresholds.ts";

const provider = (id: string, ...models: [string, number][]) => ({
	provider: id,
	models: models.map(([model, contextWindow]) => ({ model, contextWindow })),
});

describe("换算", () => {
	it("后台压缩从阈值开始，再涨 32K 才停下来等", () => {
		const windows: [string, number, number][] = [
			["opus", 1_000_000, 350_000],
			["sol", 500_000, 400_000],
			["astra", 272_000, 200_000],
		];
		for (const [model, contextWindow, tokens] of windows) {
			const policy = overridesFor([{ model, tokens }], [provider("p", [model, contextWindow])])[`p/${model}`]!;
			const blocking = contextWindow - policy.reserveTokens;
			assert.equal(blocking - policy.backgroundTokens, tokens);
			assert.equal(blocking, tokens + BACKGROUND_TOKENS);
		}
	});

	it("同名模型按各供应商的窗口分别换算，没设的模型不写", () => {
		const overrides = overridesFor(
			[{ model: "a/x", tokens: 100_000 }],
			[provider("p", ["a/x", 200_000], ["y", 200_000]), provider("q", ["a/x", 400_000])],
		);
		assert.deepEqual(Object.keys(overrides), ["p/a/x", "q/a/x"]);
		assert.equal(overrides["q/a/x"]!.reserveTokens - overrides["p/a/x"]!.reserveTokens, 200_000);
	});

	it("阈值达到默认位置或窗口太小时，沿用 Roam 的默认值", () => {
		const max = defaultThreshold(200_000);
		const at = (tokens: number, contextWindow: number) =>
			overridesFor([{ model: "x", tokens }], [provider("p", ["x", contextWindow])]);
		assert.deepEqual(at(max, 200_000), {});
		assert.deepEqual(at(40_000, 32_000), {});
		assert.deepEqual(at(max - 1, 200_000), { "p/x": { reserveTokens: 16_385, backgroundTokens: BACKGROUND_TOKENS } });
	});
});

it("解析 token 数", () => {
	for (const [text, tokens] of [
		["350000", 350_000],
		["350,000", 350_000],
		[" 350k ", 350_000],
		["1.2M", 1_200_000],
		["", undefined],
		["-5", undefined],
		["35%", undefined],
		["1.2.3", undefined],
	] as const)
		assert.equal(parseTokens(text), tokens, text);
});

it("显示 token 数，再解析回来数值不变", () => {
	for (const [tokens, text] of [
		[350_000, "350K"],
		[1_000_000, "1M"],
		[1_050_000, "1.05M"],
		[62_500, "62.5K"],
		[950_848, "950,848"],
		[1_048_576, "1,048,576"],
	] as const) {
		assert.equal(formatTokens(tokens), text);
		assert.equal(parseTokens(text), tokens, text);
	}
});
