/*!
 * chatter — Google-Docs-style comments on any contenteditable element.
 * Auto-inits on [data-chatter]. Persists in localStorage by default.
 *
 * Drop in:  <script src="chatter.js"></script>
 * Mark up:  <div data-chatter contenteditable="true" id="doc1">...</div>
 */
(function () {
  'use strict';

  const STORAGE_KEY = 'chatter_v1';
  const PREFIX = 'chatter';

  // ---------- Storage ----------
  function loadAll() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {}; }
    catch { return {}; }
  }
  function saveAll(data) { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); }
  function loadFor(key) { return loadAll()[key] || []; }
  function saveFor(key, comments) {
    const all = loadAll();
    if (comments.length === 0) delete all[key]; else all[key] = comments;
    saveAll(all);
  }

  // ---------- Text-offset anchoring ----------
  // We store comments as character offsets into the element's plain text.
  // Robust to formatting changes elsewhere; fragile to text edits inside the
  // commented range. Good enough for v0; upgrade path: MutationObserver to
  // shift offsets on input.
  function offsetOf(root, node, offset) {
    if (!root.contains(node)) return -1;
    if (node.nodeType !== Node.TEXT_NODE) {
      // Range endpoint can be an element; convert by summing text up to child[offset].
      let total = 0;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let cur;
      while ((cur = walker.nextNode())) {
        if (node.contains(cur) && positionOfChild(node, cur) < offset) {
          total += cur.data.length;
        } else if (cur === node || node.contains(cur)) {
          break;
        } else if (!precedes(cur, node)) {
          break;
        } else {
          total += cur.data.length;
        }
      }
      return total;
    }
    let total = 0;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let cur;
    while ((cur = walker.nextNode())) {
      if (cur === node) return total + offset;
      total += cur.data.length;
    }
    return -1;
  }
  function precedes(a, b) {
    return !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  }
  function positionOfChild(parent, descendant) {
    let i = 0, child = parent.firstChild;
    while (child) {
      if (child === descendant || child.contains(descendant)) return i;
      i++; child = child.nextSibling;
    }
    return -1;
  }

  function wrapRange(root, start, end, attrs) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let pos = 0;
    const targets = [];
    let cur;
    while ((cur = walker.nextNode())) {
      const nodeStart = pos;
      const nodeEnd = pos + cur.data.length;
      if (nodeEnd > start && nodeStart < end) {
        targets.push({
          node: cur,
          s: Math.max(0, start - nodeStart),
          e: Math.min(cur.data.length, end - nodeStart),
        });
      }
      pos = nodeEnd;
      if (pos >= end) break;
    }
    targets.forEach(({ node, s, e }) => {
      if (s === e) return;
      let target = node;
      if (s > 0) target = target.splitText(s);
      if (e - s < target.data.length) target.splitText(e - s);
      const mark = document.createElement('mark');
      Object.entries(attrs).forEach(([k, v]) => mark.setAttribute(k, v));
      target.parentNode.replaceChild(mark, target);
      mark.appendChild(target);
    });
  }

  function unwrapAll(root) {
    root.querySelectorAll(`mark.${PREFIX}-highlight`).forEach((m) => {
      const parent = m.parentNode;
      while (m.firstChild) parent.insertBefore(m.firstChild, m);
      parent.removeChild(m);
      parent.normalize();
    });
  }

  // ---------- Floating UI ----------
  let activeChip = null;
  let activePanel = null;

  function clearChip() { if (activeChip) { activeChip.remove(); activeChip = null; } }
  function clearPanel() { if (activePanel) { activePanel.remove(); activePanel = null; } }

  function showChip(rect, onClick) {
    clearChip();
    const btn = document.createElement('button');
    btn.className = `${PREFIX}-chip`;
    btn.type = 'button';
    btn.setAttribute('aria-label', 'Add comment');
    btn.textContent = '💬';
    btn.style.top = `${window.scrollY + rect.top - 36}px`;
    btn.style.left = `${window.scrollX + rect.right + 6}px`;
    btn.addEventListener('mousedown', (e) => e.preventDefault()); // keep selection
    btn.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
    document.body.appendChild(btn);
    activeChip = btn;
  }

  function showPanel(rect, onSubmit) {
    clearPanel();
    const panel = document.createElement('div');
    panel.className = `${PREFIX}-panel`;
    panel.style.top = `${window.scrollY + rect.bottom + 8}px`;
    panel.style.left = `${window.scrollX + rect.left}px`;
    panel.innerHTML = `
      <textarea class="${PREFIX}-input" placeholder="Add a comment…" rows="3"></textarea>
      <div class="${PREFIX}-actions">
        <button type="button" class="${PREFIX}-btn ${PREFIX}-cancel">Cancel</button>
        <button type="button" class="${PREFIX}-btn ${PREFIX}-primary ${PREFIX}-submit">Comment</button>
      </div>`;
    document.body.appendChild(panel);
    activePanel = panel;
    const ta = panel.querySelector('textarea');
    ta.focus();
    const submit = () => {
      const text = ta.value.trim();
      if (text) onSubmit(text);
      clearPanel();
    };
    panel.querySelector(`.${PREFIX}-submit`).addEventListener('click', submit);
    panel.querySelector(`.${PREFIX}-cancel`).addEventListener('click', clearPanel);
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); }
      if (e.key === 'Escape') clearPanel();
    });
  }

  document.addEventListener('mousedown', (e) => {
    if (activePanel && !activePanel.contains(e.target) && !e.target.closest(`.${PREFIX}-chip`)) {
      clearPanel();
    }
    if (activeChip && !activeChip.contains(e.target)) clearChip();
  });

  // ---------- Live anchoring ----------
  // textDiff returns the smallest [start, oldEnd) → [start, newEnd) change region
  // by walking common prefix and common suffix. Cheap (O(n)), good enough for
  // single-edit deltas; for a paste-replace, we get one big change region rather
  // than a granular diff — which is fine, the adjustment is still correct.
  function textDiff(oldText, newText) {
    if (oldText === newText) return null;
    const min = Math.min(oldText.length, newText.length);
    let prefix = 0;
    while (prefix < min && oldText.charCodeAt(prefix) === newText.charCodeAt(prefix)) prefix++;
    const maxSuffix = min - prefix;
    let suffix = 0;
    while (
      suffix < maxSuffix &&
      oldText.charCodeAt(oldText.length - 1 - suffix) === newText.charCodeAt(newText.length - 1 - suffix)
    ) suffix++;
    return {
      start: prefix,
      oldEnd: oldText.length - suffix,
      newEnd: newText.length - suffix,
      delta: newText.length - oldText.length,
    };
  }

  // adjustComment maps offsets through an edit. Boundary insertions (cursor at
  // start or end of a comment) are treated as outside the comment, matching
  // Google Docs. Edits fully inside the comment grow/shrink the range AND
  // update the stored quote so it stays in sync. Partial-overlap and full-cover
  // edits orphan the comment.
  function adjustComment(c, d, newText) {
    if (c.orphaned) return c;
    const { start: s, end: e } = c;
    if (d.oldEnd <= s)            return { ...c, start: s + d.delta, end: e + d.delta }; // before
    if (d.start  >= e)            return c;                                                // after
    if (d.start  >= s && d.oldEnd <= e) {                                                  // fully inside
      const newEnd = e + d.delta;
      if (newEnd <= s) return { ...c, orphaned: true };
      return { ...c, end: newEnd, text: newText.slice(s, newEnd) };
    }
    if (d.start  <= s && d.oldEnd >= e) return { ...c, orphaned: true };                   // covers
    return { ...c, orphaned: true };                                                       // partial overlap
  }

  // recoverByText finds c.text in the current document, picking the occurrence
  // closest to the comment's original position when there are multiple matches.
  function recoverByText(c, text) {
    if (!c.text) return { ...c, orphaned: true };
    const hits = [];
    let from = 0;
    while (true) {
      const i = text.indexOf(c.text, from);
      if (i === -1) break;
      hits.push(i);
      from = i + 1;
    }
    if (hits.length === 0) return { ...c, orphaned: true };
    hits.sort((a, b) => Math.abs(a - c.start) - Math.abs(b - c.start));
    return { ...c, start: hits[0], end: hits[0] + c.text.length, orphaned: false };
  }

  // validateOrRecover is the safety net. If the stored offsets still point at
  // the right text, leave them alone (and un-orphan if they came back). If not,
  // try to relocate by searching for the quoted text.
  function validateOrRecover(c, text) {
    if (c.start < 0 || c.end > text.length || c.end <= c.start) return recoverByText(c, text);
    const slice = text.slice(c.start, c.end);
    if (slice === c.text) return c.orphaned ? { ...c, orphaned: false } : c;
    return recoverByText(c, text);
  }

  // ---------- Per-element controller ----------
  const controllers = new WeakMap();

  function init(root) {
    if (controllers.has(root)) return;
    root.dataset.chatterInit = '1';
    const key = root.id || root.dataset.chatterKey || cssPath(root);

    // Reconcile stored offsets with the current text before first render.
    const stored = loadFor(key);
    const recovered = stored.map((c) => validateOrRecover(c, root.textContent));
    if (recovered.some((c, i) => c !== stored[i])) saveFor(key, recovered);

    let lastText = root.textContent;
    let observer = null;

    const pauseObserver = () => observer && observer.disconnect();
    const resumeObserver = () => {
      lastText = root.textContent;
      if (observer) observer.observe(root, { characterData: true, childList: true, subtree: true });
    };

    const refresh = () => {
      const comments = loadFor(key);
      pauseObserver();
      unwrapAll(root);
      [...comments]
        .filter((c) => !c.orphaned && c.end > c.start)
        .sort((a, b) => b.start - a.start)
        .forEach((c) => {
          wrapRange(root, c.start, c.end, {
            class: `${PREFIX}-highlight${c.resolved ? ` ${PREFIX}-resolved` : ''}`,
            'data-chatter-id': c.id,
          });
        });
      resumeObserver();
      renderSidebar(root, key, comments, refresh);
      bindHighlights(root, key, refresh);
    };

    const handleTextChange = () => {
      const newText = root.textContent;
      if (newText === lastText) return;
      const d = textDiff(lastText, newText);
      if (!d) { lastText = newText; return; }
      const before = loadFor(key);
      const after = before.map((c) => {
        const adjusted = c.orphaned ? c : adjustComment(c, d, newText);
        return validateOrRecover(adjusted, newText);
      });
      saveFor(key, after);
      refresh();
      after.forEach((c, i) => {
        if (before[i] && !!c.orphaned !== !!before[i].orphaned) fireHook('onCommentUpdate', c);
      });
    };

    observer = new MutationObserver(handleTextChange);
    controllers.set(root, { refresh, destroy: () => observer.disconnect() });

    refresh();

    root.addEventListener('mouseup', () => {
      setTimeout(() => {
        const sel = window.getSelection();
        if (!sel.rangeCount || sel.isCollapsed) { clearChip(); return; }
        const range = sel.getRangeAt(0);
        if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) {
          clearChip(); return;
        }
        const a = offsetOf(root, range.startContainer, range.startOffset);
        const b = offsetOf(root, range.endContainer, range.endOffset);
        if (a < 0 || b < 0 || a === b) { clearChip(); return; }
        const [start, end] = a < b ? [a, b] : [b, a];
        const rect = range.getBoundingClientRect();
        const quoted = sel.toString();
        showChip(rect, () => {
          clearChip();
          showPanel(rect, (body) => {
            const comment = {
              id: `${PREFIX}_${Math.random().toString(36).slice(2, 9)}`,
              start, end, text: quoted, body,
              author: window.Chatter?.author || 'You',
              timestamp: Date.now(),
              resolved: false,
            };
            saveFor(key, [...loadFor(key), comment]);
            window.getSelection().removeAllRanges();
            refresh();
            fireHook('onCommentAdd', comment);
          });
        });
      }, 0);
    });
  }

  function bindHighlights(root, key, refresh) {
    root.querySelectorAll(`mark.${PREFIX}-highlight`).forEach((mark) => {
      mark.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = mark.dataset.chatterId;
        const sidebar = sidebarFor(root, key);
        if (!sidebar) return;
        sidebar.querySelectorAll(`.${PREFIX}-thread`).forEach((t) => t.classList.remove(`${PREFIX}-active`));
        const thread = sidebar.querySelector(`[data-chatter-thread-id="${id}"]`);
        if (thread) {
          thread.classList.add(`${PREFIX}-active`);
          thread.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      });
    });
  }

  // ---------- Sidebar ----------
  function sidebarFor(root, key) {
    return document.querySelector(`[data-chatter-sidebar-for="${cssEscape(key)}"]`);
  }
  function renderSidebar(root, key, comments, refresh) {
    let sidebar = sidebarFor(root, key);
    if (!sidebar) {
      sidebar = document.createElement('aside');
      sidebar.className = `${PREFIX}-sidebar`;
      sidebar.setAttribute('data-chatter-sidebar-for', key);
      root.parentNode.insertBefore(sidebar, root.nextSibling);
    }
    sidebar.innerHTML = '';
    if (comments.length === 0) {
      sidebar.innerHTML = `<div class="${PREFIX}-empty">No comments yet.<br><small>Select text to add one.</small></div>`;
      return;
    }
    [...comments]
      .sort((a, b) => {
        if (!!a.orphaned !== !!b.orphaned) return a.orphaned ? 1 : -1;
        return a.start - b.start;
      })
      .forEach((c) => {
      const thread = document.createElement('div');
      thread.className = `${PREFIX}-thread`
        + (c.resolved ? ` ${PREFIX}-resolved` : '')
        + (c.orphaned ? ` ${PREFIX}-orphaned` : '');
      thread.setAttribute('data-chatter-thread-id', escapeAttr(c.id));
      thread.innerHTML = `
        <div class="${PREFIX}-quote">${escapeHtml(c.text)}</div>
        <div class="${PREFIX}-meta">${c.orphaned ? `<span class="${PREFIX}-orphan-badge" title="The quoted text was edited or removed.">Orphaned</span>` : ''}${escapeHtml(c.author)} · ${formatTime(c.timestamp)}</div>
        <div class="${PREFIX}-body">${escapeHtml(c.body)}</div>
        <div class="${PREFIX}-row">
          <button type="button" class="${PREFIX}-link ${PREFIX}-toggle">${c.resolved ? 'Reopen' : 'Resolve'}</button>
          <button type="button" class="${PREFIX}-link ${PREFIX}-del">Delete</button>
        </div>`;
      thread.querySelector(`.${PREFIX}-toggle`).addEventListener('click', () => {
        const updated = loadFor(key).map((x) => x.id === c.id ? { ...x, resolved: !x.resolved } : x);
        saveFor(key, updated);
        refresh();
        fireHook('onCommentUpdate', updated.find((x) => x.id === c.id));
      });
      thread.querySelector(`.${PREFIX}-del`).addEventListener('click', () => {
        saveFor(key, loadFor(key).filter((x) => x.id !== c.id));
        refresh();
        fireHook('onCommentDelete', c);
      });
      sidebar.appendChild(thread);
    });
  }

  // ---------- Utilities ----------
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }
  const escapeAttr = escapeHtml;
  function cssEscape(s) {
    return window.CSS?.escape ? CSS.escape(s) : String(s).replace(/"/g, '\\"');
  }
  function cssPath(el) {
    const parts = [];
    while (el && el.nodeType === 1 && parts.length < 5) {
      let part = el.tagName.toLowerCase();
      if (el.id) { part += `#${el.id}`; parts.unshift(part); break; }
      const siblings = el.parentNode ? [...el.parentNode.children].filter((c) => c.tagName === el.tagName) : [];
      if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(el) + 1})`;
      parts.unshift(part);
      el = el.parentNode;
    }
    return parts.join(' > ');
  }
  function formatTime(ts) {
    const diff = Date.now() - ts;
    if (diff < 60_000) return 'just now';
    if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
    if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
    return new Date(ts).toLocaleDateString();
  }

  // ---------- Public API & auto-init ----------
  function fireHook(name, payload) {
    const fn = window.Chatter && window.Chatter[name];
    if (typeof fn === 'function') {
      try { fn(payload); } catch (e) { console.error(`chatter ${name} hook threw`, e); }
    }
  }

  const Chatter = {
    init,
    initAll() { document.querySelectorAll('[data-chatter]').forEach(init); },
    clear(key) { saveFor(key, []); },
    export() { return loadAll(); },
    import(data) {
      saveAll(data || {});
      document.querySelectorAll('[data-chatter-init="1"]').forEach((el) => {
        const ctrl = controllers.get(el);
        if (ctrl) ctrl.refresh(); else init(el);
      });
    },
    author: 'You',
    onCommentAdd: null,
    onCommentUpdate: null,
    onCommentDelete: null,
  };
  window.Chatter = Chatter;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => Chatter.initAll());
  } else {
    Chatter.initAll();
  }
})();
