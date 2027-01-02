# AGENTS.md

## 本地验证

提交或合并改动前，在仓库根目录执行以下本地检查并确认全部通过：

```bash
npm ci
npm run typecheck
node --test tests/*.test.mjs
node scripts/build.mjs
```

## PR 处理规范

处理 PR 时按以下规则执行：

- **有合并价值**：汇总改动摘要、验证结果与风险点后向用户报告，经用户确认后再合并。
- **有合并异议**：直接打回（Request Changes），明确说明异议点与修改要求，让其修改。
- **没有合并价值**：说明原因后直接关闭（Close）。
