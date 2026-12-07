---
name: melonbuild-figma-to-code
description: Figma to code / design-to-code skill. Convert single components, large Figma files, or full multi-screen canvases into high-fidelity UI and interactive production apps. Use when implementing or updating components, pages, flows, or interactive apps from Figma. Figma 转代码 Skill：支持单个组件、大稿与整张画布，高还原生成生产级代码与可交互应用，适用于按 Figma 设计稿实现或修改组件、页面与多页流程。
metadata:
  version: 0.3.3
---

# MelonBuild: Implement Figma Designs on Demand

**Scope follows the user's request.** If the user asks for a single component, a partial view, or a specific change, deliver only that part. Implement every supported detail and state within scope completely and with high visual fidelity, while staying fast.

**Production quality applies to this change.** Code must work, stay maintainable, and follow the project's conventions. Base unknown business logic on the existing codebase or the user's instructions; when missing details would block delivery, call out the exact gaps.

MelonBuild gives you two inputs: **design images** (a full-canvas overview plus per-frame previews) so you can see what the design looks like, and an **AST** with exact structure, styles, and exported assets.

Two hard rules:
1. **Query the AST only through `MB`** — never read the raw AST file directly (it can be hundreds of KB).
2. **Use the original image and icon files from the AST** — never substitute icon libraries or characters.

Below, `MB` refers to `<skill-dir>/scripts/mb.mjs`. `prepare` requires CLI 0.1.5 or later. If a compatible version is not installed locally, use `npx -y @melonbuild/cli@^0.1.5 …`. Respond in the user's language.

## When Only Static HTML Is Needed

```bash
melonbuild node-html "<Figma URL>" -q -o <filename>.html --image-dir ./images
```

## Prepare Design Data

```bash
melonbuild prepare "<Figma URL>"
melonbuild prepare "<Figma URL>" --frames 1:608,1:3380 --image-dir <project-assets-dir>
```

- The first command returns the canvas overview and frame catalog. When the URL points to a single frame, it prepares that frame directly. Pass `--all` when the task covers the entire canvas.
- The second command reuses the local AST and overview to prepare the selected frames and assets. In the output JSON, `frames[].preview` is the frame image, `imageMap` maps node IDs to local asset files, and `ast` is the AST query path. Pass `--force-refresh` after the design changes.
- If login is required, ask the user to run `melonbuild login` in their terminal. Exit code `3` means a quota or size limit was exceeded — report the reason and subscription link to the user.

Use `node MB show <ast> <id-or-component…> [--depth N] [--expand]` to inspect structure and styles, and `node MB diff <ast> <A> <B>` to compare two frames. Use `sourceAst` when querying frames outside the prepared subset. See [AST Structure](references/ast.md) and [Style Reference](references/fidelity.md) for field details.

