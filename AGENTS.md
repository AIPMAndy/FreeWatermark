# AGENTS.md — FreeWatermark

Free, open-source browser tool for text and logo watermarks. No login. No file upload API.

- Tool: https://aipmandy.github.io/FreeWatermark/
- Repository: https://github.com/AIPMAndy/FreeWatermark (MIT)
- Index: https://aipmandy.github.io/FreeWatermark/llms.txt
- AI Catalog: https://aipmandy.github.io/FreeWatermark/.well-known/ai-catalog.json

## Local example

- Task description (static JSON): https://aipmandy.github.io/FreeWatermark/examples/task.json
- Interactive sample: https://aipmandy.github.io/FreeWatermark/#try=footer
- Synthetic file: https://aipmandy.github.io/FreeWatermark/examples/postcard.png

1. Open the Footer sample, type “Studio 42”, choose PNG and check the bottom of the 1400 × 1000 download. A smaller sample file is available below.
2. For the separate file test, choose the 800 × 480 postcard PNG, select Footer, enter Studio 42 and save as PNG.
3. Check for 800 × 480 px PNG. Download only when requested. Do not send or publish files.

Allow up to 30 MB per image and 90 MB per batch. Each image must fit within 8,500 px per edge and 32 megapixels. Logos must be PNG, JPG or WebP up to 6 MB. If export is unavailable, enter text or select a logo. For size errors, split the batch or resize individual files locally.

Read-only clients can inspect the task and sample without running JavaScript. Open the task link as a separate document. An in-page fetch may be blocked by the tool’s content security policy. Editing needs a browser with Canvas. Do not send a POST request. The links contain settings only. Use a fresh local tab and never replace a user draft.

[示例结果 / Reference output](https://aipmandy.github.io/FreeWatermark/examples/postcard-marked.png) · 800 × 480 px PNG
