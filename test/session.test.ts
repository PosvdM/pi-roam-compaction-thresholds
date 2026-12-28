// 在真实的 Roam 服务和会话 worker 上验证压缩。模型由本机的假供应商扮演。

import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type ModelId, type ProviderId, SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { owner, type TestServer, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { ThresholdsKind } from "../contract.ts";

const SUMMARY = "SUMMARY-OF-EARLIER";
const MODEL = "vendor/big" as ModelId;
/** 约 15K token。 */
const LONG = "word ".repeat(12_000);

let fake: Server;
/** 每次请求的正文。 */
const requests: string[] = [];
/** 摘要请求等它完成才回答，用来模拟耗时长的压缩。 */
let summaryGate: Promise<void> = Promise.resolve();
let t: TestServer;

before(async () => {
	fake = createServer((request, response) => {
		let body = "";
		request.on("data", (chunk) => {
			body += chunk;
		});
		request.on("end", async () => {
			requests.push(body);
			if (isSummary(body)) await summaryGate;
			const content = isSummary(body) ? SUMMARY : "ok";
			const chunk = (delta: object, finish: string | null) =>
				`data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 1, model: MODEL, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
			response.writeHead(200, { "content-type": "text/event-stream" });
			response.end(`${chunk({ role: "assistant", content }, null)}${chunk({}, "stop")}data: [DONE]\n\n`);
		});
	});
	await new Promise<void>((resolve) => fake.listen(0, "127.0.0.1", resolve));
	const dataDir = await mkdtemp(join(tmpdir(), "pi-roam-compaction-"));
	const installed = join(dataDir, "plugins", "pi-roam-compaction-thresholds");
	await mkdir(installed, { recursive: true });
	await cp(fileURLToPath(new URL("../", import.meta.url)), installed, {
		recursive: true,
		filter: (path) => !["node_modules", ".git", "test"].includes(basename(path)),
	});
	await writeFile(
		join(dataDir, "models.json"),
		JSON.stringify({
			providers: {
				fake: {
					api: "openai-completions",
					baseUrl: `http://127.0.0.1:${(fake.address() as AddressInfo).port}/v1`,
					apiKey: "sk-test",
					models: [{ id: MODEL, contextWindow: 1_000_000, maxTokens: 8_000 }],
				},
			},
		}),
	);
	// Windows 上没有 SSH 主机时，SSH 插件每次启动都会报错。
	t = await testServer({ dataDir, leaveOut: ["ssh"] }, context);
});
after(async () => {
	await t?.close(context);
	fake?.close();
});

/** 压缩时请求摘要的那次调用：不带工具。 */
const isSummary = (body: string) => !((JSON.parse(body) as { tools?: unknown[] }).tools ?? []).length;
const summaries = () => requests.filter(isSummary).length;

const asServer = <T>(run: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>) => t.host.root(run, context);

const piOf = () => asServer(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx));

async function newSession(): Promise<SessionId> {
	const by = await owner(t, context);
	return asServer(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const models = await ctx.get(SessionModels, { workspace: pi, agents: "new" });
		const list = await until(models.listed, ({ rows }) => rows.length > 0, within("供应商", ctx));
		const provider = list.rows[0]!.provider as ProviderId;
		const made = await makeWorkspace(
			things,
			SessionWorkspace,
			{
				workspace: pi,
				name: "S",
				input: { model: { provider, model: MODEL, thinking: "off" } },
				by: { kind: "person", person: by.person },
			},
			ctx,
		);
		return sessionOf(made.workspace);
	});
}

async function send(session: SessionId, text: string): Promise<void> {
	const by = await owner(t, context);
	const seen = requests.length;
	await asServer(async (ctx) => {
		const control = await ctx.get(SessionControl, { session });
		await control.send(
			{ text, author: { kind: "person", person: by.person, name: by.name }, requestId: uuidv7() },
			ctx,
		);
		const end = Date.now() + 30_000;
		for (;;) {
			if (requests.length > seen && (await control.answer({}, ctx)).state === "idle") return;
			assert.ok(Date.now() < end, `没有回答完，摘要请求 ${summaries()} 次：${JSON.stringify(t.errors)}`);
			await new Promise((resolve) => setTimeout(resolve, 50));
		}
	});
}

async function setThreshold(tokens: number | null, wait: number | null = null): Promise<void> {
	await (await t.client(await owner(t, context), context)).root(async (ctx) => {
		const list = await ctx.get(ThingsList, { workspace: await piOf(), kind: ThresholdsKind.name, from: "" });
		const { rows } = await until(list.list, (now) => now.rows.length > 0, within("压缩阈值设置", ctx));
		const thing = idOf(ThresholdsKind, rows[0]!)!;
		const ref = await ctx.get(ThresholdsKind.contract, { workspace: await piOf(), thing });
		await withTicks(ref, "edit")!.set({ model: MODEL, tokens, wait }, ctx);
	}, context);
}

async function waitForSummary(count: number): Promise<void> {
	const end = Date.now() + 15_000;
	while (summaries() < count) {
		assert.ok(Date.now() < end, `没有触发压缩：${JSON.stringify(t.errors)}`);
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
}

it("修改阈值对已打开的会话生效，超过后压缩，删除后恢复默认", async () => {
	const session = await newSession();
	for (let turn = 0; turn < 4; turn++) await send(session, LONG);
	await new Promise((resolve) => setTimeout(resolve, 500));
	assert.equal(summaries(), 0, "没设阈值时约 60K 不压缩");

	await setThreshold(50_000);
	await new Promise((resolve) => setTimeout(resolve, 1_000));
	await send(session, "next");
	await waitForSummary(1);
	await send(session, "after");
	const last = requests.filter((body) => !isSummary(body)).at(-1)!;
	assert.ok(last.includes(SUMMARY), "后续请求带上摘要");
	assert.ok(last.length < LONG.length * 3, "较早的内容已不在上下文里");

	await setThreshold(null);
	await new Promise((resolve) => setTimeout(resolve, 1_000));
	for (let turn = 0; turn < 4; turn++) await send(session, LONG);
	await new Promise((resolve) => setTimeout(resolve, 500));
	assert.equal(summaries(), 1, "删除阈值后不再提前压缩");
	assert.deepEqual(t.errors, []);
});

it("后台压缩没做完时上下文继续增长，会话照常回答，不重复压缩", async () => {
	// 要明显大于压缩后留下的内容（最近约 20K，加上压缩期间增长的部分），否则摘要写入后会立即再压缩一次。
	await setThreshold(150_000);
	const before = summaries();
	const slow = Promise.withResolvers<void>();
	summaryGate = slow.promise;
	try {
		const session = await newSession();
		// 发完后超过 150K，开始后台压缩。
		for (let turn = 0; turn < 10; turn++) await send(session, LONG);
		await waitForSummary(before + 1);
		// 再增长约 50K，超过 Roam 默认的 32K 间隔。
		for (let turn = 0; turn < 3; turn++) await send(session, LONG);
		assert.equal(summaries(), before + 1);
		slow.resolve();
		await new Promise((resolve) => setTimeout(resolve, 1_000));
		await send(session, "after");
		assert.ok(requests.at(-1)!.includes(SUMMARY), "后续请求带上后台压缩的摘要");
		assert.equal(summaries(), before + 1);
	} finally {
		slow.resolve();
		summaryGate = Promise.resolve();
	}
	assert.deepEqual(t.errors, []);
});

it("停下来等的位置对已打开的会话生效，超过时后台压缩还没做完，对话停下来等压缩完成再继续", async () => {
	await setThreshold(60_000);
	const before = summaries();
	const slow = Promise.withResolvers<void>();
	summaryGate = slow.promise;
	try {
		const session = await newSession();
		// 发完后超过 60K，开始后台压缩。
		for (let turn = 0; turn < 4; turn++) await send(session, LONG);
		await waitForSummary(before + 1);
		await setThreshold(60_000, 90_000);
		await new Promise((resolve) => setTimeout(resolve, 1_000));
		// 再增长约 30K，超过 90K，但没有超过默认的 100K 间隔。
		const growing = send(session, LONG).then(() => send(session, LONG));
		await Promise.race([growing, waitForSummary(before + 2)]);
		assert.equal(summaries(), before + 2, "对话停下来时另开一次压缩");
		const sent = requests.length;
		await new Promise((resolve) => setTimeout(resolve, 1_000));
		assert.equal(requests.length, sent, "压缩完成前对话不发请求");
		slow.resolve();
		await growing;
		const last = requests.filter((body) => !isSummary(body)).at(-1)!;
		assert.ok(last.includes(SUMMARY), "压缩完成后带上摘要继续");
		assert.equal(summaries(), before + 2);
	} finally {
		slow.resolve();
		summaryGate = Promise.resolve();
	}
	assert.deepEqual(t.errors, []);
});

it("新会话的第一次请求之前阈值已生效", async () => {
	await setThreshold(50_000);
	const before = summaries();
	const session = await newSession();
	for (let turn = 0; turn < 4; turn++) await send(session, LONG);
	await waitForSummary(before + 1);
	assert.deepEqual(t.errors, []);
});
