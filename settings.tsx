import { Button, IconButton, Stack } from "@earendil-works/elanor-react";
import type { ModelInfo } from "@earendil-works/pi-roam/v1/providers";
import {
	CloseIcon,
	EditIcon,
	ErrorLine,
	InputRow,
	PickRow,
	RowHeading,
	RowList,
	RowNote,
	type ThingSettingsProps,
	useAction,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { type SessionModelsHold, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useMemo, useRef, useState } from "react";
import type { ThresholdsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { defaultThreshold, formatTokens, MIN_THRESHOLD, parseTokens } from "./thresholds.ts";

export const SETTINGS_READ = ["thresholds"] as const;

type Props = ThingSettingsProps<typeof ThresholdsKind, typeof SETTINGS_READ>;

export function ThresholdsSettings(props: Props) {
	return <ThresholdsForm {...props} offered={useSessionModels(props.workspace, "new")} />;
}

type FormProps = Pick<Props, "held" | "readOnly"> & { readonly offered: SessionModelsHold };

export function ThresholdsForm({ held, readOnly, offered }: FormProps) {
	const { t } = useMessages(messages);
	const { thresholds } = held.data;
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(held);
	const rows = offered.kind === "ready" ? offered.rows : undefined;
	// 同一个模型 ID 由多个供应商提供时，取窗口最大的一个；窗口较小的供应商在换算时单独判断。
	const models = useMemo(() => {
		const byId = new Map<string, ModelInfo>();
		for (const model of rows?.flatMap((row) => row.models) ?? []) {
			const known = byId.get(model.model);
			if (known === undefined || known.contextWindow < model.contextWindow) byId.set(model.model, model);
		}
		return byId;
	}, [rows]);
	const [picked, setPicked] = useState("");
	const [draft, setDraft] = useState("");
	const [problem, setProblem] = useState<string>();
	const latest = useRef(draft);
	latest.current = draft;

	// 不同 ID 的模型可能同名，此时附上 ID。
	const nameOf = (model: string) => {
		const name = models.get(model)?.name;
		if (name === undefined) return model;
		const shared = [...models.values()].some((each) => each.name === name && each.model !== model);
		return shared ? `${name} (${model})` : name;
	};
	const pick = (model: string) => {
		const current = thresholds.find((each) => each.model === model);
		setPicked(model);
		setDraft(current === undefined ? "" : formatTokens(current.tokens));
		setProblem(undefined);
	};
	const describe = (model: string, tokens: number) => {
		const info = models.get(model);
		if (info === undefined) return rows === undefined ? formatTokens(tokens) : t("rowUnknown", formatTokens(tokens));
		const key = tokens < defaultThreshold(info.contextWindow) ? "row" : "rowDefault";
		return t(key, formatTokens(tokens), formatTokens(info.contextWindow));
	};
	const info = models.get(picked);
	const max = info === undefined ? undefined : defaultThreshold(info.contextWindow);
	const settable = max !== undefined && max > MIN_THRESHOLD;
	const save = async () => {
		if (edit === undefined || max === undefined || !settable || action.pending || draft.trim() === "") return;
		const tokens = parseTokens(draft);
		if (tokens === undefined) return setProblem(t("notNumber"));
		if (tokens < MIN_THRESHOLD || tokens >= max)
			return setProblem(t("outOfRange", formatTokens(MIN_THRESHOLD), formatTokens(max)));
		setProblem(undefined);
		const result = await action.run((ctx) => edit.set({ model: picked, tokens }, ctx));
		if (result.kind !== "done") return;
		// 保存期间继续输入的内容要保留。
		if (latest.current !== draft) return;
		setPicked("");
		setDraft("");
	};

	return (
		<Stack align="stretch" gap="small">
			<RowNote>{t("note")}</RowNote>
			<RowHeading>{t("listed")}</RowHeading>
			{thresholds.length === 0 ? <RowNote>{t("none")}</RowNote> : null}
			<RowList>
				{thresholds.map(({ model, tokens }) => (
					<ValueRow
						key={model}
						data={{ "data-threshold": model }}
						label={nameOf(model)}
						description={describe(model, tokens)}
						control={
							edit === undefined ? undefined : (
								<Stack direction="row" gap="xxSmall">
									{models.has(model) ? (
										<IconButton
											aria-label={t("change", nameOf(model))}
											disabled={action.pending}
											onClick={() => pick(model)}
										>
											<EditIcon />
										</IconButton>
									) : null}
									<IconButton
										aria-label={t("remove", nameOf(model))}
										semantic="negative"
										disabled={action.pending}
										onClick={() => void action.run((ctx) => edit.set({ model, tokens: null }, ctx))}
									>
										<CloseIcon />
									</IconButton>
								</Stack>
							)
						}
					/>
				))}
			</RowList>
			{edit === undefined ? null : (
				<>
					<RowHeading>{t("setHeading")}</RowHeading>
					{rows !== undefined && models.size === 0 ? <RowNote>{t("noModels")}</RowNote> : null}
					<RowList>
						{models.size === 0 ? null : (
							<PickRow
								data={{ "data-threshold-model": "" }}
								label={t("model")}
								placeholder={t("pickModel")}
								options={[...models.keys()].map((model) => ({ value: model, label: nameOf(model) }))}
								value={picked}
								onPick={action.pending ? undefined : pick}
							/>
						)}
						{settable ? (
							<InputRow
								data={{ "data-threshold-tokens": "" }}
								label={t("tokens")}
								placeholder="350K"
								value={draft}
								onChange={(value) => {
									setDraft(value);
									setProblem(undefined);
								}}
								onSubmit={() => void save()}
							/>
						) : null}
					</RowList>
					{max === undefined ? null : (
						<RowNote>
							{settable ? t("range", formatTokens(MIN_THRESHOLD), formatTokens(max)) : t("tooSmall")}
						</RowNote>
					)}
					{settable ? (
						<Stack align="end">
							<Button
								hierarchy="secondary"
								disabled={draft.trim() === ""}
								pending={action.pending}
								onClick={() => void save()}
							>
								{t("save")}
							</Button>
						</Stack>
					) : null}
				</>
			)}
			<ErrorLine
				text={
					problem ??
					action.error ??
					(offered.kind === "failed" ? offered.error : offered.kind === "unavailable" ? offered.why : undefined)
				}
			/>
		</Stack>
	);
}
