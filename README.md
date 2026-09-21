# DeepSeek to Obsidian

[简体中文](README.zh-CN.md)

A small, local-first Chrome extension that exports the current DeepSeek web conversation to an Obsidian-friendly Markdown file.

No server, account, API key, cloud sync, or remote processing is required. The extension reads the conversation rendered in the active `chat.deepseek.com` tab and saves it on your computer.

![Exported DeepSeek conversation rendered in Obsidian](docs/images/deepseek-to-obsidian.png)

## Features

- Export the current conversation with one click.
- Use the DeepSeek conversation title as the filename.
- Sanitize characters and reserved names that are invalid on Windows.
- Save through the browser's file picker, with Chrome **Save As** as a fallback.
- Convert visible DeepThink/reasoning content into a collapsed Obsidian callout:

  ```markdown
  > [!thought]- Thought process
  > Visible reasoning content...
  ```

- Preserve fenced code blocks, including language hints, indentation, blank lines, and embedded backticks.
- Restore inline and block LaTeX from rendered KaTeX markup.
- Traverse virtualized long conversations from top to bottom before saving.
- Keep repeated messages when they belong to different turns.
- Work locally with narrow Chrome permissions: `activeTab`, `scripting`, and `downloads`.

## Install

1. Download or clone this repository.
2. Open `chrome://extensions` in Chrome.
3. Enable **Developer mode**.
4. Click **Load unpacked**.
5. Select the repository folder containing `manifest.json`.
6. Optionally pin the extension to the Chrome toolbar.

No build step or Node.js installation is required for normal use.

## Use

1. Open the conversation you want to export on [DeepSeek](https://chat.deepseek.com/).
2. Wait until DeepSeek has finished generating the answer.
3. Expand any visible reasoning section you want included.
4. Click the extension icon.
5. Keep the tab open and avoid scrolling, resizing, or switching conversations while collection is in progress.
6. Choose the destination for the generated `.md` file. For example:

   ```text
   D:\Obsidian\Vault\AI\DeepSeek\
   ```

The extension returns to your previous scroll position after collection. You can cancel from the progress panel or press `Esc`; a cancelled or incomplete traversal is not saved.

## Markdown output

```markdown
# Conversation title

## Me

Question...

## DeepSeek

> [!thought]- Thought process
> Reasoning that was visible on the page...

Final answer with `code`, fenced blocks, and $LaTeX$.
```

The Chinese role labels currently emitted by the extension are `我`, `DeepSeek`, and `思考过程`, matching the target Obsidian workflow.

## Conversation branches

The extension exports only the branch currently displayed by DeepSeek. It does not discover, switch, or merge alternate branches. Switch branches in DeepSeek and export them separately if you need more than one path.

## Privacy and permissions

All conversion happens in the active tab and the extension's local service worker. The extension does not upload, sync, or persist conversation content, and it does not use an API key.

| Permission | Purpose |
| --- | --- |
| `activeTab` | Temporarily access the DeepSeek tab after you click the extension. |
| `scripting` | Run the bundled DOM extractor and long-conversation collector. |
| `downloads` | Open Chrome's Save As flow when the File System Access API is unavailable. |

There are no persistent host permissions or remotely loaded runtime scripts.

## Limitations

- Only `https://chat.deepseek.com` is supported.
- Only the currently selected conversation branch is exported.
- Reasoning is included only when it is rendered and visible on the page; hidden or undisclosed reasoning is never accessed.
- Attachments and the contents of uploaded files are not exported.
- DeepSeek may change its DOM structure. If extraction stops working, please open an issue with the extension version, browser version, and a screenshot that contains no private information.
- The collector verifies the top and bottom, waits for stable content, and checks DOM message indices when available. It cannot recover content the website never provides to the page.

## Development

The runtime has no third-party dependencies. Development tests use Node.js and jsdom:

```bash
npm install
npm test
```

The test suite covers DOM conversion, code blocks, KaTeX, filenames, list selection, long virtualized conversations, repeated messages, delayed rows, cancellation, message-index gaps, and save fallbacks.

## Project structure

```text
manifest.json     Chrome extension manifest
background.js     Toolbar action and save orchestration
extractor.js      DeepSeek DOM to Markdown conversion
collector.js      Long-conversation traversal and validation
save.mjs          File System Access API save flow
tests/            Automated tests
```

## Status

Version `1.1.0` is an early release. It has automated and local browser-fixture coverage, but compatibility still depends on DeepSeek's current web interface. Bug reports and tested DOM fixes are welcome.
