# VaultPulse (`agy-vaultpulse`)

[English](#english) · [简体中文](#简体中文)

> An interactive **MCP App Plugin** for **Google Antigravity** — capture & dispatch engineering tasks by role, switch Skill/Plugin/MCP workspaces without context bloat, and index local tools/pitfalls with optional Obsidian bidirectional sync.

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

### Core Capabilities

- **Task Capture & 4-Role Engineering Dispatch**: Park ad-hoc ideas, bugs, and follow-ups without derailing your current chat. Tasks automatically categorize (or let you pick) into **Frontend / Backend / Learning / Urgent**, dispatch directly into the active Antigravity conversation in 1 click, and archive cleanly once finished.
- **Dynamic Antigravity Workbench (Skill, Plugin & MCP Governance)**:
  - Auto-discovers your installed global skills (`~/.gemini/config/skills/`), plugin skill bundles, plugins, and MCP servers.
  - Switch engineering presets (e.g., Minimal / Frontend / Backend / Fullstack) in 1 click, invoke or attach **a single skill** without loading redundant instructions, export `.agents/skills.json` snippets, and losslessly hibernate unused MCP servers into `mcp_vault.json` (`0600`).
- **Local Knowledge Deck + Optional Obsidian Bidirectional Sync**:
  - Works out of the box with local SQLite (zero setup) to organize reusable **Tools (`resource`)**, **Blacklist Warnings (`blacklist`)**, and **Engineering Pitfalls (`pitfall`)**, attaching any card directly into the Antigravity composer.
  - Optionally link any Obsidian vault: active tasks sync **atomically bidirectionally** with Markdown, while Knowledge Deck reference notes stay strictly **read-only** so your original notes are never altered.
- **Zero-Bloat MCP App Architecture**: Exposes only **1 model-visible tool** (`open_vaultpulse`) with both `aux_pane` (conversation side panel) and `global` (left-sidebar full view) entrypoints; all CRUD, sync, and workbench operations run strictly as `app`-only JSON-RPC calls. Zero external Python or Node runtime dependencies.
- **Visual Interface Layer**: Includes two switchable hand-painted day/night interactive themes (**Coastal Courtyard** with 7 bays + waiting queue, and **Hillside Post Office** with 6 cubbies + wicker basket + desk stack) with native WAAPI camera-dolly transitions between side-pane and full-screen layouts.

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

### 核心功能

- **任务停放与 4 角色工程派单**：在对话中途随时记下突发想法、Bug 或支线待办而不打断主线；任务自动按类别/关键词（或手动图标选择）归入 **前端设计 / 后端基建 / 学习研读 / 紧急抢修**，支持一键派发给当前对话执行，完成后归档清理。
- **动态工坊（Skill / 插件 / MCP 统一治理）**：
  - 自动扫描本机已安装的全局 Skill、插件内置技能包、插件与 MCP 服务。
  - 支持一键切换自定义工程模式（如极简 / 前端 / 后端 / 全栈）、**零冗余单挑单个 Skill**（避免无关规则污染上下文）、导出 `.agents/skills.json` 片段，以及将闲置 MCP 无损休眠至 `mcp_vault.json`（`0600` 权限）。
- **本地知识库 + 可选 Obsidian 双向同步**：
  - 默认纯本地 SQLite 零配置开箱即用，统一管理 **工具军火库 / 避雷红线 / 踩坑记录**，点回形针即可将卡片直接附入当前 Antigravity 对话输入框。
  - 按需配置 `settings.json` 接入任意 Obsidian 笔记库：待办任务与 Markdown **原子双向同步**，知识库参考笔记严格 **单向只读** 以防误改原文。
- **零上下文膨胀 MCP App 架构**：仅向模型暴露 **1 个工具**（`open_vaultpulse`），同时提供对话右侧栏（`aux_pane`）与左侧全屏导航栏（`global`）双入口；全部读写与工坊管理均走 `app` 专用通道，运行时零 Python/Node 外部依赖。
- **可视化交互主题**：内置可切换的日/夜手绘双场景界面（海湾 7 车位单向庭院 / 山坡 3 层木质邮局），支持满载溢出的排队/摊平查看，以及侧栏与全屏间的平滑过渡。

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
