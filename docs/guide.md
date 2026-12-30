# Hugo Workbench guide

[Back to the README](../README.md)

## Where your site can be

The plugin finds your site when the vault is:

- the site itself,
- a folder inside the site, such as `content`, or
- a larger vault with the site up to two folders deep.

If there are several sites, or yours is somewhere else, set **Site folder** at the top of the settings. The content folder must be inside the vault.

## Home page and post types

The home page lists your posts, starting with those from your `mainSections`. Choose **New post** or a writing shortcut at the top. Shortcuts move to their own line when space is tight. Click the collection name above the list to pick another one.

The top toolbar has a left toggle for the calendar and taxonomies and a right toggle for writing shortcuts, site totals and post details. In narrow panes the right panel opens below the list.

**Continue** opens the most recently modified draft in editing mode. **Recently edited** links to up to five other posts across the site. Scroll the list if the pane is short. Each section hides when empty, and the shortcuts stay in place when you filter the post list.

Both sections use the local file modification time, so a sync or Git checkout can change the order. Timestamps show elapsed time for today's edits, **Yesterday** for the previous calendar day, and a date for older edits. Hover over a timestamp for the exact local date and time.

**Site overview** shows the post and Markdown file totals in a footer. Expand it for counts by status and language. The post total counts translations of the same post together, and the table counts their files separately. Filtering the list leaves these totals unchanged.

Each row shows the title and status above the date and folder path relative to the Hugo content folder. Language buttons fill a two-row grid from top to bottom, then across. Hover over the path to see the filename. Click the title to write, the folder to filter the list, or the rest of the row to inspect the post. Click blank space in the middle pane to clear the selection. Remove a date, language or taxonomy filter with its × button. **Clear filters** resets the whole list.

- **The calendar** shows one dot per post, switching to a number for four or more posts on the same day. It covers every folder. A post and its translations count as one. Click a day to list its posts, and again to see all of them. In a narrow pane, use the top-left toggle to open the full calendar and taxonomy lists below the search bar.
- **Categories, Series and Tags** drill down in that order. Changing a category clears the series and tags. Changing a series clears the tags. Selected tags add up. Terms are sorted by match count, with **Uncategorized** and **Unassigned** at the bottom of their lists. Click a heading or its search icon to look up a term. The icon switches to refresh when there is a search or filter to clear. Refresh clears the search in that section and the selected filters at that level and below. Use the top-left toggle to open the panel, or find the terms under **Filters**.
- **Details** lets you edit the title, draft status, publication time and slug beside the list, or below it when there is less room. You can see the collection, translations and address here too. Expand **Checks** when you want to review findings. Under them you can read its description and how its text starts, without opening it. Shortcodes appear as you typed them. With the keyboard, Space on a title opens the details, Up and Down go to the next post, and Escape closes them.
- **Categories, series and tags** can be edited in Home details and the post sidebar. Click the pencil beside a taxonomy, pick an existing term or type a new one and press Enter. Use × to remove a term from this post. Choose **Save** to apply the list or Escape to cancel. Names can include spaces and commas. Lists with comments inside them should be edited in the note.
- **Translations** are available in post details. A language button opens that version directly. **+ fr** opens the draft form with French selected.

The left column shows the taxonomies your site has. Hugo starts with categories and tags. For series, add it in your site's settings and name the other two as well, since your list replaces Hugo's:

```toml
[taxonomies]
category = 'categories'
series = 'series'
tag = 'tags'
```

When you first open Home, choose a source for post shortcuts:

- **Hugo archetypes** shows named Markdown templates that Hugo can use, such as `archetypes/letter.md`. Workbench suggests a matching content folder or the first main section. You can choose another folder before creating the post. The generic `default.md` template and directory bundle templates do not appear as shortcuts.
- **Content folders** shows shortcuts based on posts and collection pages in the first two levels under the content directory. Dated archive folders are grouped under their parent.
- **Custom only** shows only the shortcuts you created yourself.

Change your choice under **Post shortcut source** in Hugo Workbench settings. Use **Detected post types** to edit a shortcut or **Custom post types** to add one yourself. Saving an edit makes the shortcut a custom post type and replaces the detected version. Custom shortcuts remain available in every mode. If you delete the custom shortcut, Workbench can detect the original again.

| Field | Example | Notes |
|---|---|---|
| File | `diary/{{YYYY}}/{{YYYY-MM-DD}}` | Inside the content folder. `{{title}}` is the title. Anything else in `{{ }}` is a date in [Moment's format](https://momentjs.com/docs/#/displaying/format/). |
| Archetype | `diary` | Uses `archetypes/diary.md`. Empty lets Hugo choose by folder. |
| Ask for a title | Off for a diary | When off, the button opens the page, or creates it if there is none in any language. |
| Add text as | `### {{HH:mm}} {{text}}` | Adds a second button that puts your text at the end of the page. |

Each type also gets commands, so you can give it a hotkey.

**Give post a folder for its files** turns `trip.md` into `trip/index.md`, with its translations. Images you put in that folder belong to the post.

## Translations

By default, Workbench pairs files by their paths inside each language’s content folder, accounting for suffixes like `trip.fr.md`. To use different names or folders, give every version the same top-level `translationKey`. For example, add `translationKey: summer-trip` in YAML or `translationKey = "summer-trip"` in TOML to both `content/travel/trip.md` and `content/notes/voyage.fr.md`.

Keys match exactly, including capitalization and spaces. Search for a key on the home page or check it in post details. The calendar counts the group once.

Choose **Translate post** in post details or run **Hugo Workbench: Translate post** while editing. Pick a language to see the destination before opening or creating a file.

- **Existing** opens the matching translation wherever it lives. With **Edit side by side** on, both versions are editable and the translation gets focus. Workbench reuses the pair when it is already open. Turn this off to open just the translation. Phones always use a single view.
- **New draft** starts with a blank body. Choose **Copy source text** to translate paragraph by paragraph. Enter a translated title or leave the source title in place. Workbench follows your site's language folders and filename suffixes. For a standalone post with a `translationKey`, you can enter a different filename without the language suffix or `.md`.

**Create draft** copies the front matter, including any `translationKey`, and sets `draft` to `true`. Workbench does not translate text automatically or copy image files. Review the slug, URL, aliases, links and image paths before publishing.

Use one file per language for each key. **Problems** and the publication report flag duplicate languages and warn when only some files with matching paths have a key. Workbench groups unkeyed posts separately to keep navigation consistent in both directions. Moving a post brings its translations to the chosen collection and preserves their filenames.

## Collections

Hugo gives two filenames a special meaning, and so does the plugin:

- `_index.md` is the page of a folder. Its `title`, `description` and `weight` name, describe and sort the collection. These files are not listed as posts.
- `index.md` makes its folder one post. Everything else in the folder belongs to that post and is shown as its files.

A warning sign marks a folder that Hugo gives no page, although its neighbours have one. The order is by `weight`, then by title; your theme may sort differently.

On the home page:

- **Click the name of the collection** for a list of all of them. Type to find one by its title or folder name. **New collection…** is at the end.
- **The buttons beside the name** go to the collections inside this one, and the path above it goes back up. A folder in the list of posts is a link to that collection too.

In Obsidian's file explorer, **right-click a folder** of your site for **New post here** and **Rename or move with redirects…**. The second needs a computer.

![Moving a post: old and new addresses, and the redirect](images/move.png)

**Renaming or moving a collection** renames its folder with everything in it. Every published post and collection page in it gets a redirect from its old address. The folder of a post type and other settings of this plugin follow. Your Hugo settings, menus, layouts and archetypes do not, and you are told when that matters. The title is separate: edit the page of the collection to change it.

**Moving a post** takes its translations and its files along. The old address is added to the post's `aliases`, which is how Hugo makes redirects. This uses the addresses Hugo reports before and after the move, so it works with any `permalinks` setting. If another page points to the old file with a `ref` shortcode and the site stops building, you are told at once. Dragging or renaming a file or folder in Obsidian's file explorer does not add a redirect.

## Images and files

Place the cursor in the body of a post in editing mode. Choose **Insert image or file…** above the shortcodes in the writing sidebar, or run **Hugo Workbench: Insert image or file**. Search by filename or folder, or choose a file from your device. Images have thumbnails. Select text in the post first to use it as the initial alt text or link label.

- **This post** lists images and supported attachments in the post’s page bundle, including subfolders. Insert one to reuse it with a relative Markdown path.
- **Site images and files** lists files in the site's standard `static` folder inside the vault. Their links include the site's base path.
- **Elsewhere in the vault** and device imports copy the file beside the bundle’s `index.md`. If the name is taken, the copy gets a number. The original stays in place.

For standalone posts, new copies go to `static/images` if that folder is within the vault. **Published static files can be public even if the post is a draft.** For a local page resource instead, run **Give post a folder for its files** first. Custom mount destinations are outside this picker’s scope.

Check the destination and Markdown before choosing **Insert** or **Copy and insert**. Undoing the Markdown insertion leaves any copied file available for reuse.

## Shortcodes

Type `{{<` in a post to see the shortcodes of your site, its theme and modules, and Hugo itself. Keep typing to find one, and press Enter. `{{%` works too, and is kept: use it when Hugo has to read the text inside as Markdown and the shortcode does not do that itself. A space inside a shortcode offers the parameters that it does not have yet.

The right sidebar has the same shortcodes, below the details of the post. Point at one to see what it takes. A click inserts at the cursor. If you selected text, a shortcode that takes text goes around it, and for any other the selection becomes the first parameter.

- Hugo has no description of a shortcode, so the plugin reads its template for `.Get` and `.Inner`. Parameters that a template passes on to a partial are not seen.
- The first three parameters are filled in. Delete those that you do not need: some templates do not expect an empty one.
- On a phone, modules that are not in the `themes` folder of your vault are left out.
- Hugo's deprecated shortcodes, such as `gist` and `twitter`, are not offered.

## Property actions

Open the menu of one property in a Hugo note and choose the action marked **Hugo**. You can also use a column header or property options in Bases. The picker searches the whole Hugo site in your vault, including posts outside the current Base. Choose a post and check the path before saving.

| Property | Action |
|---|---|
| `draft` | Mark the post as a draft or clear its draft status. This does not push changes. |
| `date`, `publishDate`, `expiryDate` | Set the date and time in your device’s time zone. Workbench saves the time with its UTC offset. A publication date leaves the draft switch alone. Your host still needs to build the site. |
| `slug` | Edit the slug or suggest one from the title. When the address ends with the current slug, you can see an estimate of the new address. No redirect is added. |
| `aliases` | On desktop, run an in-memory Hugo build and see duplicate output paths reported for the whole site. Hugo can miss some collisions, including redirects that overlap a page. |
| `translationKey` | Find other notes with the same key. In Bases, search across keys. |
| Categories, tags and other configured taxonomies | Search by term, post title or path and open a matching post. |

Obsidian Properties exposes YAML fields. For TOML, use the usual Workbench controls. These menus work on existing fields and never edit an entire column. If a field changes while the dialog is open, reopen it before saving.

## Folder notes

Turn on **Open folder notes** in the settings, and a click on a folder in Obsidian's file explorer opens the note of that folder. This replaces a separate folder note plugin, so turn that one off first: with both on, they compete for the same click.

In your content folder, a folder's note is its `index.md` or `_index.md`, in the default language if there is one. Everywhere else, and in content folders without an index file, it is the note with the name you set, such as `Ideas/Ideas.md`.

- Folders with a note are underlined. **Folders with a note** in the settings makes them bold, italic or bold italic instead, or leaves them as they are. The note itself is left out of the list. Other languages stay listed.
- A click also unfolds a closed folder. To fold it, click the arrow.
- Ctrl-click (Cmd on a Mac) or middle-click opens the note in a new tab.
- A folder in the path above a note opens its note too.
- The tab of a folder note shows the name of the folder, as every index file has the same name.
- To give a folder a note, Ctrl-click it (Cmd on a Mac), or right-click it and choose **Create folder note**. The same menu can delete the note.
- A note is renamed along with its folder. Outside your content folder, a folder is also renamed along with its note.
- The command **Open note of this folder** goes from a note to the note of its folder, and from there to the folder above.

| Setting | Default | Notes |
|---|---|---|
| Folders with a note | Underline | How their names look in the file explorer. |
| Note name | `{{folder_name}}` | Can have text around it, or be one name for all folders, such as `README`. |
| Note template | None | Fills in `{{title}}`, `{{date}}` and `{{time}}`. With the Templater plugin on, its commands work too. |
| Create notes automatically | Off | For folders you make in the file explorer, outside your content folder. Folders that arrive by sync are left alone. |
| Excluded folders | None | With everything in them. `*` is any text, as in `*/attachments`. |

### Overviews

**Insert folder overview** adds a list of what is in a folder. It stays up to date by itself.

````markdown
```folder-overview
folderPath: ""
depth: 3
includeTypes: [folder, markdown]
sortBy: name
sortByAsc: true
```
````

An empty `folderPath` is the folder of the note. `includeTypes` can also have `canvas`, `base`, `pdf`, `image`, `audio`, `video`, `other` or `all`; `sortBy` can be `created` or `modified`. `title` with `showTitle: true`, `showEmptyFolders` and `showFolderNotes` work as well. Blocks made by the Folder notes plugin keep working, always as a list. Overviews are for Obsidian only: on your site, the block shows as text.

## Hidden files

A site has many folders you never write in. Turn on **Hide Hugo's own files** under **Settings → Hugo Workbench → Hidden files** to leave them out of Obsidian's file explorer: `archetypes`, `assets`, `config`, `data`, `i18n`, `layouts`, `node_modules`, `resources`, `themes`, the folder your site is built to, and files such as `hugo.toml`. Your content and `static` stay.

To hide anything else, right-click it and choose **Hide in file explorer**. This also works with several files selected. You can edit the list under **Also hide**:

| Example | Hides |
|---|---|
| `Notes/Archive` | That file or folder, with everything in it. Paths start at the top of the vault and include the ending of a file, as in `Notes/Old.md`. |
| `*.pdf` | Every PDF. `*` is any text. |
| `!layouts` | Nothing: `!` keeps something visible that another rule hides. The last rule that fits counts. |

The command **Show or hide hidden files** shows them faded, until you use it again or restart Obsidian. Right-click one then and choose **Stop hiding** to keep it visible. The list follows a file or folder that you rename or move.

Hidden files are only left out of the file explorer. Links, search and Hugo still find them.

## Phones and tablets

There is no Hugo or Git on a phone or tablet, so the preview, publishing, moving posts and page addresses are left out. The rest works, including the checks of your text, the home page, post types and folder notes.

- The languages and folders of your site come from your computer, if you sync the plugin's settings. Otherwise they are read from the Hugo config file, if it is in the vault. Settings from a theme are not known then.
- New posts use your archetype if it is in the vault and only uses the date, the filename and a title made from it. Otherwise they start with a title, a date and `draft: true`.

## What looks different on your site

Obsidian has syntax that Hugo does not know. Hugo builds such a post without an error, so the plugin looks for it. You see what it finds in the post details under **Different on your site**, and in the publish window. It warns, but never stops you.

| Found | On your site | Converted for you |
|---|---|---|
| `[[note]]` | Plain text | Yes, to a Markdown link |
| `![[image.png]]` | Plain text | Yes. The image is copied next to the post, unless it is in `static` |
| `![[note]]` | Plain text | No |
| `%% comment %%` | **Readers can see it** | No. Delete it or move it to another note |
| `==highlight==` | Plain text, unless `markup.goldmark.extensions.extras.mark` is on | No |
| `> [!note]` | A plain quote, unless your theme has a template for it | No |
| `[text](note.md)`, `![](image.png)` | A broken destination if Hugo cannot find the file | When a replacement is known |
| `[text][ref]`, `![photo][ref]` | A broken destination in a shared Markdown reference | Review the definition by hand |
| `<a href="…">`, `<img src="…">` | Raw HTML bypasses Markdown render hooks | Review the attribute by hand |
| `[text](#heading)`, `[text](post.md#heading)` | A missing section in this page or another | Review the suggested heading ID |

**Convert links and images for Hugo** shows every change before it is made. It is a command, and a button in both places. A post without a folder of its own has to get one before images can go with it; the window offers that. Links stay normal Markdown links if your Hugo understands them. Otherwise they become `relref` shortcodes, which work on your site but cannot be clicked in Obsidian.

The checker reads local Markdown references, including collapsed and shortcut forms with a definition. It checks headings against the note text, including repeated headings, explicit IDs and HTML anchors. Known page addresses and file links such as PDFs are checked too. An Obsidian block reference stays untouched because dropping the block ID would change the destination.

On desktop the checker uses Hugo’s mounts, including theme and module files in `static` and `assets`. A static image at `static/images/photo.png` on a site under `/blog/` typically needs the address `/blog/images/photo.png`. Inline fixes keep query strings, fragments and titles. If a query cannot safely be carried into a shortcode, use a manual edit.

Code, math and shortcodes are skipped. The plugin looks for templates in your site and in `themes`; if your theme comes from somewhere else, callouts and links to notes are assumed to work. If you do not want to hear about something, click the bell next to its warning in the post details. To hear about it again, reset it at the end of the settings page.

## Problems

On Hugo home, choose **More options → Check site for problems** or run **Hugo Workbench: Check site for problems**. Results open in a separate tab. After editing a post, choose **Check again** to refresh the list. **Cancel** stops a running check.

- **Hugo** runs a publication build in memory on your computer. It reports build errors and warnings, including duplicate output paths and missing theme translations. It uses your site's templates and render hooks. It never pushes changes.
- **Content** checks the Markdown of indexed pages, including drafts. Checks you turned off stay off. **Review link and image fixes** shows proposed changes for one file before you apply them.
- **Properties** checks front matter, required fields and title and description lengths.
- **Translations** flags conflicts and missing languages in the folders you expect to translate.
- **Workbench** reports files it could not read and connection problems. On mobile only the vault checks run.

Choose **Errors** or **Warnings** to narrow the list, select a source, or search by file or message. Click a finding for a Markdown file in your vault to open it. When Hugo reports a line and column, Workbench jumps there. Other messages, including template errors outside the vault, appear under **Site build**.

A successful build can still have warnings or problems found by Workbench. The panel reads positions from Hugo messages such as those produced by a link or image render hook using `.Position`. It does not install hooks, change themes or check external websites.

## Scheduled and expired posts

A post with a `date` or `publishDate` in the future is **scheduled**, and one past its `expiryDate` is **expired**. Hugo leaves both out, unless your site sets `buildFuture` or `buildExpired`. A scheduled post goes online the first time your site is built after its date. If your host only builds when you publish, publish again then.

## Publishing

![The publish window, with changed pages, images and other files](images/publish.png)

Click the gear next to **Publish** to open Hugo Workbench settings. Under **Publish**, enter your **Testing site URL** and **Public site URL**. Publish shows links to those sites after a push or when there is nothing to push. These links do not change the Git remote or the deployment host.

Only ticked changes go into the new commit. Earlier unpushed commits travel with it. Workbench refreshes Hugo’s page list before choosing files. Drafts, including inherited drafts, and pages with an unknown status start unticked. **Anyone with repository access can read a pushed draft.** Hugo normally omits drafts unless the build includes them.

Check the selection and edit the commit message in the same window. The summary distinguishes new pages from updates. Changing the selection automatically refreshes the report. Editing the message alone keeps the current report.

- Expand **Build passed** or **Build failed** for details. Workbench checks the selected notes. For a vault-wide scan, open [Problems](#problems). Clicking a linked finding closes the window and opens the note.
- Hugo builds the whole local site in memory, including unticked changes. Check the excluded files, especially images and configuration. Your host may build a different result.
- If files or Git history change during review, refresh the selection and check it again.

The checks do not stage, commit or push files. Only **Publish to…** starts publishing. If the build failed or a selected page has unknown status, the button reads **Publish anyway**.

If the remote changed the same lines as you, the merge is undone and your commit stays on your computer. Merge with Git, then publish again. The plugin never force-pushes.

## Settings

![The settings page: the state of your site, folder notes, and your post types](images/settings.png)

Hugo Workbench 0.8.0 requires Obsidian 1.16.0 or later. Desktop features that use Hugo require Hugo 0.160.0 or later.

The top of the page shows whether your site and Hugo were found. If they were not, it says what to do, and fields for **Site folder** and **Hugo path** appear. To choose another site or Hugo when all is well, click the icon next to it. Each computer keeps its own Hugo path, even if you sync your settings.

| Setting | Default | Notes |
|---|---|---|
| Open home at startup | Off | Shows your posts when the vault opens. |
| Folder notes | Off | See [above](#folder-notes). The other settings show up once you turn on **Open folder notes**. |
| Hidden files | Off | See [above](#hidden-files). |
| Post shortcut source | Choose a source | Build shortcuts from Hugo archetypes or content folders, or show only custom shortcuts. |
| Detected post types | Depends on the source | Edit any detected shortcut. |
| Custom post types | None | Add your own shortcuts or drag them into the order you want. |

### Rarely needed

These work without being set, so they have no field. You can change them in the plugin's `data.json`. Those that differ from the default are listed at the end of the settings page, where you can reset them.

| Key | Default | Notes |
|---|---|---|
| `requiredFields` | `["title", "date"]` | A page without one of these gets a problem unless the field is ignored. |
| `ignoredPropertyFields` | `["date", "description"]` | Skip these property checks in Publish, Problems, and post details. Does not change front matter or Hugo's scheduling behavior. |
| `titleMax`, `descriptionMax` | `60`, `160` | Where search results cut off a title or description. Chinese, Japanese and Korean characters count as two. |
| `translatedFolders` | `[]` | Where the home page points out missing translations. Empty means your `mainSections`, and `["*"]` means everywhere. |
| `ignoredChecks` | `[]` | Checks of your text to skip. The post details fill this in for you: see [above](#what-looks-different-on-your-site). |
| `serverArgs` | `--renderToMemory --disableFastRender` | Added to `hugo server -D -F`. Without `--renderToMemory`, drafts are written to the folder your site is published from. |
| `hideFolderNotes` | `true` | Leaves a note out of the file explorer when its folder opens it. |
| `folderNotesBeside` | `false` | `true` looks for a folder's note next to it, as in `Ideas.md` beside `Ideas`. The note name needs `{{folder_name}}` then. |
| `folderNoteType` | `md` | What new folder notes are. Can also be `canvas` or `base`. All three open from their folder. |

## Limits

- YAML and TOML front matter can be edited. JSON can only be read, so moving such a post adds no redirect.
- Comments inside an `aliases` list are lost when a redirect is added to it.
- A post is in one collection, the folder it is in.
- Only `.md` files are listed.
- Link checks use local files and known page addresses. They do not fetch websites or verify every generated URL, dynamic HTML attribute, theme transformation or mount filter. Custom heading render hooks and nonstandard heading IDs can disable heading checks. On mobile only synced settings and visible vault files are available.
- Workbench reads `translationKey` directly from each file. It cannot infer keys inherited through a Hugo cascade.
- Preview does not properly support sites with a separate domain for each language.
- If Obsidian crashes or is force-quit during a preview, the Hugo server keeps running until you stop it.
- Windows and Linux are new and less tested than macOS. Please [report problems](https://github.com/Dagwbl/obsidian-hugo-workbench/issues).
