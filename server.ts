import { defineFacet, invalid } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { THRESHOLDS_MAX, Thresholds, ThresholdsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { thresholdsPlugin } from "./plugin.ts";

const Stored = thresholdsPlugin.thingValue(ThresholdsKind, "thresholds", { version: 1, schema: Thresholds, empty: [] });

export default defineFacet((host) => {
	thingServer(host, ThresholdsKind, {
		values: [Stored],
		implement: ({ thing, self }) => {
			const stored = Stored.at(self, thing);
			return {
				thresholds: () => stored.value,
				set: ({ model, tokens }, ctx) =>
					stored.update((current) => {
						const others = current.filter((each) => each.model !== model).map((each) => ({ ...each }));
						if (tokens === null) return others;
						if (others.length >= THRESHOLDS_MAX)
							throw invalid("args", `compaction-thresholds: at most ${THRESHOLDS_MAX} models`, {
								message: messages.message("tooMany"),
							});
						return [...others, { model, tokens }].sort((a, b) => (a.model < b.model ? -1 : 1));
					}, ctx),
			};
		},
	});
});
