# Hugo Workbench

An Obsidian plugin for writing a [Hugo](https://gohugo.io) site. The vault folder must be the root of the site. Desktop only.

## What it does

- **Dashboard.** Starts with your site's `mainSections`; every other page is one filter away. Filter by text, folder, draft status, tag, language, missing translation and date. Each row has a button per language: open the page, create a missing translation, or see files that clash. A new translation copies the front matter, is marked as a draft and has an empty body.
- **Post details.** A sidebar for the open page: draft switch, slug, address, translations, and checks for required fields and for title and description length. An edit changes that one value and leaves the rest of the front matter as you wrote it.
- **New post.** Pick a folder, language and title. The plugin runs `hugo new content`, so your archetypes apply.
- **Preview.** Runs the Hugo server and shows the current page beside the editor, with build errors.
- **Publish.** Lists every change since the last commit, with new pages, drafts and other files marked. It test-builds the site, commits what you tick, brings in new commits from the remote and pushes the current branch. Your host, such as GitHub Pages, does the rest. Drafts start unticked.

Open these from the command palette. The ribbon icon opens the dashboard.

Page addresses and languages come from Hugo. Without Hugo you can still browse and edit pages, but there are no addresses, new posts or preview, and publishing skips the test build.

## Install from source

You need Node.js, and Hugo for everything beyond browsing and editing.

```bash
npm install
npm run build
```

Copy `main.js`, `manifest.json` and `styles.css` to `.obsidian/plugins/hugo-workbench/` in your vault. Restart Obsidian, then turn on Hugo Workbench under **Settings → Community plugins**.

## Settings

| Setting | Default | Notes |
|---|---|---|
| Hugo path | Found automatically | Set it if Hugo is somewhere unusual. |
| Server arguments | `--renderToMemory --disableFastRender` | Added to `hugo server -D -F`. Empty means the default. Without `--renderToMemory`, drafts are written to the folder your site is published from. |
| Translated folders | The site's `mainSections` | Where the dashboard points out missing translations. `*` means everywhere. |
| Required fields | `title, date` | A missing one is shown as a problem. |
| Longest title | 60 | Chinese, Japanese and Korean characters count as two. |
| Longest description | 160 | Counted the same way. |

## Limits

- TOML and JSON front matter can be read but not edited, and cannot be used to create a translation. If your archetype uses TOML, set the title of a new post by hand.
- Only `.md` files are listed.
- Preview does not properly support sites with a separate domain for each language.
- If Obsidian crashes or is force-quit while the preview is running, the Hugo server keeps running until you stop it.
- Translations are matched by filename or language folder. Hugo's `translationKey` field is not read.
- Publishing needs Git, a branch that is already connected to a remote, and a login that works without a prompt. If the remote changed the same lines, you have to merge with Git yourself.
- A pushed draft is not on your site, but anyone who can see the repository can read it.
- Windows is untested.

## Credits

The idea, and parts of the approach, come from [Front Matter CMS](https://github.com/estruyf/vscode-front-matter) by Elio Struyf. MIT licensed; see [LICENSE](LICENSE).
