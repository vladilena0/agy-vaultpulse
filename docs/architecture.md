# VaultPulse Architecture & Design

## Overview

**VaultPulse** (`agy-vaultpulse`) is a zero-bloat **Google Antigravity MCP App** plugin built as:

1. **Zero-dependency Python 3 MCP Server (`scripts/server.py`)**:
   - Exposes **only 1 model-visible tool** (`open_vaultpulse`), keeping the LLM's tool context overhead minimal.
   - All CRUD, Obsidian sync, and Workbench management tools carry `_meta.ui.visibility = ["app"]` so they are called exclusively by the embedded iframe over JSON-RPC.
   - Registers both `aux_pane` (narrow IDE sidebar with `hideFloatingComposer: true`) and `global` (full-screen navigation bar) entrypoints.
2. **Self-Contained Single-File Frontend (`frontend/` -> `scripts/app.html`)**:
   - React 19 + TypeScript + Vite (`vite-plugin-singlefile`) + Tailwind CSS v4 + Zod schema validation.
   - Zero external runtime CDNs or remote fonts (strictly CSP-compliant inside Antigravity's sandboxed iframe).

---

## Visual & Motion System

### 1. Unified 16:9 Persistent Camera-Dolly Canvas (`src/state/useCameraDolly.ts`)

Both interactive worlds (**Coastal Loop Parking Courtyard** & **Hillside Post Office**) share a **single persistent 16:9 DOM canvas** across wide (`>= 760px` landscape) and narrow side-pane viewports:

- **Continuous Resize / Expand-Collapse**: Never unmounts the stage DOM. On crossing the narrow/wide threshold, `useCameraDolly` snapshots the canvas bounding box before React commits and drives a compositor-only WAAPI FLIP animation (`translate3d` + `scale`, `340ms`, `cubic-bezier(0.32, 0.72, 0, 1)`).
- **Cross-Instance Entry Settle (`aux_pane` <-> `global`)**: Persists the last viewport mode in `localStorage` so switching between separate Antigravity webview instances triggers a gentle `260ms` camera settle.
- **Scene Transitions (Courtyard <-> Post Office)**: Uses the native browser **View Transitions API** (`document.startViewTransition`), pinning the top Dynamic Island (`vp-topbar`) and bottom cat dock (`vp-dock`) while cross-dissolving the hand-painted world in `280ms`.
- **Narrow Side-Pane Seamless Feathering**: Dissolves the lower canvas edge through a multi-stop gradient into a matching warm-paper token (`--pg-paper`) with zero `border-top` seam.

### 2. Diegetic Overflow Architecture

Instead of pagination or "Load More" lists, full-screen view expresses workload spatially:

| Theme | Tier 1 (Primary Stage) | Tier 2 (Overflow Staging) | Tier 3 (Busy Pile / Queue Sign) |
| :--- | :--- | :--- | :--- |
| **Parking Courtyard** | **7 parallel bays** (`01–04` back row, `05–07` front row); completed cars exit left through the open stone archway | **3 waiting vehicles** (`8–10`) queuing down the right hillside road outside the pergola barrier arm | **`+N 候车` wooden signpost** (`11+`); clicking opens a staggered tabletop spread view of all waiting cars |
| **Hillside Post Office** | **6 oak cubbies** (`01–06`) with pixel-locked brass mail drop slot animation | **Dual-layer wicker mail basket** (`7–10`) on the right counter; envelopes sit behind the braided front rim and lift with a warm golden rim glow on hover | **Skewed desk envelope stack** (`11+`) on the left counter with a crimson wax `+N` badge; clicking fans out all stacked letters |

---

## Persistence, Obsidian Sync & Dynamic Workbench

### Storage Modes

1. **Standalone SQLite Mode (Default)**:
   - Works immediately with zero configuration. Stores tasks and knowledge entries in `${PLUGIN_DATA}/vaultpulse.db` (WAL mode).
2. **Optional Obsidian Sync (`${PLUGIN_DATA}/settings.json` or `VAULTPULSE_VAULT`)**:
   - **Parking / Active Tasks**: Atomic bidirectional Markdown sync (`_atomic_write_text` + `os.replace`) preserving untouched lines and frontmatter dates.
   - **Knowledge Deck (Resources / Blacklist / Pitfalls)**: Strictly **one-way read-only** from Obsidian so original Markdown notes are never modified unexpectedly.

### Dynamic Workbench & `mcp_vault.json`

- Automatically scans `${CONFIG_DIR}/skills/`, `${CONFIG_DIR}/plugins/*/skills/`, `config.json`, and `mcp_config.json`.
- Custom engineering modes and 1-click workflow recipes can be defined in `${PLUGIN_DATA}/settings.json` without modifying source code.
- Dormant MCP servers are archived cleanly into `${CONFIG_DIR}/mcp_vault.json` (`chmod 0600`) and removed from `mcp_config.json` to prevent ghost server entries, preserving credentials and arguments losslessly on re-enable.
