# VaultPulse Architecture & Design

## Overview

**VaultPulse** (`agy-vaultpulse`) is a zero-bloat **Google Antigravity MCP App** plugin built as two clean layers:

1. **Zero-dependency Python 3.10+ MCP Server (`scripts/server.py` + `scripts/vp_core/`)**:
   - Exposes **only 1 model-visible tool** (`open_vaultpulse`), keeping the LLM's tool context overhead minimal.
   - All CRUD, Obsidian sync, UI preference, and Workbench management tools carry `_meta.ui.visibility = ["app"]` so they are called exclusively by the embedded iframe over JSON-RPC.
   - Registers both `aux_pane` (narrow IDE sidebar with `hideFloatingComposer: true`) and `global` (full-screen navigation bar) entrypoints.
   - Modularized into four pure-stdlib packages under `scripts/vp_core/`:
     - `state.py` — runtime path configuration, `file_lock()` (`DATA_DIR/locks/`), `atomic_write_text()` with `0600` enforcement for sensitive configs and mode preservation for Markdown, YAML multiline frontmatter parsing, and URL sanitization.
     - `obsidian.py` — bidirectional Markdown writer for `parking` (single & batch upsert/delete), read-only seed parser for `resource`/`blacklist`/`pitfall`, and `vault_fingerprint()` for incremental sync.
     - `store.py` — SQLite WAL store (`busy_timeout=5000`), incremental fingerprint-gated Obsidian sync, persistent UI preferences (`ui:scene_theme`, `ui:color_theme`), escaped `LIKE` queries, and CRUD/batch operations.
     - `workbench.py` — dynamic plugin/Skill/MCP discovery (merging custom `settings.json` with auto-discovered installed/disabled plugins and top-level `skills/SKILL.md`), mode switching, and `mcp_vault.json` (`0600`) archiving.
2. **Self-Contained Single-File Frontend (`frontend/` -> `scripts/app.html`)**:
   - React 19 + TypeScript + Vite (`vite-plugin-singlefile`) + Tailwind CSS v4 + **zero-dependency runtime contract validators** (`src/api/schema.ts`, eliminating duplicate Zod bundling).
   - Zero external runtime CDNs or remote fonts (strictly CSP-compliant inside Antigravity's sandboxed iframe).
   - Styles split into domain modules under `src/styles/` (`tokens.css`, `garage.css`, `postoffice.css`, `workbench.css`, `motion.css`).
   - Shared interaction primitives: `StageDockAndArchive.tsx`, `useCameraDolly.ts`, `useStageActions.ts`, `useSafeTimers.ts` (unmount-safe timeout registry), `useDialogLightDismiss.ts`, Undo toast actions, domain filter chips, and global keyboard shortcuts (`1/2/3`, `/`, `Esc`).

---

## Visual & Motion System

### 1. Unified 16:9 Persistent Camera-Dolly Canvas (`src/state/useCameraDolly.ts`)

Both interactive worlds (**Coastal Loop Parking Courtyard** & **Hillside Post Office**) share a **single persistent 16:9 DOM canvas** across wide (`>= 760px` landscape) and narrow side-pane viewports:

- **Continuous Resize / Expand-Collapse**: Never unmounts the stage DOM. On crossing the narrow/wide threshold, `useCameraDolly` snapshots the canvas bounding box before React commits and drives a compositor-only WAAPI FLIP animation (`translate3d` + `scale`, `340ms`, `cubic-bezier(0.32, 0.72, 0, 1)`).
- **Cross-Instance Entry Settle (`aux_pane` <-> `global`)**: Persists the last viewport mode in `localStorage` so switching between separate Antigravity webview instances triggers a gentle `260ms` camera settle.
- **Scene Transitions (Courtyard <-> Post Office)**: Uses the native browser **View Transitions API** (`document.startViewTransition`), pinning the top Dynamic Island (`vp-topbar`) and bottom cat dock (`vp-dock`) while cross-dissolving the hand-painted world in `280ms`.
- **Rendering Performance**: Action popovers defer `backdrop-filter` until visible/focused to avoid idle GPU compositor layers; long lists (`.pg-deck-card`, `.wb-skill-row`) use `content-visibility: auto`; full-resolution WebP assets are compressed with `method=6`.

### 2. Diegetic Overflow Architecture

Instead of pagination or "Load More" lists, full-screen view expresses workload spatially:

| Theme | Tier 1 (Primary Stage) | Tier 2 (Overflow Staging) | Tier 3 (Busy Pile / Queue Sign) |
| :--- | :--- | :--- | :--- |
| **Parking Courtyard** | **7 parallel bays** (`01–04` back row, `05–07` front row); completed cars exit left through the open stone archway | **3 waiting vehicles** (`8–10`) queuing down the right hillside road outside the pergola barrier arm | **`+N 候车` wooden signpost** (`11+`); clicking opens a staggered tabletop spread view of all waiting cars |
| **Hillside Post Office** | **6 oak cubbies** (`01–06`) with pixel-locked brass mail drop slot animation | **Dual-layer wicker mail basket** (`7–10`) on the right counter; envelopes sit behind the braided front rim and lift with a warm golden rim glow on hover | **Skewed desk envelope stack** (`11+`) on the left counter with a crimson wax `+N` badge; clicking fans out all stacked letters |

---

## Persistence, Incremental Obsidian Sync & Dynamic Workbench

### Storage Modes

1. **Standalone SQLite Mode (Default)**:
   - Works immediately with zero configuration. Stores tasks, knowledge entries, and UI theme preferences (`scene_theme`, `color_theme`) in `${PLUGIN_DATA}/vaultpulse.db` (WAL mode) so theme choices survive sandboxed iframe reopens.
2. **Optional Obsidian Sync (`${PLUGIN_DATA}/settings.json` or `VAULTPULSE_VAULT`)**:
   - **Incremental Sync**: Computes a lightweight `vault_fingerprint()` (file paths + mtimes + sizes) and skips redundant full vault rescans unless `force=True` or files changed.
   - **Parking / Active Tasks**: Process-locked (`DATA_DIR/locks/*.lock`), atomic bidirectional Markdown sync (`atomic_write_text` + `os.replace`) preserving untouched lines, original file permissions, and frontmatter dates.
   - **Knowledge Deck (Resources / Blacklist / Pitfalls)**: Strictly **one-way read-only** from Obsidian so original Markdown notes are never modified unexpectedly.

### Dynamic Workbench & `mcp_vault.json`

- Automatically scans `${CONFIG_DIR}/skills/`, `${CONFIG_DIR}/plugins/*/skills/` (including top-level `skills/SKILL.md`), `config.json`, and `mcp_config.json`, even when custom `settings.json` presets are configured.
- Custom modes and workflow cards can be defined in `${PLUGIN_DATA}/settings.json` without modifying source code.
- Dormant MCP servers are archived cleanly into `${CONFIG_DIR}/mcp_vault.json` (`chmod 0600`) under `file_lock()` and removed from `mcp_config.json` to prevent ghost server entries, preserving credentials and arguments losslessly on re-enable.

---

## Automated Quality Gates

- **Backend E2E & Static UI Gate**: `python3 -m unittest discover -s tests -p "test_*.py" -v` (runs locally, in `.git/hooks/pre-commit`, and in GitHub Actions CI).
- **Frontend Unit Tests**: `cd frontend && npm test` (Node 22+ native test runner for `dispatchMachine.test.ts` and `schema.test.ts`, zero extra test framework dependencies).
