# chatter

Google-Docs-style comments on any `contenteditable` element. Select text, drop a comment, see a threaded sidebar. Persists in `localStorage` by default — no backend required.

## Demo

[goboldlyforward.github.io/chatter](https://goboldlyforward.github.io/chatter/) — select any text in the editor, click the 💬 chip that appears, write a comment.

## What it does

- Auto-mounts on any element matching `[data-chatter]`. Works on a `contenteditable` doc, a static `<article>`, anywhere with text you want to mark up.
- Select text → a floating 💬 chip appears next to the selection. Click it to open an inline composer.
- The selected range is anchored as a character offset into the element's plain text, then re-wrapped in `<mark class="chatter-highlight">` on every render — formatting changes elsewhere don't invalidate anchors.
- **Live anchoring.** A `MutationObserver` watches the editor and a common-prefix/suffix diff shifts comment offsets as you type. Insertions before a comment move it forward; insertions inside grow the range and update the stored quote; insertions after leave it alone. Boundary insertions (cursor exactly at the start or end) stay outside the highlight, matching Google Docs.
- **Fuzzy recovery.** If offsets ever stop matching the quoted text (destructive paste, stale snapshot, partial-overlap edit), the comment searches for its quote in the current document and relocates to the closest match. If the quote is gone, the comment is marked `orphaned: true` and shown in the sidebar with a red **Orphaned** badge; restoring the quote un-orphans it.
- A threaded sidebar auto-injects next to the element. Each thread shows the quoted text, author, relative timestamp, comment body, plus **Resolve** and **Delete** controls. Orphans sort to the bottom.
- Click a highlight to focus its thread.
- Comments persist in `localStorage` by default, keyed by element `id`. Wire up the hooks to ship them to a backend.

No framework, no build step, no backend. Drop in the CSS + JS and add an attribute.

## Install

```bash
npm install @goboldlyforward/chatter
```

Or grab the files directly:

```html
<link rel="stylesheet" href="path/to/chatter.css">
<script src="path/to/chatter.js"></script>
```

## Usage

```html
<div id="doc1" data-chatter contenteditable="true">
  <p>Write here. Select any text and a 💬 chip will appear.</p>
</div>

<!-- sidebar gets injected by the plugin as the next sibling -->
```

That's the whole integration. The plugin auto-inits on `DOMContentLoaded`. Each `[data-chatter]` element gets its own sidebar and its own storage bucket.

## API

```js
Chatter.init(element);     // mount one element
Chatter.initAll();         // re-scan the DOM for [data-chatter]
Chatter.clear(key);        // wipe comments for one element (by id / data-chatter-key)
Chatter.export();          // returns a plain object of all comments
Chatter.import(data);      // bulk-load from export()'s shape
Chatter.author = 'Morgan'; // set the author name on new comments
```

## Comment shape

```js
{
  id:        'chatter_o9ijosg',
  start:     179,             // char offset into element.textContent
  end:       189,
  text:      'yellow sun',    // the quoted text — updated in place when edits happen inside the range
  body:      'Vivid color.',  // the comment itself
  author:    'You',
  timestamp: 1779587841986,
  resolved:  false,
  orphaned:  false,           // set true when the quoted text can't be located in the document
}
```

## Shipping comments to a backend

Chatter is local-only by default. Wire up the hooks to sync:

```js
Chatter.onCommentAdd = async (comment) => {
  await fetch('/api/comments', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(comment),
  });
};

Chatter.onCommentUpdate = (comment) => { /* PATCH */ };
Chatter.onCommentDelete = (comment) => { /* DELETE */ };
```

Hooks fire after the local write, so a failed request doesn't lose the comment — the user still sees it in their sidebar and can retry from `Chatter.export()`.

## Keyboard

- `Cmd/Ctrl + Enter` — submit the comment composer
- `Esc` — cancel the composer
- Click outside the composer to dismiss it

## Storage

Comments are stored in `localStorage` under the key `chatter_v1`, as `{ [elementKey]: Comment[] }`. The element key is its `id`, or `data-chatter-key`, or a generated CSS path as a last resort. To plug in a different store, wire the hooks and skip the local layer (`Chatter.clear(key)` after each write).

## Known limitations

- **Overlapping comments nest `<mark>` elements.** Rendering is correct but the deeper highlight wins visually.
- **Single-browser storage.** Use the hooks for multi-user sync.
- **Recovery is exact-string only.** If you rewrite a quoted phrase such that no verbatim copy of the original remains anywhere in the document, the comment orphans; delete it from the sidebar.

## Requirements

HTML, CSS, and ~6KB of JavaScript. No framework, no build step. Uses the Selection / Range API, `TreeWalker`, and `localStorage`.

## License

MIT — see [LICENSE](LICENSE).
