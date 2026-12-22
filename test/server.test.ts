import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { type KindServer, kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { ThresholdsKind } from "../contract.ts";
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
		await Promise.all([ref.set!({ model: "b", tokens: 60_000 }, ctx), ref.set!({ model: "a", tokens: 50_000 }, ctx)]);
		await ref.set!({ model: "b", tokens: 70_000 }, ctx);
		const both = await until(
			ref.thresholds!,
			(all) => all.length === 2 && all[1]!.tokens === 70_000,
			within("两项", ctx),
		);
		assert.deepEqual(both, [
			{ model: "a", tokens: 50_000 },
			{ model: "b", tokens: 70_000 },
		]);
		await ref.set!({ model: "a", tokens: null }, ctx);
		await until(ref.thresholds!, (all) => all.length === 1, within("删除", ctx));
		await assert.rejects(ref.set!({ model: "a", tokens: 1_000 }, ctx));
	});
});

it("只读成员看得到，不能修改", async () => {
	const ann = await k.person("Ann");
	const thing = await k.thingIn(k.pi);
	await k.role(k.pi, thing, { kind: "person", person: ann.person }, "viewer");
	assert.deepEqual(await k.granted(ann, k.pi, thing), ["read", "thresholds"]);
});
