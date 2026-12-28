import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { defaultThreshold, formatTokens, latestWait, overridesFor, parseTokens } from "../thresholds.ts";

const provider = (id: string, ...models: [string, number][]) => ({
	provider: id,
	models: models.map(([model, contextWindow]) => ({ model, contextWindow })),
});

describe("换算", () => {
	/** 开始后台压缩的位置，以及对话停下来等的位置。 */
	const positions = (contextWindow: number, tokens: number, wait?: number) => {
		const waits = wait === undefined ? [] : [{ model: "x", tokens: wait }];
		const policy = overridesFor([{ model: "x", tokens }], waits, [provider("p", ["x", contextWindow])])["p/x"]!;
		const blocking = contextWindow - policy.reserveTokens;
		return [blocking - policy.backgroundTokens, blocking];
	};

	it("后台压缩从阈值开始，再增长 100K 才停下来等", () => {
		assert.deepEqual(positions(1_000_000, 350_000), [350_000, 450_000]);
		assert.deepEqual(positions(500_000, 350_000), [350_000, 450_000]);
		assert.deepEqual(positions(500_000, 250_000), [250_000, 350_000]);
	});

	it("窗口放不下 100K 的间隔时，最晚到 Roam 默认的位置停下来等", () => {
		assert.deepEqual(positions(300_000, 250_000), [250_000, 283_616]);
		assert.deepEqual(positions(272_000, 200_000), [200_000, 255_616]);
	});

	it("单独设置了停下来等的位置时按设置，窗口放不下时最晚到 Roam 默认的位置", () => {
		assert.deepEqual(positions(500_000, 250_000, 260_000), [250_000, 260_000]);
		assert.deepEqual(positions(500_000, 250_000, 450_000), [250_000, 450_000]);
		assert.deepEqual(positions(500_000, 250_000, latestWait(500_000)), [250_000, 483_616]);
		assert.deepEqual(positions(300_000, 250_000, 450_000), [250_000, 283_616]);
	});

	it("停下来等的位置不大于开始压缩的位置时，按没有设置处理", () => {
		assert.deepEqual(positions(500_000, 250_000, 250_000), [250_000, 350_000]);
		assert.deepEqual(positions(500_000, 250_000, 200_000), [250_000, 350_000]);
	});

	it("同名模型按各供应商的窗口分别换算，没设的模型不写", () => {
		const overrides = overridesFor(
			[{ model: "a/x", tokens: 100_000 }],
			[{ model: "y", tokens: 200_000 }],
			[provider("p", ["a/x", 300_000], ["y", 300_000]), provider("q", ["a/x", 500_000])],
		);
		assert.deepEqual(Object.keys(overrides), ["p/a/x", "q/a/x"]);
		assert.equal(overrides["q/a/x"]!.reserveTokens - overrides["p/a/x"]!.reserveTokens, 200_000);
	});

	it("阈值达到默认位置或窗口太小时，沿用 Roam 的默认值", () => {
		const max = defaultThreshold(200_000);
		const at = (tokens: number, contextWindow: number) =>
			overridesFor([{ model: "x", tokens }], [], [provider("p", ["x", contextWindow])]);
		assert.deepEqual(at(max, 200_000), {});
		assert.deepEqual(at(40_000, 32_000), {});
		assert.deepEqual(at(max - 1, 200_000), { "p/x": { reserveTokens: 16_384, backgroundTokens: 32_769 } });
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
