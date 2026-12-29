# VaultPulse Maintenance Guide

## Module Map

- **MCP Server (Python 3.10+ stdlib only, zero external deps)**:
  - `scripts/server.py` — JSON-RPC entrypoint, tool registry (`open_vaultpulse` model-visible + `vp_*` app-only), CLI args (`--data-dir`, `--vault-dir`, `--config-dir`)
  - `scripts/vp_core/state.py` — runtime paths, settings loader, `file_lock()` (`DATA_DIR/locks/`), `atomic_write_text()`, frontmatter & URL parsing
  - `scripts/vp_core/obsidian.py` — bidirectional Markdown sync for `parking`, read-only parser for `resource`/`blacklist`/`pitfall`, `vault_fingerprint()`
  - `scripts/vp_core/store.py` — SQLite WAL store, incremental Obsidian sync, UI prefs (`scene_theme`/`color_theme`), CRUD & batch ops
  - `scripts/vp_core/workbench.py` — dynamic plugin/Skill/MCP discovery, mode switching, `mcp_vault.json` (`0600`) archiving
- **Frontend (React 19 + TypeScript + Tailwind v4 -> single-file `scripts/app.html`)**:
  - `frontend/src/api/` — `schema.ts` (zero-dep runtime validators) + `schema.test.ts`, `client.ts`, `mcpBridge.ts`, `useVaultPulse.ts`
  - `frontend/src/state/` — `dispatchMachine.ts` + `dispatchMachine.test.ts`, `useCameraDolly.ts`, `useSafeTimers.ts`, `useStageActions.ts`, `useDialogLightDismiss.ts`
  - `frontend/src/components/` — `ParkingGarage.tsx`, `PostOfficeStage.tsx`, `StageDockAndArchive.tsx`, `WorkbenchDeck.tsx`, `KnowledgeDeck.tsx`, `DetailSheet.tsx`, `ParkVehicleDialog.tsx`
  - `frontend/src/styles/` — `tokens.css`, `garage.css`, `postoffice.css`, `workbench.css`, `motion.css` (imported by `index.css`)

## Standard Commands

```bash
# 1. Backend E2E + UI static gate tests
python3 -m unittest discover -s tests -p "test_*.py" -v

# 2. Frontend zero-dep unit tests (Node 22+)
cd frontend && npm test

# 3. Build single-file MCP App bundle (NEVER use plain `vite build` for release/plugin sync)
cd frontend && npm run build:plugin

# 4. Sync local installed plugin (must include vp_core/)
rm -rf "$HOME/.gemini/config/plugins/vaultpulse/scripts/vp_core" && \
cp -r scripts/server.py scripts/app.html scripts/vp_core "$HOME/.gemini/config/plugins/vaultpulse/scripts/"
```

## Non-Negotiable Guardrails

1. **Zero Personal Data in Public Repo**: Never commit local user paths, emails, tokens, or personal `settings.json` presets. Keep personal overrides in `${PLUGIN_DATA}/settings.json`.
2. **Atomic & Safe File Writes**: Sensitive config files (`config.json`, `mcp_config.json`, `mcp_vault.json`) must use `file_lock()` + `atomic_write_text(..., mode=0o600)`. Lock files live strictly under `DATA_DIR/locks/` — never drop `.lock` files into user vaults or config dirs.
3. **Obsidian Write Boundary**: Only `kind=parking` writes back to Markdown; `resource` / `blacklist` / `pitfall` remain strictly read-only.
4. **CSP & Bundle Hygiene**: `scripts/app.html` must stay self-contained with zero external `<script>`/`<link>` URLs and pass `tests/test_ui_gate.py` + `.git/hooks/pre-commit` (never `--no-verify`).
5. **Cross-Session Continuity**: Use semantic small commits (`feat:` / `fix:` / `refactor:` / `perf:` / `test:`) so `git log --oneline -n 15` serves as live history; update `docs/architecture.md` and this `AGENTS.md` whenever modules, commands, or contracts change.
