import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ItemCreateSchema,
  ItemPatchSchema,
  SeedSyncResponseSchema,
  WorkbenchStateSchema,
} from "./schema.ts";

describe("schema runtime validators", () => {
  it("validates ItemCreateSchema and blocks XSS URLs & short titles", () => {
    const ok = ItemCreateSchema.parse({
      kind: "parking",
      title: "  修复动画提前卸载  ",
      category: "前端设计",
      url: "  ",
    });
    assert.equal(ok.title, "修复动画提前卸载");
    assert.equal(ok.url, null);
    assert.equal(ok.priority, "P1");
    assert.equal(ok.status, "open");

    const badUrl = ItemCreateSchema.safeParse({
      kind: "resource",
      title: "Malicious Link",
      category: "工具",
      url: "javascript:alert(1)",
    });
    assert.equal(badUrl.success, false);
    if (!badUrl.success) {
      assert.match(badUrl.error.issues[0].message, /http/);
    }

    const shortTitle = ItemCreateSchema.safeParse({
      kind: "parking",
      title: "a",
      category: "前端设计",
    });
    assert.equal(shortTitle.success, false);
    if (!shortTitle.success) {
      assert.match(shortTitle.error.issues[0].message, /至少 2/);
    }
  });

  it("validates ItemPatchSchema partial updates cleanly", () => {
    const res = ItemPatchSchema.parse({ status: "done", url: "" });
    assert.equal(res.status, "done");
    assert.equal(res.url, null);
    assert.equal(res.title, undefined);

    const invalidStatus = ItemPatchSchema.safeParse({ status: "archived" });
    assert.equal(invalidStatus.success, false);
  });

  it("accepts incremental sync responses with optional skipped flag", () => {
    const skipped = SeedSyncResponseSchema.parse({
      imported: 0,
      total: 12,
      synced_at: "2026-12-30 01:00",
      revision: "123:456",
      open_parking_ids: ["seed-pk-01"],
      skipped: true,
    });
    assert.equal(skipped.skipped, true);
    assert.equal(skipped.total, 12);
    assert.deepEqual(skipped.open_parking_ids, ["seed-pk-01"]);
  });

  it("validates WorkbenchStateSchema structure strictly", () => {
    const st = WorkbenchStateSchema.parse({
      active_mode: "minimal",
      modes: [{ id: "minimal", label: "极简", summary: "base", kits: [], plugins: [], mcps: [] }],
      kits: [{ id: "core", label: "全局", domain: "core", summary: "core", enabled: true, locked: true, skills: [] }],
      units: [{ id: "chrome-devtools", label: "DevTools", domain: "frontend", kind: "mcp", summary: "cdp", enabled: false }],
      config_dir: "/tmp/cfg",
    });
    assert.equal(st.active_mode, "minimal");
    assert.equal(st.units[0].kind, "mcp");

    const bad = WorkbenchStateSchema.safeParse({ active_mode: "x", modes: "nope", kits: [], units: [], config_dir: "/" });
    assert.equal(bad.success, false);
  });
});
