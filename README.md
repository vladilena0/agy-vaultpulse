# VaultPulse (`agy-vaultpulse`)

[English](#english) · [简体中文](#简体中文)

> A Studio Ghibli-inspired interactive **MCP App Plugin** for **Google Antigravity** — featuring a 7-bay coastal loop parking courtyard, a 3-tier busy hillside post office, pure native 240 FPS camera-dolly transitions, dynamic Skill/Plugin mode switching, and optional Obsidian bidirectional sync.

### Live Demos

<p align="center">
  <img src="docs/assets/demo-worlds.gif" alt="7-Bay Coastal Courtyard, Day/Night Switch, Wicker Basket Hover & Desk Envelope Spread" width="49%" />
  <img src="docs/assets/demo-usage.gif" alt="Narrow-to-Wide Camera Dolly, 4-Role Task Creation, Workbench & Knowledge Deck Guide" width="49%" />
</p>
<p align="center">
  <sub><b>Left:</b> 7-bay courtyard queue, day/night switch, 3-tier post office basket hover &amp; desk spread · <b>Right:</b> Narrow-to-wide camera dolly, 4-role task picker, Workbench &amp; Knowledge Deck guides</sub>
</p>

<details>
<summary>High-Resolution Stills (Wide &amp; Night Views)</summary>

<p align="center">
  <img src="docs/assets/courtyard-busy-day.webp" alt="VaultPulse 7-Bay Coastal Loop Parking Courtyard" width="49%" />
  <img src="docs/assets/postoffice-busy-day.webp" alt="VaultPulse 3-Tier Busy Hillside Post Office" width="49%" />
</p>

<p align="center">
  <img src="docs/assets/courtyard-night.webp" alt="Moonlit Night Courtyard" width="49%" />
  <img src="docs/assets/postoffice-spread.webp" alt="Click-to-Spread Desk Envelope Stack" width="49%" />
</p>

</details>

---

## English

### Highlights

- **Zero-Bloat MCP Architecture**: Exposes only **1 model-visible tool** (`open_vaultpulse`) with both `aux_pane` (side panel) and `global` (full-screen sidebar) entrypoints. All CRUD, sync, and workbench tools stay strictly `app`-only over JSON-RPC.
- **Two Hand-Painted Day/Night Interactive Worlds**:
  - **7-Bay One-Way Coastal Loop Courtyard**: `01–04` back row + `05–07` front row (all parallel-aligned), open left stone exit archway for departing tasks, right hillside waiting queue (`8–10`) outside the animated barrier arm, and a clickable `+N` roadside wooden sign (`11+`) that spreads all waiting vehicles.
  - **3-Tier Busy Hillside Post Office**: `01–06` carved oak cubbies with an animated brass mail slot, a **dual-layer handwoven wicker mail basket** (`7–10`) where hovered letters slide upward with a warm golden rim glow, and a **skewed desk envelope stack** (`11+`) that fans out across the table on click.
- **Native 240 FPS Motion (Zero Animation Libraries)**: Single persistent 16:9 canvas with WAAPI FLIP camera-dolly zoom between narrow sidebar and full-screen, native View Transitions API cross-dissolve between worlds, and seamless warm-paper watercolor feathering in narrow side-pane mode.
- **4-Role Visual Task Division**: Every task automatically maps (by category or keywords, or explicit picker) to **Frontend Design / Backend Infra / Learning & Study / Urgent Fix**, represented directly by 4 distinct miniature vehicles or 4 wax-sealed envelopes.
- **Dynamic Antigravity Workbench**: Auto-discovers your installed global skills (`~/.gemini/config/skills/`), plugin skill bundles, plugins, and MCP servers. Supports 1-click single-skill invocation (zero redundant context), `.agents/skills.json` snippet export, and lossless MCP hibernation via `mcp_vault.json` (`0600`).
- **Standalone SQLite + Optional Obsidian Sync**: Works immediately out of the box with local SQLite — no Obsidian required. Optionally link any Obsidian vault for atomic bidirectional task sync and read-only Knowledge Deck indexing.

<p align="center">
  <img src="docs/assets/narrow-courtyard.webp" alt="Narrow Sidebar Seamless Courtyard" width="32%" />
  <img src="docs/assets/narrow-postoffice.webp" alt="Narrow Sidebar Seamless Post Office" width="32%" />
</p>

### Installation (Google Antigravity Plugin)

> **Package type**: This repository is a **zero-dependency Google Antigravity Plugin** (`plugin.json` + pure Python 3.10+ stdlib MCP server + pre-built single-file `scripts/app.html` UI), not a standalone desktop installer. No Node.js or `pip install` is required to run it.

**Option A — Git Clone (Recommended for easy `git pull` updates):**

```bash
git clone https://github.com/vladilena0/agy-vaultpulse.git ~/.gemini/config/plugins/vaultpulse
```

**Option B — Download Runtime Bundle from [GitHub Releases](https://github.com/vladilena0/agy-vaultpulse/releases):**

Download `agy-vaultpulse-v1.0.0-plugin.tar.gz` (macOS/Linux) or `.zip` (Windows) and extract into `~/.gemini/config/plugins/vaultpulse` (`%USERPROFILE%\.gemini\config\plugins\vaultpulse` on Windows).

Then enable **VaultPulse** in the Antigravity Plugins Manager (or reload MCP servers). It will appear both as a **left-sidebar global app** and an **auxiliary side pane** inside any conversation.

### How to Use Knowledge Deck & Optional Obsidian Sync

1. **Zero-Config Standalone Mode (Default)**:
   - Open the **Knowledge Deck** tab (library icon) and click **`+`** to save **Tools (`resource`)**, **Blacklist Warnings (`blacklist`)**, and **Engineering Pitfalls (`pitfall`)** directly in local SQLite.
   - Click the paperclip icon on any card to attach it straight into the active Antigravity composer.
2. **Optional Obsidian Vault Sync**:
   - Create `${PLUGIN_DATA}/settings.json` (click the **`?`** icon inside Knowledge Deck or Workbench to view your exact `settings_path` and copy the template):

```json
{
  "vault_dir": "/path/to/your/ObsidianVault",
  "paths": {
    "parking": "00-Dashboard/Parking-Lot.md",
    "resources": "Toolbox/Resources",
    "blacklist": "Toolbox/Blacklist",
    "pitfalls": "Pitfalls"
  }
}
```

- See [`examples/sample-vault/`](examples/sample-vault/) for a ready-to-copy starter Markdown vault.
- **Safety boundary**: Active tasks (`parking`) sync atomically **bidirectionally** with Markdown; Knowledge Deck notes (`resources` / `blacklist` / `pitfalls`) are strictly **read-only** from Obsidian so your original notes are never altered.

### How to Customize Workbench Modes & Workflows

Out of the box, Workbench auto-discovers every skill, plugin, and MCP server installed on your machine and gives you **Minimal / All** presets plus universal TDD / Debugging / Code Review launchers.

To define your own engineering presets (e.g., Frontend / Backend / Fullstack / Research) and custom 1-click workflow buttons, add a `"workbench"` block to `${PLUGIN_DATA}/settings.json`:

```json
{
  "workbench": {
    "protected_plugins": ["vaultpulse"],
    "modes": [
      { "id": "minimal", "label": "Minimal", "summary": "Keep only core base", "kits": [], "plugins": [], "mcps": [] },
      { "id": "frontend", "label": "Frontend", "summary": "Frontend kit + browser MCP", "kits": ["kit-frontend"], "plugins": [], "mcps": ["chrome-devtools"] }
    ],
    "recipes": [
      {
        "id": "wf-custom",
        "title": "My Custom Flow",
        "tag": "Flow",
        "domain": "frontend",
        "summary": "1-click prompt launcher",
        "prompt": "Read my SKILL.md and help me build:"
      }
    ]
  }
}
```

### Development & Testing

```bash
# Run self-contained MCP server E2E tests (uses examples/sample-vault/)
python3 -m unittest discover -s tests -p "test_*.py" -v

# Build single-file frontend bundle -> scripts/app.html
cd frontend
npm install
npm run build:plugin
```

Architecture deep-dive: [`docs/architecture.md`](docs/architecture.md).

### Artwork & License

- Code is licensed under the [MIT License](LICENSE).
- Hand-painted courtyard, post office, vehicle, envelope, and cat illustrations are original AI-assisted custom assets created for this project in a warm watercolor/gouache storybook style (not affiliated with Studio Ghibli).

---

## 简体中文

### 核心特性

- **零上下文膨胀 MCP App 架构**：仅向模型暴露 **1 个工具**（`open_vaultpulse`），同时支持对话右侧栏（`aux_pane`）与左侧全屏导航栏（`global`）双入口；全部增删改查、同步与工坊操作均标记为 `app` 专用。
- **两套同世界观吉卜力手绘日/夜动态场景**：
  - **单向双车道 7 车位海湾庭院**：上排 `01–04` + 下排 `05–07` 全平行停放；场内任务完成/发车直接沿中央通道从左下石拱独立出口驶离；满 `7` 辆后第 `8–10` 辆在右侧山坡门外顺坡排队，第 `11+` 辆收进 `+N 候车` 木牌点击平铺展开。
  - **三层满载山坡木质邮局**：中央 `01–06` 雕木分拣柜配顶部黄铜开合投递口；满 `6` 封后第 `7–10` 封自动进入右桌**双层藤编信封框**（悬停单封信件向上抽起并泛暖金轮廓光）；第 `11+` 封在左桌错落堆成**忙碌信封堆**（火漆计数章 `+N`），点击平滑平铺桌面。
- **纯原生 240 FPS 动效（0 第三方动画库）**：宽屏与窄侧栏共用同一常驻 16:9 画布，拖宽/收起时由原生 WAAPI FLIP 驱动 `340ms` 摄影机推拉镜头；车场与邮局切换采用原生 View Transitions API 柔和溶切；窄侧栏底部通过暖纸水彩羽化无缝融入米纸任务卡。
- **4 类视觉分工体系**：任务按分类或关键词（或在 `+` 弹窗手动选择）自动映射为 **前端设计 / 后端基建 / 学习研读 / 紧急抢修**，直接以 4 款手绘车辆 / 4 款火漆信封呈现。
- **动态工坊（Workbench）**：自动发现你本机安装的全局 Skill、含 `skills/` 的插件包、普通插件与 MCP 服务；支持零冗余单挑单个 Skill（`单唤 / 附入 / 复制 .agents/skills.json`），休眠 MCP 自动安全归档进 `mcp_vault.json`（`0600` 权限）。
- **纯 SQLite 开箱即用 + 可选 Obsidian 同步**：不装 Obsidian 也能直接用；配置 `settings.json` 即可接入任意 Obsidian 笔记库（停车位双向原子同步，知识库严格单向只读保护原文）。

### 快速安装（Google Antigravity 插件）

> **包类型说明**：本项目是 **Google Antigravity 零依赖 MCP App 插件包**（内置 `plugin.json`、纯 Python 3.10+ 标准库 MCP 服务端与已预编译的单文件前端 `scripts/app.html`），并非独立桌面安装程序；运行时无需安装 Node.js 或任何 `pip` 依赖。

**方式一：Git 克隆（推荐，方便后续 `git pull` 更新）**

```bash
git clone https://github.com/vladilena0/agy-vaultpulse.git ~/.gemini/config/plugins/vaultpulse
```

**方式二：从 [GitHub Releases](https://github.com/vladilena0/agy-vaultpulse/releases) 下载精简运行时压缩包**

下载 `agy-vaultpulse-v1.0.0-plugin.tar.gz`（Linux/macOS）或 `.zip`（Windows），解压到 `~/.gemini/config/plugins/vaultpulse`（Windows 为 `%USERPROFILE%\.gemini\config\plugins\vaultpulse`）。

然后在 Antigravity 插件管理器中启用 **VaultPulse** 即可使用（左侧全局导航栏 + 对话右侧栏双入口）。

### 知识库与工坊怎么用？

1. **知识库（工具 / 避雷 / 踩坑）**：
   - **纯本地模式**：点右上角 `+` 直接录入条目，点卡片回形针一键附入当前对话输入框。
   - **接入 Obsidian**：点知识库搜索栏右侧 **`?`** 图标即可查看你本机真实的 `settings.json` 路径并一键复制模板；目录结构可直接参考仓库内置的 [`examples/sample-vault/`](examples/sample-vault/)。
2. **工坊与角色分工**：
   - 默认自动扫描你的 `~/.gemini/config/` 并提供「极简 / 全开」模式与 3 套通用工程发车卡（TDD / 根因排障 / 代码审查）。
   - 点工坊顶部 **`?`** 图标可复制模板，在 `${PLUGIN_DATA}/settings.json` 中自由定制属于你的多套工程模式（如前端 / 后端 / 全栈 / 研读）与一键工作流按钮。

### 本地开发与测试

```bash
# 运行零外部依赖的端到端单测（使用内置 examples/sample-vault/）
python3 -m unittest discover -s tests -p "test_*.py" -v

# 重编单文件前端产物 -> scripts/app.html
cd frontend
npm install
npm run build:plugin
```

### 版权与许可

- 代码基于 [MIT License](LICENSE) 开源。
- 庭院、邮局、车辆、信封与猫咪手绘素材为本项目定制生成的暖色水粉绘本风格原创美术资产（与吉卜力工作室无官方关联）。
