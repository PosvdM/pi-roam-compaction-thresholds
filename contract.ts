// 压缩阈值设置：全 Pi 一份，由插件自动创建。

import { arr, editor, type IdOf, int, method, nul, obj, str, union, viewer } from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { thresholdsPlugin } from "./plugin.ts";
import { MIN_THRESHOLD } from "./thresholds.ts";

export { messages } from "./messages.ts";

/** 最多能设的模型数。 */
export const THRESHOLDS_MAX = 200;

const Model = str({ min: 1, max: 512 });
const Tokens = int({ min: MIN_THRESHOLD, max: 1_000_000_000 });

/**
 * 每个模型一个 token 数。`model` 是供应商内的模型 ID，不同供应商中 ID 相同的模型共用一个值。这里不带上下限：存储也用这个
 * schema，改动它需要升级存储版本并迁移，限制只在 `set` 的参数上检查。
 */
export const Thresholds = arr(obj({ model: str(), tokens: int() }));

const SettingsV1 = thresholdsPlugin.thing("settings", {
	version: 1,
	seed: { name: "Compaction thresholds", input: {} },
	state: { thresholds: Thresholds },
	methods: {
		/** 设置一个模型的阈值，`null` 表示删除。其他模型不变。 */
		set: method(obj({ model: Model, tokens: union([Tokens, nul()]) })),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["thresholds"], atLeast: viewer },
		edit: { label: messages.message("tickEdit"), for: "people", gives: ["read", "set"], atLeast: editor },
	},
});

/**
 * 版本 2：可以设置对话停下来等的位置。`waits` 只列出单独设置过的模型。`set` 的 `wait` 为 `null` 时使用默认间隔，删除阈值时一并删除。
 */
export const ThresholdsKind = SettingsV1.evolve((e) =>
	e
		.addState("waits", Thresholds)
		.args("set", obj({ model: Model, tokens: union([Tokens, nul()]), wait: union([Tokens, nul()]) }))
		.changeTick("read", { gives: ["thresholds", "waits"] }),
);

export type ThresholdsId = IdOf<typeof ThresholdsKind>;
