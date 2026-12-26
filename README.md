# Hugo Workbench

Write, check, preview and publish a [Hugo](https://gohugo.io) site without leaving Obsidian.

![The dashboard: collections on the left, the posts of one collection on the right](docs/images/dashboard.png)

## What it does

- **Collections.** Your folders as a list, with the titles, order and languages from their `_index.md` files. Create a missing collection page, or move a post to another collection and keep its old address working.
- **Dashboard.** Lists every post. It starts with your site's `mainSections`. Filter by text, draft status, tag, language, missing translation and date. Each row has a button per language to open a page or create the missing translation.
- **Post details.** A sidebar with the draft switch, slug, address, translations, and checks for title, description and required fields. An edit changes that one value and leaves the rest of your front matter as you wrote it.
- **New post.** Pick a folder, language and title. It runs `hugo new content`, so your archetypes apply.
- **Preview.** Runs the Hugo server and shows the current page beside the editor, with build errors.
- **Publish.** Shows every change since the last commit, test-builds the site, commits what you tick, merges new commits from the remote and pushes. Your host, such as GitHub Pages, does the rest.

![A post, its preview and its details side by side](docs/images/preview.png)

## Requirements

- Obsidian 1.7.2 or later, on a computer. It does not run on phones or tablets.
- Hugo 0.140 or later. Without Hugo you can still browse and edit pages.
- Git, only for publishing. The branch must already be connected to a remote, and pushing must work without typing a password.

## Install

1. Download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/Dagwbl/obsidian-hugo-workbench/releases/latest).
2. Put them in `.obsidian/plugins/hugo-workbench/` inside your vault.
3. Restart Obsidian and turn on **Hugo Workbench** under **Settings → Community plugins**.

Click the newspaper icon in the ribbon to open the dashboard. Everything else is in the command palette under "Hugo Workbench".

## Where your site can be

The plugin finds your site when the vault is:

- the site itself,
- a folder inside the site, such as `content`, or
- a larger vault with the site up to two folders deep.

If there are several sites, or yours is somewhere else, set **Site folder** in the settings. The content folder must be inside the vault.

## Collections

Hugo gives two filenames a special meaning, and so does the plugin:

- `_index.md` is the page of a folder. Its `title`, `description` and `weight` name, describe and sort the collection. These files are not listed as posts.
- `index.md` makes its folder one post. Everything else in the folder belongs to that post and is shown as its files.

A warning sign marks a folder that Hugo gives no page, although its neighbours have one. The order is by `weight`, then by title; your theme may sort differently.

![Moving a post: old and new addresses, and the redirect](docs/images/move.png)

**Moving a post** takes its translations and its files along. The old address is added to the post's `aliases`, which is how Hugo makes redirects. This uses the addresses Hugo reports before and after the move, so it works with any `permalinks` setting. If another page points to the old file with a `ref` shortcode and the site stops building, you are told at once. Moving a file in Obsidian's own file list does not add a redirect.

## Settings

| Setting | Default | Notes |
|---|---|---|
| Site folder | Found automatically | The folder with your Hugo config file. |
| Hugo path | Found automatically | Set it if Hugo is somewhere unusual. |
| Server arguments | `--renderToMemory --disableFastRender` | Added to `hugo server -D -F`. Without `--renderToMemory`, drafts are written to the folder your site is published from. |
| Translated folders | Your `mainSections` | Where the dashboard points out missing translations. `*` means everywhere. |
| Required fields | `title, date` | A missing one is shown as a problem. |
| Longest title | 60 | Chinese, Japanese and Korean characters count as two. |
| Longest description | 160 | Counted the same way. |

## Publishing

![The publish window, with changed pages, images and other files](docs/images/publish.png)

Only what you tick is committed. Drafts, and files that are not content, start unticked. **A pushed draft is not on your site, but anyone who can see the repository can read it.**

If the remote changed the same lines as you, the merge is undone and your commit stays on your computer. Merge with Git, then publish again. The plugin never force-pushes.

## Privacy and access

- **Programs.** It runs `hugo` and `git` on your computer.
- **Files outside the vault.** To find your site it looks for a Hugo config file in the folders above the vault. If your site is larger than the vault, Hugo reads all of it, and publishing can commit files from all of it.
- **Network.** Publishing contacts the Git remote you set up, and nothing else. The preview is a local server, but your pages may load outside content as they do in a browser, and Hugo may download modules or data your site asks for.
- No telemetry, no accounts, no ads.

## Limits

- YAML and TOML front matter can be edited. JSON can only be read, so moving such a post adds no redirect.
- Comments inside an `aliases` list are lost when a redirect is added to it.
- A post is in one collection, the folder it is in. Hugo's `series` and other taxonomies are not shown.
- Only `.md` files are listed.
- Translations are matched by filename (`post.fr.md`) or language folder. Hugo's `translationKey` field is not read.
- Preview does not properly support sites with a separate domain for each language.
- If Obsidian crashes or is force-quit during a preview, the Hugo server keeps running until you stop it.
- Windows and Linux are new and less tested than macOS. Please [report problems](https://github.com/Dagwbl/obsidian-hugo-workbench/issues).

## Development

```bash
npm install
npm run dev     # rebuild on change
npm test        # needs Hugo and Git
npm run lint
```

To release, set the same version in `manifest.json`, `package.json` and `versions.json`, commit, and push a tag with that version.

## Credits

The idea, and parts of the approach, come from [Front Matter CMS](https://github.com/estruyf/vscode-front-matter) by Elio Struyf. [MIT licensed](LICENSE). Not affiliated with Obsidian or Hugo.
