# 压缩阈值插件维护说明

## 换算

Pi Roam 的压缩策略有两个位置：上下文超过 `contextWindow - reserveTokens` 时，对话停下来等压缩完成；比它早 `backgroundTokens` 时开始后台压缩。用户填写的阈值（开始压缩的 token 数）对应后者，停下来等的 token 数对应前者：

- `停下来等的位置 = min(用户填写的值, contextWindow - 16384)`，没有填写时用 `阈值 + 100000` 代替用户填写的值
- `reserveTokens = contextWindow - 停下来等的位置`
- `backgroundTokens = 停下来等的位置 - 阈值`

Pi Roam 的多次压缩互不协调：对话需要停下来等时，即使后台压缩尚未完成，也会另开一次压缩。后一次的摘要写入对话后，后台那次的摘要作废，但两次摘要请求都会计费。为了让后台压缩有时间完成，默认的间隔是 100000（`BACKGROUND_TOKENS`），大于 Pi Roam 默认的 32768。

`reserveTokens` 不小于默认的 16384，因此停下来等的位置最晚与 Pi Roam 的默认位置相同。阈值接近上下文上限、放不下默认的间隔时，或填写后模型的上下文上限变小时，都提前到这个位置。填写的值不大于阈值时，换算和设置界面都按没有填写处理（`validWait`）。保存时不接受这样的值，但退回 0.1.x 修改阈值后再升级，可能留下这样的组合。

Pi Roam 默认的 `reserveTokens` 是 16384，`backgroundTokens` 是 32768，所以默认在 `contextWindow - 49152` 开始后台压缩。阈值达到这个位置时不写覆盖项，效果就是默认行为，不会让预留空间小于默认值。这两个默认值取自 `@earendil-works/pi-durable` 的默认压缩策略，升级 Pi Roam 时需核对，并确认多次压缩是否仍互不协调。

最小阈值 40,000 是为了避免反复压缩：压缩后仍保留约 20K 最近的内容（`keepRecentTokens`），另有系统提示词和摘要。

## 代码结构

- `contract.ts`、`server.ts`：设置的定义和存储。全 Pi 一份，由 `seed` 自动创建。编辑权限只给用户，不给 Agent。`set` 每次只改一个模型，同时修改不同模型时互不覆盖。
- `worker.ts`：在每个会话的 worker 上跟随设置和各供应商的模型列表，把换算结果写入 `HarnessSettings` 的 `compaction.modelOverrides`。
- `settings.tsx`：设置界面。`ThresholdsForm` 接收模型列表作为参数，便于测试。

阈值和停下来等的位置分别存为 `thresholds` 和 `waits` 两个 `thingValue`。Pi Roam 不能读取由更高版本写入的存储，把两项合在一起就要升级 `thresholds` 的版本，之后无法退回只认识版本 1 的 0.1.x。两项由 `set` 先后写入，中途失败时新旧值混合，仍能按上述规则换算。

两项都使用 `contract.ts` 的 `Thresholds`，其中不带上下限。存储 schema 变化时，需升级 `thingValue` 的版本并提供 `migrate`，否则已保存的设置无法读取。

修改 `ThresholdsKind` 的成员或参数时，用 `evolve` 增加一个版本，并在 `server.ts` 的 `accepts` 中写明旧版本如何对应，使更新插件时已打开的旧页面仍能使用。

修改 `worker.ts` 时注意：

- 供应商的 `models` 是列表成员，只有在跟随期间才有值，直接读 `.value` 会抛错。
- part 的 `effect` 对同一个 part 只运行一次，后续变化不会再触发，因此不用它写设置。
- worker 中未捕获的 Promise 错误会使整个会话的 worker 退出，跟随过程中的错误都要捕获并报告。
- `ready` 让请求等到阈值生效，最多等 2 秒，避免读取失败的供应商拖慢请求。
- `compaction` 字段只能由一个插件设置。没有需要覆盖的模型时不写这个字段。

## 测试

`npm test` 包括换算、存储，以及在临时 Pi Roam 实例和真实会话 worker 上用本机假供应商触发压缩。`npm run test:page` 在 jsdom 中测试设置界面，使用的 `/v1/testing/page` 在 Pi Roam 1.12.0 中由 `/v1/testing/component` 取代，升级开发依赖时需改写这些测试。

在 Windows 上，测试和检查通过 `test/links.mjs` 用目录联接代替符号链接，不需要创建符号链接的权限。断言 DOM 节点是否存在时先转成布尔值，把节点直接传给 `assert.equal` 会在失败时遍历整个 DOM，看起来像测试卡住。

## 发布

发布时同步修改 `package.json`、`package-lock.json` 和 `plugin.json` 的版本号，以及 README 中 macOS 和 Linux 安装命令里的版本号。创建标签为 `v<版本>` 的 GitHub Release，`publish.yml` 将运行检查和测试，核对版本后通过 npm Trusted Publishing 发布。工作流文件名必须与 npm 的绑定一致。

npm 要求包已存在才能绑定 Trusted Publishing。首次发布前，在仓库外的临时副本中把 `package.json` 的版本改为 `0.0.0`，运行 `npm publish --tag placeholder` 发布占位版，再绑定 `publish.yml`（`npm trust github` 需要支持 `--allow-publish` 的 npm 版本，并带上该选项），之后创建 Release。不要在仓库里直接运行 `npm publish`：npm 的版本号不能重复使用，正式版本会因此无法由 Release 发布。
