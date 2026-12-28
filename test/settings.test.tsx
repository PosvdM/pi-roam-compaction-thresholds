import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import type { ModelInfo } from "@earendil-works/pi-roam/v1/providers";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { useThing } from "@earendil-works/pi-roam/v1/web";
import type { SessionModelsHold } from "@earendil-works/pi-roam/v1/web/providers";
import { waitFor } from "@testing-library/dom";
import { ThresholdsKind } from "../contract.ts";
import { SETTINGS_READ, ThresholdsForm } from "../settings.tsx";
import type { Threshold } from "../thresholds.ts";

const pi = ids.workspace("pi");
const thing = ids.thing("t1", ThresholdsKind);
const model = (id: string, name: string, contextWindow: number): ModelInfo => ({
	model: ids.model(id),
	name,
	reasoning: false,
	contextWindow,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
});
const offered: SessionModelsHold = {
	kind: "ready",
	rows: [
		{
			provider: ids.thing("p1") as never,
			name: "P",
			providerName: "P",
			models: [
				model("big", "Big", 1_000_000),
				model("small", "Small", 32_000),
				model("a/twin", "Twin", 200_000),
				model("b-twin", "Twin", 200_000),
			],
		},
	],
};

function Settings() {
	const hold = useThing(ThresholdsKind, pi, thing, SETTINGS_READ);
	return hold.kind === "ready" ? <ThresholdsForm held={hold.held} readOnly={false} offered={offered} /> : null;
}

let page: PageStandIns;
let stored: ReturnType<typeof standInValue<Threshold[]>>;
let waits: ReturnType<typeof standInValue<Threshold[]>>;
let saving: PromiseWithResolvers<void>;
beforeEach(async () => {
	saving = Promise.withResolvers();
	stored = standInValue<Threshold[]>([{ model: "gone", tokens: 50_000 }]);
	waits = standInValue<Threshold[]>([]);
	page = await pageStandIns(
		{
			builtIns: ["things", "transcript", "mentions", "preferences"],
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Pi",
				things: [{ thing, kind: ThresholdsKind.name, name: "T", ticks: ["read", "edit"] }],
			},
			serve: [
				standIn(ThresholdsKind, ({ self }) => ({
					thresholds: () => stored.watch(self),
					waits: () => waits.watch(self),
					set: async ({ model, tokens, wait }) => {
						if (model === "b-twin") await saving.promise;
						for (const [list, value] of [
							[stored, tokens],
							[waits, wait],
						] as const) {
							const others = list.value.filter((each) => each.model !== model);
							list.set(value === null ? others : [...others, { model, tokens: value }]);
						}
						return null;
					},
				})),
			],
		},
		context,
	);
	page.render(<Settings />);
});
afterEach(() => page.close(context));

const field = () =>
	document.querySelector<HTMLInputElement>("input[data-threshold-tokens], [data-threshold-tokens] input");
const waitField = () =>
	document.querySelector<HTMLInputElement>("input[data-threshold-wait], [data-threshold-wait] input")!;
async function pick(name: string): Promise<void> {
	const row = await waitFor(() => {
		const found = document.querySelector("[data-threshold-model]");
		assert.ok(found !== null);
		return found;
	});
	await page.user.click(row.querySelector("button") ?? row);
	const option = await page.screen.findByText(name);
	// 菜单刚打开时还不接受点击。
	await waitFor(() => page.user.click(option));
}

it("选模型、填 350K 保存，越界时说明范围，修改时带出原值，删除只删一项", async () => {
	await pick("Big");
	await waitFor(() => assert.ok(field() !== null));
	await page.user.type(field()!, "990K{Enter}");
	await page.screen.findByText(/less than 950,848/);
	await page.user.clear(field()!);
	await page.user.type(field()!, "350K{Enter}");
	await waitFor(() => assert.deepEqual(stored.value.at(-1), { model: "big", tokens: 350_000 }));
	await page.screen.findByText("Compacts at 350K, waits at 450K, 1M context");
	await page.user.click(page.screen.getByLabelText("Change Big"));
	await waitFor(() => assert.equal(field()?.value, "350K"));
	await page.user.click(page.screen.getByLabelText("Remove gone"));
	await waitFor(() => assert.deepEqual(stored.value, [{ model: "big", tokens: 350_000 }]));
	assert.deepEqual(page.errors, []);
});

it("停下来等的位置可以留空或单独填写，越界时说明范围", async () => {
	await pick("Big");
	await waitFor(() => assert.ok(field() !== null));
	assert.equal(waitField().placeholder, "");
	await page.user.type(field()!, "250K");
	await waitFor(() => assert.equal(waitField().placeholder, "350K"));
	for (const wrong of ["250K", "990K"]) {
		await page.user.clear(waitField());
		await page.user.type(waitField(), `${wrong}{Enter}`);
		await page.screen.findByText("To stop and wait, enter more than 250K and at most 983,616 tokens.");
	}
	assert.deepEqual(waits.value, []);
	await page.user.clear(waitField());
	await page.user.type(waitField(), "300K{Enter}");
	await page.screen.findByText("Compacts at 250K, waits at 300K, 1M context");
	assert.deepEqual(waits.value, [{ model: "big", tokens: 300_000 }]);

	await page.user.click(page.screen.getByLabelText("Change Big"));
	await waitFor(() => assert.equal(waitField().value, "300K"));
	await page.user.clear(waitField());
	await page.user.type(waitField(), "{Enter}");
	await page.screen.findByText("Compacts at 250K, waits at 350K, 1M context");
	assert.deepEqual(waits.value, []);
	assert.deepEqual(page.errors, []);
});

it("停下来等的位置不大于阈值，或模型没有阈值时，不带到输入框", async () => {
	stored.set([{ model: "big", tokens: 350_000 }]);
	waits.set([
		{ model: "big", tokens: 250_000 },
		{ model: "b-twin", tokens: 90_000 },
	]);
	await page.screen.findByText("Compacts at 350K, waits at 450K, 1M context");
	await page.user.click(page.screen.getByLabelText("Change Big"));
	await waitFor(() => assert.equal(field()?.value, "350K"));
	assert.equal(waitField().value, "");
	assert.equal(waitField().placeholder, "450K");
	await pick("Twin (b-twin)");
	await waitFor(() => assert.equal(field()?.value, ""));
	assert.equal(waitField().value, "");
	assert.deepEqual(page.errors, []);
});

it("窗口太小的模型不能设置", async () => {
	await pick("Small");
	await page.screen.findByText(/too small for a threshold/);
	assert.ok(field() === null);
});

it("同名模型附上 ID，保存期间不能改选", async () => {
	stored.set([{ model: "big", tokens: 60_000 }]);
	await pick("Twin (b-twin)");
	await waitFor(() => assert.ok(field() !== null));
	await page.user.type(field()!, "100K{Enter}");
	const change = () => page.screen.getByLabelText<HTMLButtonElement>("Change Big");
	await waitFor(() => assert.ok(change().disabled || change().getAttribute("aria-disabled") === "true"));
	saving.resolve();
	await page.screen.findByText("Compacts at 100K, waits at 183,616, 200K context");
	assert.deepEqual(stored.value.at(-1), { model: "b-twin", tokens: 100_000 });
	await waitFor(() => assert.ok(field() === null));
});

it("只有查看权限时没有编辑控件", async () => {
	await page.screen.findByText(/No model provider in Global/);
	page.behavior.setTicks(thing, ["read"]);
	await waitFor(() => assert.ok(page.screen.queryByLabelText("Remove gone") === null));
	assert.ok(document.querySelector("[data-threshold-model]") === null);
});
