# Compaction Thresholds / 压缩阈值

按模型设置自动压缩的 [Pi Roam](https://www.npmjs.com/package/@earendil-works/pi-roam) 插件：上下文到多少 token 时开始在后台压缩，到多少时对话停下来等。插件名为 `posvdm.compaction-thresholds`。

Pi Roam 默认在接近上下文上限时才压缩：上下文上限为 1M 的模型约到 951K 才开始。上下文越长，每次请求的费用越高，回答质量也可能下降。这个插件可以让指定的模型提前压缩，例如到 350K 时开始。

## 安装

需要 Pi Roam 1.10 或更高的 1.x 版本。如果 Roam 支持从 npm 安装插件，运行：

```sh
pi-roam plugin install npm:pi-roam-compaction-thresholds
```

如果 Roam 没有附带 npm（如 Windows 版或 macOS App），可从 npm 下载包，解压到 `~/.config/pi/plugins/pi-roam-compaction-thresholds/`，让 `plugin.json` 位于这个目录的顶层。不需要在目录中运行 `npm install`。只用一种安装方式。手动更新时，先把原目录备份到插件目录以外，再重新安装。

### Windows（PowerShell）

```powershell
$folder = "$HOME/.config/pi/plugins/pi-roam-compaction-thresholds"
if (Test-Path $folder) { throw "目录已存在，请先移出备份：$folder" }
$pkg = Invoke-RestMethod 'https://registry.npmjs.org/pi-roam-compaction-thresholds/latest'
$archive = Join-Path $env:TEMP "pi-roam-compaction-thresholds-$([guid]::NewGuid()).tgz"
try {
  Invoke-WebRequest $pkg.dist.tarball -OutFile $archive -ErrorAction Stop
  New-Item -Type Directory -Path $folder -ErrorAction Stop | Out-Null
  & "$env:SystemRoot/System32/tar.exe" -xzf $archive -C $folder --strip-components=1
  if ($LASTEXITCODE) { throw '解压失败' }
} finally {
  Remove-Item $archive -ErrorAction SilentlyContinue
}
```

### macOS 和 Linux（手动安装）

```sh
(
  set -e
  dest="$HOME/.config/pi/plugins/pi-roam-compaction-thresholds"
  archive=$(mktemp)
  trap 'rm -f "$archive"' EXIT
  curl -fsSL https://registry.npmjs.org/pi-roam-compaction-thresholds/-/pi-roam-compaction-thresholds-0.2.0.tgz -o "$archive"
  mkdir -p "$HOME/.config/pi/plugins"
  mkdir "$dest"
  tar -xzf "$archive" -C "$dest" --strip-components=1
)
```

手动安装后，如果 Roam 已在运行，执行 `pi-roam apply` 加载插件。否则下次启动时自动加载。

## 使用

打开 Global 里的 Compaction thresholds，选择模型，填写开始压缩的 token 数，如 `350000` 或 `350K`。停下来等的 token 数可以留空。保存后对已打开的会话同样生效。没有设置的模型，压缩行为和 Pi Roam 默认的一样。

- 上下文超过开始压缩的 token 数后，下一次请求时开始在后台压缩，对话可以继续。超过停下来等的 token 数时仍未压缩完，Pi Roam 会重新压缩一次，对话停下来等它完成，未完成的后台压缩作废。
- 停下来等的 token 数留空时，比开始压缩的 token 数多 100K。开始压缩的 token 数接近上下文上限时，这个间隔会缩短，最短约 32K。自行填写时，两个数越接近，后台压缩越可能来不及完成，需要重新压缩并多付一次费用。
- 开始压缩的 token 数不能小于 40,000，并且要小于 Pi Roam 默认开始压缩的位置（上下文上限减去约 49K）。模型的上下文上限变小、使它超出这个范围时，该模型恢复使用默认值。停下来等的 token 数最多为上下文上限减去约 16K。
- 设置按模型 ID 保存。不同供应商中 ID 相同的模型共用一份设置，ID 不同时即使名称相同也要分别设置。换用新版本的模型后需要重新设置。
- 设置界面列出 Global 中的供应商提供的模型。只加在下级工作区的供应商，其模型不会出现在列表里。
- Pi Roam 的压缩设置只能由一个插件提供。另一个插件也设置压缩时，只有一个会生效。

## 开发

开发使用 Node.js 26.15.1 或更高版本，开发依赖固定为 Pi Roam 1.11.0。运行以下命令：

```sh
npm ci --ignore-scripts
npm run check
npm test
npm run test:page
```

换算方法、代码结构和发布流程见[维护说明](https://github.com/PosvdM/pi-roam-compaction-thresholds/blob/main/docs/maintenance.md)。

## 许可证

[GNU AGPL-3.0-or-later](https://github.com/PosvdM/pi-roam-compaction-thresholds/blob/main/LICENSE)
