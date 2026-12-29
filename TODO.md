# VaultPulse 优化清单

- [x] 1. 后端安全与原子性加固（`0600` 权限锁、`fcntl.flock` 并发读写锁、修复 `chrome-devtools-plugin` 预设被硬编码覆写 Bug）
- [x] 2. 后端模块化拆分（将 1,741 行 `scripts/server.py` 拆分为 `scripts/vp_core/` 纯 stdlib 包，保持零依赖与全量兼容）
- [ ] 3. 前端去重、定时器清零与体验升级（`useSafeTimers` 清理全部 19 处定时器泄漏、抽离车场/邮局共享组件、拆分 2,443 行 CSS、增加 Undo 撤销 / 领域快筛 / 快捷键）
- [ ] 4. 包体瘦身与渲染优化（4 张背景 WebP 质保压缩、剔除多余 `backdrop-filter` 合成层）
- [ ] 5. 全栈验收（后端 E2E + 前端 Vitest 单测 + UI 静态门禁 + 窄/宽屏 DOM 真机探测）并合并上线
