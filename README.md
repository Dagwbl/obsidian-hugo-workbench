<div align="center">

<h1>Hugo Workbench</h1>

<p><strong>Your Hugo site, run from Obsidian.</strong></p>
<p>Write and organize posts, preview them with your Hugo theme, and publish from Obsidian.</p>

<p>
  <a href="https://github.com/Dagwbl/obsidian-hugo-workbench/blob/main/docs/guide.md">📖 Guide</a>
  ·
  <a href="https://github.com/Dagwbl/obsidian-hugo-workbench/releases/latest">⬇️ Download</a>
  ·
  <a href="https://github.com/Dagwbl/obsidian-hugo-workbench/issues">💬 Issues</a>
</p>

<p>
  <a href="https://github.com/Dagwbl/obsidian-hugo-workbench/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/Dagwbl/obsidian-hugo-workbench?color=8b6cef"></a>
  <a href="https://github.com/Dagwbl/obsidian-hugo-workbench/actions/workflows/test.yml"><img alt="Tests" src="https://github.com/Dagwbl/obsidian-hugo-workbench/actions/workflows/test.yml/badge.svg?branch=main"></a>
  <a href="https://github.com/Dagwbl/obsidian-hugo-workbench/blob/main/LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-blue"></a>
  <a href="https://obsidian.md/download"><img alt="Requires Obsidian 1.16.0 or later" src="https://img.shields.io/badge/Obsidian-1.16.0%2B-8b6cef?logo=obsidian&logoColor=white"></a>
  <a href="https://gohugo.io/installation/"><img alt="Requires Hugo 0.160.0 or later" src="https://img.shields.io/badge/Hugo-0.160.0%2B-ff4088?logo=hugo&logoColor=white"></a>
</p>

<p>
  <a href="https://community.obsidian.md/plugins/hugo-workbench"><img alt="Install in Obsidian" src="https://img.shields.io/badge/Install_in_Obsidian-8b6cef?style=for-the-badge&logo=obsidian&logoColor=white"></a>
</p>

</div>

![The home page: a calendar, categories, series and tags on the left, the list of posts, and the details and text of one post on the right](https://raw.githubusercontent.com/Dagwbl/obsidian-hugo-workbench/main/docs/images/home.png)

> [!NOTE]
> **You need Hugo 0.160.0 or later and Obsidian 1.16.0 or later.** Phones and tablets have no Hugo or Git, so there you can write and organize, but not preview, move posts or publish. Publishing also needs Git, with a branch that is connected to a remote and pushes without asking for a password.

## Overview

A Hugo site is a folder of Markdown files, which makes Obsidian a good place to write one. What is missing is everything around the writing: which posts are drafts, which lack a translation, what the page looks like, and how it gets online. Hugo Workbench adds that.

It asks your own Hugo for addresses, languages and settings instead of guessing them, and it changes only the front matter value you edit. Your posts stay plain files that work without the plugin.

## Features

| Feature | Description |
| --- | --- |
| **Home page** | Resume your latest draft or open one of your five most recently edited posts. See site totals in the compact **Site overview** footer and expand it for counts by language. |
| **Filters** | Narrow the list by text, status, day, language or missing translation. Search Categories, Series and Tags in place, drill down in that order, and reset each level from its heading. Terms appear in count order. |
| **Post types** | Give your diary, notes or recipes their own button and command, with their own folder, filename and archetype. |
| **Quick entries** | Add a timed line to today's diary without looking for the file. It is created if it does not exist. |
| **Collections** | Browse your folders by the titles and order in their `_index.md` files, and create the ones that are missing. Right-click one in the file explorer to start a post in it. |
| **Folder notes** | Click a folder to open its note: `index.md` or `_index.md` in your site, or a name you choose. With templates and overviews. Off until you turn it on. |
| **Hidden files** | Leave themes, layouts, config and other files you do not write in out of the file explorer. Off until you turn it on. |
| **Phone and tablet** | Write posts and diary entries, browse your posts, and use folder notes, without Hugo or Git. |
| **Move with redirects** | Move a post to another collection, or rename or move a whole collection. Translations and images go along, and the old addresses keep working. |
| **Folder for a post** | Turn a post into a folder that holds its images too. Its address stays the same. |
| **Translations** | Open each language from the two-row grid in the post list. Start a draft with a blank body or a copy of the source text, then edit two languages side by side. Link localized filenames and folders with [`translationKey`](docs/guide.md#translations). |
| **Images and files** | Browse page resources, pick a vault or device file, and preview the Markdown before inserting it. |
| **Shortcodes** | Type `{{<` in a post, or pick from the right sidebar. The list has those of your site, its theme and modules, and Hugo itself, with their parameters. |
| **[Property actions](docs/guide.md#property-actions)** | Open the menu of a Hugo property in a note or Bases to change draft status, set dates, edit a slug or find related posts. |
| **Post details** | Click a post on the home page, or open the panel beside a note, to set draft and slug, see the live address, and check the title, description and required fields. |
| **[Problems](docs/guide.md#problems)** | Check the site in memory, filter errors and warnings by file or source, and jump to the affected line in a note. |
| **[Links and images](docs/guide.md#what-looks-different-on-your-site)** | Check Markdown references, HTML links and images, heading anchors, and files supplied by themes. Preview fixes before applying them. |
| **Obsidian syntax** | Find wikilinks, pasted images, comments and broken links that your site would show wrongly, and convert links and images in one step. |
| **New post** | Pick a folder, language and title. Your Hugo archetypes apply. |
| **Live preview** | See the page as your theme renders it, beside the editor. Build errors show up there too. |
| **Publish** | Review selected files, earlier commits and the Hugo build report before confirming a push. |

![A post, its preview, and the shortcodes and details in the right sidebar](https://raw.githubusercontent.com/Dagwbl/obsidian-hugo-workbench/main/docs/images/preview.png)

## Install

Open [Hugo Workbench in the Obsidian directory](https://community.obsidian.md/plugins/hugo-workbench) and add it to your vault. Or, in Obsidian, open **Settings → Community plugins → Browse**, search for **Hugo Workbench**, then install and enable it.

To install it by hand instead:

1. Download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/Dagwbl/obsidian-hugo-workbench/releases/latest).
2. Put them in `.obsidian/plugins/hugo-workbench/` inside your vault.
3. Restart Obsidian and turn on **Hugo Workbench** under **Settings → Community plugins**.

## Quick start

1. Open a vault that is your Hugo site, sits inside it (such as its `content` folder), or contains it. The plugin finds the site by itself.
2. Click the hexagonal H icon in the ribbon to open **Hugo home**. Use the calendar and taxonomy lists to find a post. Click its title to write, click elsewhere in its row to see details, or click blank space in the middle pane to clear the selection.
3. Open a post and click the **Hugo post** icon in the right sidebar to insert shortcodes and see its details. If you closed that panel, bring it back with the command **Hugo Workbench: Open post details**. The command **Hugo Workbench: Open preview** shows the post on your site.
4. When it looks right, choose **Publish…**, check the selected files and inline build report, then confirm the push.

Site not found, or something unusual about your setup? See the [guide](https://github.com/Dagwbl/obsidian-hugo-workbench/blob/main/docs/guide.md).

## Disclosures

> [!IMPORTANT]
> **Programs and clipboard.** The plugin runs `hugo` and `git` on your computer, and nothing else. On a phone or tablet it runs neither. It lists the Markdown files in your vault to find your pages. It writes to the clipboard only when you copy an address, and never reads it.

> [!IMPORTANT]
> **Files outside the vault.** To find your site, it looks for a Hugo config file in the folders above the vault. If your site is larger than the vault, Hugo reads all of it, and publishing can commit files from all of it.

> [!IMPORTANT]
> **Network use.** Publishing contacts the Git remote you set up, and nothing else. The preview is a server on your own computer, but your pages may load outside content as they do in a browser, and Hugo may download modules or data your site asks for. There is no telemetry, no account and no advertising.

> [!IMPORTANT]
> **Drafts in public repositories.** Drafts start unticked in the publish window. A draft you push is not on your site, but anyone who can see the repository can read it.

## Support

[Report a bug or suggest a feature](https://github.com/Dagwbl/obsidian-hugo-workbench/issues). Please include your operating system and Hugo version. The plugin is newer and less tested on Windows and Linux than on macOS, so reports from there help most. Known limits are listed in the [guide](https://github.com/Dagwbl/obsidian-hugo-workbench/blob/main/docs/guide.md#limits).

## Development

```bash
npm install
npm run dev     # rebuild on change
npm test        # needs Hugo and Git
npm run lint
```

To release, update the version in `manifest.json` and `package.json`, update `package-lock.json`, and add the new version and its minimum Obsidian version to `versions.json`. Commit the changes and push a matching tag, or run the Release workflow on GitHub to create the tag.

---

<div align="center">

[MIT](https://github.com/Dagwbl/obsidian-hugo-workbench/blob/main/LICENSE) · [Third-party notices](https://github.com/Dagwbl/obsidian-hugo-workbench/blob/main/THIRD-PARTY-NOTICES.md) · Inspired by [Front Matter CMS](https://github.com/estruyf/vscode-front-matter) by Elio Struyf · Not affiliated with Obsidian or Hugo

</div>
