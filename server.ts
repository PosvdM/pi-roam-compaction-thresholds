import { defineFacet, invalid } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { THRESHOLDS_MAX, Thresholds, ThresholdsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { thresholdsPlugin } from "./plugin.ts";
import type { Threshold } from "./thresholds.ts";

// 两项分开存储：只认识 `thresholds` 的 0.1.x 仍能读取已保存的阈值。
const StoredThresholds = thresholdsPlugin.thingValue(ThresholdsKind, "thresholds", {
	version: 1,
	schema: Thresholds,
	empty: [],
});
const StoredWaits = thresholdsPlugin.thingValue(ThresholdsKind, "waits", {
	version: 1,
	schema: Thresholds,
	empty: [],
});

export default defineFacet((host) => {
	thingServer(host, ThresholdsKind, {
		values: [StoredThresholds, StoredWaits],
		accepts: { 1: { methods: { set: { args: (old) => ({ ...old, wait: null }) } } } },
		implement: ({ thing, self }) => {
			const thresholds = StoredThresholds.at(self, thing);
			const waits = StoredWaits.at(self, thing);
			return {
				thresholds: () => thresholds.value,
				waits: () => waits.value,
				set: async ({ model, tokens, wait }, ctx) => {
					if (tokens !== null && wait !== null && wait <= tokens)
						throw invalid("args", "compaction-thresholds: wait must be greater than tokens");
					await thresholds.update((current) => {
						const next = replaced(current, model, tokens);
						if (tokens !== null && next.length > THRESHOLDS_MAX)
							throw invalid("args", `compaction-thresholds: at most ${THRESHOLDS_MAX} models`, {
								message: messages.message("tooMany"),
							});
						return next;
					}, ctx);
					return waits.update((current) => replaced(current, model, tokens === null ? null : wait), ctx);
				},
			};
		},
	});
});

/** 换掉 `model` 的一项，`tokens` 为 `null` 时删除。其他模型不变。 */
function replaced(current: readonly Threshold[], model: string, tokens: number | null): Threshold[] {
	const others = current.filter((each) => each.model !== model).map((each) => ({ ...each }));
	if (tokens === null) return others;
	return [...others, { model, tokens }].sort((a, b) => (a.model < b.model ? -1 : 1));
}
