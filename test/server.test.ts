import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	arr,
	BACKGROUND_CONTEXT as context,
	editor,
	int,
	method,
	nul,
	obj,
	str,
	union,
	until,
	viewer,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type KindServer, kindServer, refused, within } from "@earendil-works/pi-roam/v1/testing";
import { THRESHOLDS_MAX, ThresholdsKind } from "../contract.ts";
import { messages } from "../messages.ts";
import { thresholdsPlugin } from "../plugin.ts";
import server from "../server.ts";

let k: KindServer<typeof ThresholdsKind>;
beforeEach(async () => {
	const root = fileURLToPath(new URL("../", import.meta.url));
	k = await kindServer({ name: thresholdsPlugin.name, root, server }, ThresholdsKind, context);
});
afterEach(() => k.close());

it("逐个模型设置、修改和删除，同时写入互不覆盖", async () => {
	const ann = await k.person("Ann");
	const thing = await k.thingIn(k.pi);
	await k.role(k.pi, thing, { kind: "person", person: ann.person }, "editor");
	await k.holding(ann, k.pi, thing, async (ref, ctx) => {
		await Promise.all([
			ref.set!({ model: "b", tokens: 60_000, wait: null }, ctx),
			ref.set!({ model: "a", tokens: 50_000, wait: null }, ctx),
		]);
		await ref.set!({ model: "b", tokens: 70_000, wait: null }, ctx);
		const both = await until(
			ref.thresholds!,
			(all) => all.length === 2 && all[1]!.tokens === 70_000,
			within("两项", ctx),
		);
		assert.deepEqual(both, [
			{ model: "a", tokens: 50_000 },
			{ model: "b", tokens: 70_000 },
		]);
		await ref.set!({ model: "a", tokens: null, wait: null }, ctx);
		await until(ref.thresholds!, (all) => all.length === 1, within("删除", ctx));
		await assert.rejects(ref.set!({ model: "a", tokens: 1_000, wait: null }, ctx));
	});
});

it("停下来等的位置单独保存，清空后恢复默认，随阈值一起删除", async () => {
	const ann = await k.person("Ann");
	const thing = await k.thingIn(k.pi);
	await k.role(k.pi, thing, { kind: "person", person: ann.person }, "editor");
	await k.holding(ann, k.pi, thing, async (ref, ctx) => {
		const waits = (count: number) => until(ref.waits!, (all) => all.length === count, within(`${count} 项`, ctx));
		await ref.set!({ model: "a", tokens: 50_000, wait: 60_000 }, ctx);
		await ref.set!({ model: "b", tokens: 50_000, wait: 90_000 }, ctx);
		assert.deepEqual(await waits(2), [
			{ model: "a", tokens: 60_000 },
			{ model: "b", tokens: 90_000 },
		]);
		await ref.set!({ model: "a", tokens: 50_000, wait: null }, ctx);
		assert.deepEqual(await waits(1), [{ model: "b", tokens: 90_000 }]);
		await ref.set!({ model: "b", tokens: null, wait: 90_000 }, ctx);
		await waits(0);
		assert.deepEqual(ref.thresholds!.value, [{ model: "a", tokens: 50_000 }]);
		await refused(ref.set!({ model: "a", tokens: 50_000, wait: 50_000 }, ctx), "invalid");
		assert.deepEqual([ref.thresholds!.value, ref.waits!.value], [[{ model: "a", tokens: 50_000 }], []]);
	});
});

it("列表已满时不能再加模型，两项都不写入，已有的仍能修改和删除", async () => {
	const ann = await k.person("Ann");
	const thing = await k.thingIn(k.pi);
	await k.role(k.pi, thing, { kind: "person", person: ann.person }, "editor");
	await k.holding(ann, k.pi, thing, async (ref, ctx) => {
		const models = () => [ref.thresholds!, ref.waits!].map(({ value }) => value.map(({ model }) => model));
		for (let i = 0; i < THRESHOLDS_MAX; i++) await ref.set!({ model: `m${i}`, tokens: 50_000, wait: 60_000 }, ctx);
		await refused(ref.set!({ model: "more", tokens: 50_000, wait: 60_000 }, ctx), "invalid");
		await ref.set!({ model: "m0", tokens: 70_000, wait: 80_000 }, ctx);
		await until(ref.waits!, (all) => all[0]!.tokens === 80_000, within("修改", ctx));
		for (const list of models()) assert.deepEqual([list.length, list.includes("more")], [THRESHOLDS_MAX, false]);
		await ref.set!({ model: "m1", tokens: null, wait: null }, ctx);
		await ref.set!({ model: "more", tokens: 50_000, wait: 60_000 }, ctx);
		await until(ref.waits!, (all) => all.some(({ model }) => model === "more"), within("删除后加上", ctx));
		for (const list of models()) assert.deepEqual([list.length, list.includes("m1")], [THRESHOLDS_MAX, false]);
	});
});

/** 0.1.x 的设置，更新插件时已经打开的页面仍按它读写。 */
const SettingsV1 = thresholdsPlugin.thing("settings", {
	version: 1,
	seed: { name: "Compaction thresholds", input: {} },
	state: { thresholds: arr(obj({ model: str(), tokens: int() })) },
	methods: {
		set: method(
			obj({ model: str({ min: 1, max: 512 }), tokens: union([int({ min: 40_000, max: 1_000_000_000 }), nul()]) }),
		),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["thresholds"], atLeast: viewer },
		edit: { label: messages.message("tickEdit"), for: "people", gives: ["read", "set"], atLeast: editor },
	},
});

it("版本 1 的页面仍能读写阈值，保存时清除停下来等的位置", async () => {
	const ann = await k.person("Ann");
	const thing = await k.thingIn(k.pi);
	await k.role(k.pi, thing, { kind: "person", person: ann.person }, "editor");
	await k.holding(ann, k.pi, thing, (ref, ctx) => ref.set!({ model: "a", tokens: 60_000, wait: 90_000 }, ctx));
	await k.host.root(
		async (ctx) => {
			const old = withTicks(await ctx.get(SettingsV1.contract, { workspace: k.pi, thing }), "edit")!;
			await old.set({ model: "a", tokens: 50_000 }, ctx);
			await until(old.thresholds, (all) => all[0]?.tokens === 50_000, within("版本 1 写入", ctx));
		},
		context,
		{ principal: ann },
	);
	await k.holding(ann, k.pi, thing, async (ref) => assert.deepEqual(ref.waits!.value, []));
});

it("只读成员看得到，不能修改", async () => {
	const ann = await k.person("Ann");
	const thing = await k.thingIn(k.pi);
	await k.role(k.pi, thing, { kind: "person", person: ann.person }, "viewer");
	assert.deepEqual(await k.granted(ann, k.pi, thing), ["read", "thresholds", "waits"]);
});
