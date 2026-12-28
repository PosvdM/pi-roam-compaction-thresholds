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
import {
	BACKGROUND_TOKENS,
	defaultThreshold,
	formatTokens,
	latestWait,
	MIN_THRESHOLD,
	parseTokens,
	type Threshold,
	validWait,
	waitPosition,
} from "./thresholds.ts";

export const SETTINGS_READ = ["thresholds", "waits"] as const;

/** 没有选模型时的输入。 */
const EMPTY = { tokens: "", wait: "" };

type Props = ThingSettingsProps<typeof ThresholdsKind, typeof SETTINGS_READ>;

export function ThresholdsSettings(props: Props) {
	return <ThresholdsForm {...props} offered={useSessionModels(props.workspace, "new")} />;
}

type FormProps = Pick<Props, "held" | "readOnly"> & { readonly offered: SessionModelsHold };

export function ThresholdsForm({ held, readOnly, offered }: FormProps) {
	const { t } = useMessages(messages);
	const { thresholds, waits } = held.data;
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
	const [draft, setDraft] = useState(EMPTY);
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
		const tokens = tokensOf(thresholds, model);
		setPicked(model);
		setDraft({ tokens: textOf(tokens), wait: textOf(validWait(tokens, tokensOf(waits, model))) });
		setProblem(undefined);
	};
	const type = (change: Partial<typeof draft>) => {
		setDraft((current) => ({ ...current, ...change }));
		setProblem(undefined);
	};
	const describe = (model: string, tokens: number) => {
		const contextWindow = models.get(model)?.contextWindow;
		const start = formatTokens(tokens);
		if (contextWindow === undefined) return t(rows === undefined ? "rowLoading" : "rowUnknown", start);
		if (tokens >= defaultThreshold(contextWindow)) return t("rowDefault", start, formatTokens(contextWindow));
		const wait = waitPosition(contextWindow, tokens, tokensOf(waits, model));
		return t("row", start, formatTokens(wait), formatTokens(contextWindow));
	};
	const contextWindow = models.get(picked)?.contextWindow;
	const max = contextWindow === undefined ? undefined : defaultThreshold(contextWindow);
	const settable = contextWindow !== undefined && max !== undefined && max > MIN_THRESHOLD;
	const start = parseTokens(draft.tokens);
	const startInRange = start !== undefined && max !== undefined && start >= MIN_THRESHOLD && start < max;
	const save = async () => {
		if (edit === undefined || !settable || action.pending || draft.tokens.trim() === "") return;
		const wait = draft.wait.trim() === "" ? null : parseTokens(draft.wait);
		if (start === undefined || wait === undefined) return setProblem(t("notNumber"));
		if (!startInRange) return setProblem(t("outOfRange", formatTokens(MIN_THRESHOLD), formatTokens(max)));
		if (wait !== null && (wait <= start || wait > latestWait(contextWindow)))
			return setProblem(t("waitOutOfRange", formatTokens(start), formatTokens(latestWait(contextWindow))));
		setProblem(undefined);
		const result = await action.run((ctx) => edit.set({ model: picked, tokens: start, wait }, ctx));
		if (result.kind !== "done") return;
		// 保存期间继续输入的内容要保留。
		if (latest.current !== draft) return;
		setPicked("");
		setDraft(EMPTY);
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
										onClick={() =>
											void action.run((ctx) => edit.set({ model, tokens: null, wait: null }, ctx))
										}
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
							<>
								<InputRow
									data={{ "data-threshold-tokens": "" }}
									label={t("tokens")}
									description={t("range", formatTokens(MIN_THRESHOLD), formatTokens(max))}
									placeholder="350K"
									value={draft.tokens}
									onChange={(tokens) => type({ tokens })}
									onSubmit={() => void save()}
								/>
								<InputRow
									data={{ "data-threshold-wait": "" }}
									label={t("wait")}
									description={t(
										"waitRange",
										formatTokens(latestWait(contextWindow)),
										formatTokens(BACKGROUND_TOKENS),
									)}
									placeholder={startInRange ? formatTokens(waitPosition(contextWindow, start)) : undefined}
									value={draft.wait}
									onChange={(wait) => type({ wait })}
									onSubmit={() => void save()}
								/>
							</>
						) : null}
					</RowList>
					{contextWindow === undefined || settable ? null : <RowNote>{t("tooSmall")}</RowNote>}
					{settable ? (
						<Stack align="end">
							<Button
								hierarchy="secondary"
								disabled={draft.tokens.trim() === ""}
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

/** `list` 中 `model` 的 token 数，没有时为 `undefined`。 */
function tokensOf(list: readonly Threshold[], model: string): number | undefined {
	return list.find((each) => each.model === model)?.tokens;
}

/** 输入框里的 token 数，没有时为空。 */
function textOf(tokens: number | undefined): string {
	return tokens === undefined ? "" : formatTokens(tokens);
}
