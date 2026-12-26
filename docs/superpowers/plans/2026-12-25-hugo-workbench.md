# Hugo Workbench Implementation Plan

> **For agentic workers:** Tasks 1-3 run in parallel. Each task owns only its listed files. Do not commit; the coordinator commits.

**Goal:** Ship v1 of the plugin described in the spec.
**Architecture:** Pure logic in `src/core`, Hugo process access in `src/hugo`, Obsidian code in `src/ui` and `src/main.ts`. Only the last imports `obsidian`.
**Tech Stack:** TypeScript, esbuild, vitest, `yaml`, `smol-toml`.
**Spec:** `docs/superpowers/specs/2026-12-25-hugo-workbench-design.md`

## Global Constraints
- `src/types.ts` and the exported signatures in the stub files are the contract. Do not change them; report a problem instead.
- No new dependencies. No semicolons, single quotes, 2 spaces. Comments only for non-obvious reasons.
- Test first. `npx tsc --noEmit` and your own tests must pass.
- Never write to `/Users/ben/Documents/Blog`. Read-only commands there are fine.

## Review Focus
1. Front matter with comments, CRLF, BOM, quoted dates or a `---` in the body: edits stay surgical (Task 1).
2. Obsidian launched from the Dock has no Homebrew PATH: Hugo is still found (Task 2).
3. Port 1313 already in use: preview follows the URL Hugo prints (Task 2).
4. Obsidian quits or the plugin reloads: no orphan Hugo process (Tasks 2, 3).
5. `about.md` beside `about.en.md`: shown as a conflict, nothing hidden or overwritten (Task 1).

### Task 1: Core
**Files:** `src/core/{frontmatter,pages,checks}.ts`, `tests/core/*.test.ts`
- [ ] `parseFrontMatter`: `---` YAML, `+++` TOML, leading `{` JSON, none. Bad YAML sets `error`, never throws. Dates may be Date objects or strings.
- [ ] `setFrontMatterValue`: splice by the value's range from `yaml.parseDocument`. Tests: `draft: true # wip` keeps its comment; CRLF, BOM and quoted neighbours are byte-identical; nested `draft` untouched; missing key added as the last line; empty value filled; no block creates one; strings such as `yes`, `a: b` or `2025` are quoted so they stay strings; throws on TOML, JSON, invalid YAML and list values.
- [ ] `translationSkeleton`: source block with `draft: true`, then a blank line.
- [ ] `buildPage`: suffix counts only if it is a configured language (`v1.2.md` has none). Else per-language content dir, else default language. `translationKey` is relative to that content dir, no suffix or extension. `date` keeps the written calendar day, with no timezone shift. String or list `tags`.
- [ ] `translationStatus`, `translationPath`: `posts/a.md` (default en) to zh is `posts/a.zh.md`; `about.md` + `about.en.md` conflict.
- [ ] `filterPages`: text matches title and path, case-insensitive; folder `posts` includes `posts/note` but not `posts2`; `missingLanguage` drops pages having that language.
- [ ] `checkPage`: missing required field is an error; over-limit title or description and missing description are warnings; ok results included; CJK counts 2. `slugify('Héllo, World!')` is `hello-world`; `slugify('AI 时代')` is `ai-时代`.

### Task 2: Hugo
**Files:** `src/hugo/{cli,server}.ts`, `tests/hugo/*.test.ts`
- [ ] `findHugo`: configured path must be executable, else null. Otherwise PATH, then `/opt/homebrew/bin`, `/usr/local/bin`, `/usr/bin`, `/snap/bin`, `~/go/bin`, `~/.local/bin`, and Windows equivalents.
- [ ] `parseHugoList`: real CSV parsing by header name (quoted commas, newlines, doubled quotes), forward slashes.
- [ ] `parseHugoConfig`: Hugo lowercases keys (`baseurl`, `defaultcontentlanguage`, `languages.x.contentdir`). No languages gives one entry for the default.
- [ ] `previewUrl`: `https://h.io/sub/en/a/` with base `https://h.io/sub/` and server `http://localhost:1313/sub/` gives `http://localhost:1313/sub/en/a/`. Handles missing trailing slashes.
- [ ] `HugoCli`: `execFile` with argument arrays, never a shell. `cwd` is the site root. `newContent` strips the content dir, checks for an existing file first, and rejects absolute paths and `..`.
- [ ] `HugoServer`: spawns `hugo server -D -F` plus extra args. State follows output split across chunks. Build errors set `error` while still running; a later rebuild clears it. `stop` escalates to SIGKILL after 3 s. `start` during `stop` works.
- [ ] Integration tests with the installed Hugo on a bilingual temp site: list, config, newContent, a busy 1313, break and fix a template, stop leaves no process.

### Task 3: Interface
**Files:** `src/main.ts`, `src/ui/*.ts`, `styles.css`, `README.md`
- [ ] `PageStore`: loads site, list and files; updates on vault create, modify, delete and rename; debounces the Hugo list refresh (2 s); survives a missing Hugo.
- [ ] Dashboard view (main tab), sidebar view (right leaf), preview view (iframe, split right), new post modal, settings tab (Hugo path, server args, required fields, limits), ribbon icon and commands.
- [ ] Edits go through `vault.process` with `setFrontMatterValue`. New files wait for Obsidian to index them, then open.
- [ ] Server killed on `onunload` and on the workspace `quit` event. Preview follows the active post if that toggle is on.
- [ ] Obsidian CSS variables only; keyboard reachable; empty, loading and error states have plain copy.

### Task 4: Verify (coordinator and one fresh reviewer)
- [ ] Full tests, build, core run against all of the blog's real files, live run in an isolated Obsidian on a copy of the blog, review findings fixed.
