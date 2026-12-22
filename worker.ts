// 在会话的 worker 上把阈值换算成 Roam 的压缩设置。阈值和各供应商的模型列表变化时重新换算，Roam 每次请求前读取结果，
// 所以修改对已打开的会话同样生效。

import {
	BACKGROUND_CONTEXT,
	contribute,
	defineFacet,
	type NativeWatchable,
	reportError,
	withCancel,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { HarnessSettings, type RunSettings, thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ThresholdsKind } from "./contract.ts";
import { thresholdsPlugin } from "./plugin.ts";
import { type ModelWindow, overridesFor, type Threshold } from "./thresholds.ts";

/** 请求最多等这么久。超时后先按已知的值压缩，读到后再更新。 */
const READY_MS = 2_000;

export default defineFacet((host) => {
	contribute(host, thresholdsPlugin.id("settings-part"), (object) => {
		const settings = object.writable<RunSettings>({});
		object.contribute(HarnessSettings, settings);
		let thresholds: readonly Threshold[] = [];
		const setThresholds = (value: readonly Threshold[]): void => {
			thresholds = value;
		};
		const windows = new Map<string, readonly ModelWindow[]>();
		const publish = (): void => {
			const providers = [...windows].map(([provider, models]) => ({ provider, models }));
			const modelOverrides = overridesFor(thresholds, providers);
			// `compaction` 只能由一个插件设置。没有要覆盖的模型时不占用。
			settings.set(Object.keys(modelOverrides).length === 0 ? {} : { compaction: { modelOverrides } });
		};

		thingHarness(object, ThresholdsKind, (things) => {
			const read = withTicks(things.at(-1)?.ref, "read");
			return following(read === undefined ? [] : [follow(read.thresholds, setThresholds)], publish, () => {
				if (read === undefined) setThresholds([]);
			});
		});
		thingHarness(object, ModelProvider, (things) =>
			following(
				things.map(({ thing, ref }) => follow(ref.models, ({ rows }) => windows.set(thing, rows))),
				publish,
				() => {
					const held = new Set<string>(things.map(({ thing }) => thing));
					for (const provider of windows.keys()) if (!held.has(provider)) windows.delete(provider);
				},
			),
		);
	});
});

/** 跟随一个值：`changed` 在每次变化后调用。读到第一个值时返回。 */
type Follow = (changed: () => void, context: typeof BACKGROUND_CONTEXT) => Promise<void>;

function follow<T>(source: NativeWatchable<T>, take: (value: T) => void): Follow {
	return async (changed, context) => {
		const watch = await source.watch(context);
		if (context.abortSignal?.aborted === true) return;
		take(watch.value);
		changed();
		watch.start(async (call) => {
			if (call.kind !== "value" || context.abortSignal?.aborted === true) return;
			take(call.value);
			changed();
		});
	};
}

/**
 * 跟随 `follows` 的 part 字段。Roam 可能在重新计算状态时调用 part，那时不能写状态，所以 `prune`（清理不再持有的值）和
 * 之后的写入都推迟到微任务里。Roam 换掉这个 part 时停止跟随。
 */
function following(follows: readonly Follow[], publish: () => void, prune: () => void) {
	const { context, cancel } = withCancel(BACKGROUND_CONTEXT);
	const start = async (): Promise<void> => {
		await undefined;
		if (context.abortSignal?.aborted === true) return;
		prune();
		publish();
		await Promise.all(
			follows.map((each) =>
				each(publish, context).catch((error: unknown) => {
					// 停止跟随时，未完成的读取会随之失败，不用报告。
					if (context.abortSignal?.aborted !== true)
						reportError("compaction-thresholds: following a value", error, BACKGROUND_CONTEXT);
				}),
			),
		);
	};
	const started = start().catch((error: unknown) =>
		reportError("compaction-thresholds: applying the thresholds", error, BACKGROUND_CONTEXT),
	);
	return {
		ready: async (): Promise<void> => {
			let timer: ReturnType<typeof setTimeout> | undefined;
			const timeout = new Promise<void>((resolve) => {
				timer = setTimeout(resolve, READY_MS);
			});
			await Promise.race([started, timeout]);
			clearTimeout(timer);
		},
		again: () => () => cancel(),
	};
}
