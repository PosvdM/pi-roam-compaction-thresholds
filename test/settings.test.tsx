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
			models: [model("big", "Big", 1_000_000), model("small", "Small", 32_000)],
		},
	],
};

function Settings() {
	const hold = useThing(ThresholdsKind, pi, thing, SETTINGS_READ);
	return hold.kind === "ready" ? <ThresholdsForm held={hold.held} readOnly={false} offered={offered} /> : null;
}

let page: PageStandIns;
let stored: ReturnType<typeof standInValue<Threshold[]>>;
beforeEach(async () => {
	stored = standInValue<Threshold[]>([{ model: "gone", tokens: 50_000 }]);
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
					set: async ({ model, tokens }) => {
						const others = stored.value.filter((each) => each.model !== model);
						stored.set(tokens === null ? others : [...others, { model, tokens }]);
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
async function pick(name: string): Promise<void> {
	const row = await waitFor(() => {
		const found = document.querySelector("[data-threshold-model]");
		assert.ok(found !== null);
		return found;
	});
	await page.user.click(row.querySelector("button") ?? row);
	await page.user.click(await page.screen.findByText(name));
}

it("选模型、填 350K 保存，越界时说明范围，修改时带出原值，删除只删一项", async () => {
	await pick("Big");
	await waitFor(() => assert.ok(field() !== null));
	await page.user.type(field()!, "990K{Enter}");
	await page.screen.findByText(/less than 950,848/);
	await page.user.clear(field()!);
	await page.user.type(field()!, "350K{Enter}");
	await waitFor(() => assert.deepEqual(stored.value.at(-1), { model: "big", tokens: 350_000 }));
	await page.screen.findByText("350,000 of 1,000,000 tokens");
	await page.user.click(page.screen.getByLabelText("Change Big"));
	await waitFor(() => assert.equal(field()?.value, "350,000"));
	await page.user.click(page.screen.getByLabelText("Remove gone"));
	await waitFor(() => assert.deepEqual(stored.value, [{ model: "big", tokens: 350_000 }]));
	assert.deepEqual(page.errors, []);
});

it("窗口太小的模型不能设置", async () => {
	await pick("Small");
	await page.screen.findByText(/too small for a threshold/);
	assert.ok(field() === null);
});

it("只有查看权限时没有编辑控件", async () => {
	await page.screen.findByText(/not offered now/);
	page.behavior.setTicks(thing, ["read"]);
	await waitFor(() => assert.ok(page.screen.queryByLabelText("Remove gone") === null));
	assert.ok(document.querySelector("[data-threshold-model]") === null);
});
