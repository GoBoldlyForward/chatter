# Changelog

## 0.2.0 — 2026-05-23

Live anchoring. Comments now survive edits to the surrounding text — no more
manual re-anchoring after a typo fix.

### Added
- **Live anchoring via `MutationObserver`.** Every text edit inside a
  `[data-chatter]` element is diffed (common-prefix / common-suffix) and
  comment offsets are shifted to follow. Insertions before a comment shift
  it forward; insertions after leave it alone; insertions *inside* grow the
  comment's range and update its stored quote so the sidebar reflects the
  current text. Boundary insertions (cursor exactly at the start or end of
  a highlight) are treated as outside the highlight, matching Google Docs.
- **Fuzzy recovery.** When offsets stop matching the quoted text — e.g.
  after a destructive paste, a backend round-trip with a stale snapshot, or
  a partial-overlap edit — the comment falls back to searching for its
  quoted text in the current document. If found, it relocates (closest
  match to original position wins). If not, it's marked `orphaned: true`,
  rendered in the sidebar with a red **Orphaned** badge, and skipped from
  highlight rendering until the text comes back.
- **`chatter-orphaned` thread styling** + `chatter-orphan-badge` for the
  badge. Orphans sort to the bottom of the sidebar.

### Changed
- `init()` is now idempotent across `Chatter.import()` — previously it
  leaked a `MutationObserver` per call, which caused offset adjustments to
  double-apply. Per-element state lives in a `WeakMap` controller and
  `import()` calls the existing controller's `refresh` instead of
  re-initializing.

### Known v0.2 limitations
- Overlapping comments produce nested `<mark>` elements (rendering is
  correct, but the deeper highlight wins visually).
- Storage is a single browser only — no sync until you wire up the hooks.
- Recovery is exact-string only. Substantial in-place rewrites that change
  the quote *and* don't leave a verbatim copy elsewhere will orphan the
  comment; the user can delete it from the sidebar.

## 0.1.0 — 2026-05-23

Initial release. Vanilla-JS comments for any `contenteditable` element —
no framework, no build step, no backend.

### Features
- Auto-init on any element matching `[data-chatter]`. Pair with
  `contenteditable="true"` for editable docs, or leave it static for
  read-only review.
- Select text → a floating 💬 chip appears at the selection → click to open
  an inline composer popover and write a comment.
- Selections are anchored as character offsets into the element's plain
  text, then re-wrapped in `<mark class="chatter-highlight">` on every render —
  formatting changes elsewhere in the doc don't invalidate anchors.
- Threaded sidebar auto-injects next to the commentable element. Each
  thread shows the quoted text, author, relative timestamp, comment body,
  and **Resolve / Delete** controls. Click a highlight to focus its
  thread.
- Persistence in `localStorage` by default, keyed by the element's `id`
  (or `data-chatter-key`, or a generated CSS path).
- Keyboard: `Cmd/Ctrl + Enter` to submit, `Esc` to cancel the composer.
- Hooks: `Chatter.onCommentAdd`, `onCommentUpdate`, `onCommentDelete`
  fire after the local write — wire them to ship comments to a backend.
- API: `Chatter.init(el)`, `initAll()`, `clear(key)`, `export()`,
  `import(data)`, plus `Chatter.author` for attribution.

### Package
- Name: `@goboldlyforward/chatter` (scoped, `publishConfig.access: public`).
- License: MIT.
- Files: `chatter.js`, `chatter.css`, `README.md`, `LICENSE`, `CHANGELOG.md`.

### Known v0 limitations
- Editing text inside a commented range shifts character offsets and
  misaligns the anchor. Editing text outside any comment is safe. A
  `MutationObserver` upgrade path is planned.
- Overlapping comments produce nested `<mark>` elements (rendering is
  correct, but the deeper highlight wins visually).
- Storage is a single browser only — no sync until you wire up the hooks.
