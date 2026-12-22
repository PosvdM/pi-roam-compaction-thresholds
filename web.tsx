import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CompressIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { ThresholdsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { SETTINGS_READ, ThresholdsSettings } from "./settings.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, ThresholdsKind, {
		title: messages.message("kindTitle"),
		icon: CompressIcon,
		views: [],
		configuration: true,
		settings: { component: ThresholdsSettings, read: SETTINGS_READ },
	});
	self.contribute(Translations, messages.translations);
});
