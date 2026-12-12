---
name: Library/Document Comments/Document Comments
tags: meta/library
files:
  - documentComments.plug.js
  - editor-annotations.js
  - LICENSE.txt
  - LICENSE-better-result.txt
---

# Document Comments for SilverBullet

Select text, then choose **添加备注 / Add comment** in the selection toolbar or
mobile keyboard bar. Open **本页备注 / Page comments** from the top bar to read
threads and jump to their passages. Click or tap a highlight to read its thread
beside the passage. You can also open it from a margin card on wide screens.

Set your author name in your Space Lua configuration:

```lua
config.set("documentComments.author", "me")
```

```space-lua
local function unchanged(page, source)
  return editor.getCurrentPage() == page and editor.getText() == source
end

command.define {
  name = "Document Comments: Add",
  requireMode = "rw",
  opensInput = true,
  run = function()
    if editor.getCurrentEditor() ~= "page" then
      editor.flashNotification("Open a Markdown page first.", "error")
      return
    end
    local page = editor.getCurrentPage()
    local source = editor.getText()
    local selection = editor.getSelection()
    if selection.from == selection.to then
      editor.flashNotification("请先选中文字 / Select some text first.", "error")
      return
    end
    local note = editor.prompt("添加备注 / Add comment")
    if not note or note:match("^%s*$") then return end
    if not unchanged(page, source) then
      editor.flashNotification("The page changed. Select the text and try again.", "error")
      return
    end
    local author = config.get("documentComments.author", "me")
    local result = system.invokeFunction("documentComments.create", source,
      selection.from, selection.to, selection.text, note, author)
    if result.error then
      editor.flashNotification(result.error, "error")
      return
    end
    if not unchanged(page, source) then
      editor.flashNotification("The page changed. Select the text and try again.", "error")
      return
    end
    editor.dispatch { changes = result.changes }
    editor.save()
    editor.flashNotification("备注已保存 / Comment saved.")
  end,
}

for _, surface in ipairs({ "selection", "mobile" }) do
  markupBar.define {
    surface = surface,
    icon = "message-square-plus",
    description = "添加备注 / Add comment",
    command = "Document Comments: Add",
  }
end

local viewName = "document-comments.page"

local function jumpToComment(id)
  local page = editor.getCurrentPage()
  local source = editor.getText()
  local range = system.invokeFunction("documentComments.find", source, id)
  if range and unchanged(page, source) then
    editor.dispatch { selection = { anchor = range.from, head = range.to }, scrollIntoView = true }
  end
end

local function renderComments()
  if editor.getCurrentEditor() ~= "page" then
    return dom.p { dom.text("Open a Markdown page first.") }
  end
  local items = system.invokeFunction("documentComments.list", editor.getText())
  if #items == 0 then
    return dom.p { dom.text("本页还没有备注 / No comments on this page.") }
  end
  local cards = {}
  for _, item in ipairs(items) do
    local entries = {}
    for _, entry in ipairs(item.thread) do
      table.insert(entries, dom.div {
        class = "dc-thread-entry",
        dom.div {
          class = "dc-comment-meta",
          dom.text(tostring(entry.author or item.author) .. " · " .. tostring(entry.timestamp or item.createdAt)),
        },
        dom.div { class = "dc-comment-text", dom.text(entry.text) },
      })
    end
    local card = dom.article {
      class = "dc-comment-card",
      dom.blockquote { dom.text(item.quote) },
      entries,
      item.status == "resolved" and dom.small { dom.text("已解决 / Resolved") } or false,
      item.range and dom.button {
        type = "button",
        onclick = function() jumpToComment(item.id) end,
        dom.text("定位原文 / Jump to text"),
      } or false,
    }
    table.insert(cards, card)
  end
  return dom.div { class = "dc-comment-list", cards }
end

view.define {
  name = viewName,
  title = "本页备注 / Page comments",
  command = "Document Comments: Page Comments",
  dock = "rhs",
  refreshOnOpen = true,
  followEditor = true,
  widget = widget.new { content = renderComments, refreshOn = { "edit", "navigate" } },
}

actionButton.define {
  icon = "messages-square",
  description = "本页备注 / Page comments",
  command = "Document Comments: Page Comments",
  dropdown = false,
}

local function hiddenMarkup()
  return widget.html(dom.span {})
end

-- Consume only Document Comments blocks. Ordinary SilverBullet comments keep their own renderer.
syntax.define {
  name = "DocumentCommentThread",
  mode = "block",
  startMarker = [[^[ \t]{0,3}<!--co:[A-Za-z0-9]+(?:[ \t]|$)]],
  endMarker = [[-->]],
  startMarkerClass = "dc-thread-source",
  bodyClass = "dc-thread-source",
  endMarkerClass = "dc-thread-source",
  renderClass = "dc-hidden-markup",
  renderWidget = hiddenMarkup,
  renderHtml = function() return "" end,
}

-- Keep the reader and toolbar available even if the browser visual module cannot load.
local ok, reason = pcall(function()
  local visuals = js.importFromSpace("Library/Document Comments/editor-annotations.js")
  visuals.install()
end)
if not ok then js.log("Document Comments visuals:", reason) end
```

```space-style
.dc-hidden-markup,
.sb-lua-wrapper:has(.dc-hidden-markup) {
  display: none;
}

.dc-thread-source {
  opacity: 0.68;
}

.dc-comment-list {
  display: grid;
  gap: 0.7rem;
}

.dc-comment-card {
  border: 1px solid color-mix(in srgb, currentColor 20%, transparent);
  border-radius: 0.5rem;
  padding: 0.65rem;
  overflow-wrap: anywhere;
}

.dc-comment-card blockquote {
  border-inline-start: 3px solid #cb9000;
  margin: 0 0 0.55rem;
  padding-inline-start: 0.5rem;
}

.dc-thread-entry + .dc-thread-entry {
  margin-top: 0.5rem;
}

.dc-comment-meta {
  opacity: 0.75;
  font-size: 0.8em;
}

.dc-comment-text {
  white-space: pre-wrap;
}

.dc-comment-card button {
  margin-top: 0.55rem;
}
::highlight(sb-document-comments) {
  background-color: rgb(225 163 26 / 36%);
  text-decoration: underline;
  text-decoration-color: #b98000;
}

::highlight(sb-document-comments-resolved) {
  background-color: rgb(142 140 132 / 22%);
}

.dc-margin-layer {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  z-index: 3;
}

.dc-comment-popover {
  position: absolute;
  z-index: 4;
  box-sizing: border-box;
  padding: 12px 38px 12px 12px;
  overflow: auto;
  overscroll-behavior: contain;
  overflow-wrap: anywhere;
  font-size: 0.95em;
  color: var(--editor-text-color);
  background: color-mix(in srgb, var(--root-background-color), var(--root-color) 6%);
  border: 1px solid var(--ui-surface-border-color);
  border-radius: 8px;
  box-shadow: 0 5px 18px rgb(0 0 0 / 18%);
}

.dc-comment-popover[hidden] {
  display: none;
}

.dc-comment-popover:focus {
  outline: none;
}

.dc-popover-dismiss {
  position: absolute;
  top: 4px;
  inset-inline-end: 4px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  width: 30px;
  height: 30px;
  padding: 0;
  font: inherit;
  cursor: pointer;
}

.dc-popover-dismiss:hover {
  background: var(--subtle-background-color);
}

.dc-margin-card {
  position: absolute;
  box-sizing: border-box;
  height: 68px;
  padding: 8px 10px;
  display: grid;
  grid-template-rows: auto 1fr;
  align-content: start;
  text-align: start;
  overflow: hidden;
  pointer-events: auto;
  cursor: pointer;
  color: var(--editor-text-color);
  background: var(--ui-surface-section-background-color);
  border: 1px solid var(--ui-surface-border-color);
  border-radius: 7px;
}

.dc-margin-card[data-expanded] {
  visibility: hidden;
}

.dc-margin-card:hover,
.dc-margin-card:focus-visible {
  border-color: #b98000;
}

.dc-margin-card .dc-comment-meta {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.dc-margin-preview {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  overflow-wrap: anywhere;
  font-size: 0.9em;
  line-height: 1.3;
}
```
