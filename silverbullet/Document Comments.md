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
mobile keyboard bar. On desktop you can also press **Ctrl+Alt+C**.
Open **本页备注 / Page comments** from the top bar to read
threads and jump to their passages. On wide screens the margin shows each full
thread beside its passage. Click a highlight to focus the matching card. On
narrow screens tap the highlight to open it. Use the pencil to edit an entry
in place or reply at the bottom of a card. A nonempty reply is saved when
you leave its input field.
Enter saves, Shift+Enter adds a line, and Escape cancels.
Use the trash icon beside a message to delete just that entry. Confirm in
the card or press Escape to cancel. Deleting the last message removes the
highlight and leaves the original passage intact.

Set your author name in your Space Lua configuration:

```lua
config.set("documentComments.author", "me")
```

```space-lua
local function unchanged(page, source)
  return editor.getCurrentPage() == page and editor.getText() == source
end

local visuals
local function canEdit()
  return editor.getCurrentEditor() == "page" and not js.window.client.isReadOnlyMode()
end

-- All inline forms use the note and page captured when their card opened.
local function saveDraft(form, draft, value)
  local changed = "笔记已变动，请保留输入并重新打开备注。 / The note changed. Keep your draft and reopen the comment."
  if draft.mode == "delete" then
    changed = "笔记已变动，未删除。请取消后重新选择。 / The note changed. Cancel and select the entry again."
  end
  if not canEdit() or not unchanged(draft.page, draft.source) then return changed end
  local author = config.get("documentComments.author", "me")
  local result
  if draft.applied then
    -- A previous dispatch succeeded but saving failed. Retry without appending twice.
    if draft.applied ~= value then return changed end
  elseif draft.mode == "create" then
    local selection = draft.selection
    result = system.invokeFunction("documentComments.create", draft.source,
      selection.from, selection.to, selection.text, value, author)
  elseif draft.mode == "reply" then
    result = system.invokeFunction("documentComments.reply", draft.source, draft.id, value, author)
  elseif draft.mode == "delete" then
    result = system.invokeFunction("documentComments.deleteEntry", draft.source, draft.id, draft.index, value)
  elseif draft.mode == "edit" and draft.text ~= value then
    result = system.invokeFunction("documentComments.editEntry", draft.source, draft.id, draft.index, value)
  end
  if result then
    if result.error then return result.error end
    if not form.isConnected or not canEdit() or not unchanged(draft.page, draft.source) then return changed end
    editor.dispatch { changes = result.changes }
    draft.source = editor.getText()
    draft.applied = value
  end
  editor.save()
end

-- Reuse the native shortcut for the margin comment editor.
command.define { name = "Comment: Add", key = "" }

command.define {
  name = "Document Comments: Add",
  key = "Ctrl-Alt-c",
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
    if visuals and visuals.addComment({ page = page, source = source }, selection) then return end
    -- Keep adding available if the browser module is unavailable.
    local note = editor.prompt("添加备注 / Add comment")
    if not note or note:match("^%s*$") then return end
    local failure = saveDraft({ isConnected = true },
      { page = page, source = source, mode = "create", selection = selection }, note)
    if failure then editor.flashNotification(failure, "error") end
  end,
}

-- Keep the other selection tools in their configured order.
local selectionButtons = {}
for _, button in ipairs(config.get("markupBar.selection", {})) do
  if button.command ~= "Comment: Add" then
    table.insert(selectionButtons, button)
  end
end
config.set("markupBar.selection", selectionButtons)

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
  local snapshot = { page = editor.getCurrentPage(), source = editor.getText() }
  local items = system.invokeFunction("documentComments.list", snapshot.source)
  if #items == 0 then
    return dom.p { dom.text("本页还没有备注 / No comments on this page.") }
  end
  local cards = {}
  local writable = canEdit()
  for _, item in ipairs(items) do
    local entries
    if visuals then
      entries = visuals.thread(item, snapshot, writable and saveDraft or nil)
    else
      entries = {}
      for _, entry in ipairs(item.thread) do
        table.insert(entries, dom.div {
          class = "dc-thread-entry",
          dom.div { class = "dc-comment-meta", dom.text(entry.author or item.author) },
          dom.div { class = "dc-comment-text", dom.text(entry.text) },
        })
      end
    end
    local card = dom.article {
      class = "dc-comment-card",
      dom.blockquote { dom.text(item.quote) },
      entries,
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
  local module = js.importFromSpace("Library/Document Comments/editor-annotations.js")
  module.install(saveDraft)
  visuals = module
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

.dc-comment-card > button {
  margin-top: 0.55rem;
}

.dc-thread, .dc-edit-form, .dc-reply-form {
  font: 13px/1.5 system-ui, sans-serif;
}

.dc-thread-entry {
  position: relative;
}

.dc-thread-entry + .dc-thread-entry {
  margin-top: 12px;
}

.dc-comment-meta {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-height: 19px;
  padding-inline-end: 54px;
}

.dc-comment-meta time {
  font-size: 12px;
  opacity: 0.7;
}

.dc-comment-text {
  white-space: pre-wrap;
  margin-top: 2px;
}

.dc-edit-form, .dc-reply-form {
  box-sizing: border-box;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
  margin: 0;
  padding: 8px 10px;
  color: inherit;
  background: color-mix(in srgb, currentColor 7%, transparent);
  border: 1px solid color-mix(in srgb, currentColor 14%, transparent);
  border-radius: 8px;
}

.dc-thread-entry .dc-edit-form {
  margin-top: 4px;
}

.dc-reply-form {
  margin-top: 12px;
}

.dc-edit-form:focus-within, .dc-reply-form:focus-within {
  border-color: #9866eb;
}

.dc-edit-form .dc-edit-input, .dc-reply-form .dc-edit-input {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 0;
  box-shadow: none;
  outline: none;
  resize: none;
  font: inherit;
  line-height: 1.5;
  color: inherit;
  background: transparent;
  field-sizing: content;
  min-height: 44px;
  max-height: min(12rem, 35dvh);
  overflow-y: auto;
}

.dc-reply-form .dc-edit-input {
  min-height: 26px;
}

.dc-edit-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}

.dc-thread button.dc-icon, .dc-edit-actions button.dc-icon {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  padding: 0;
  margin: 0;
  border: 0;
  border-radius: 50%;
  color: inherit;
  background: color-mix(in srgb, currentColor 6%, transparent);
  box-shadow: 0 1px 4px rgb(0 0 0 / 24%);
  cursor: pointer;
}

.dc-icon svg {
  width: 15px;
  height: 15px;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
  fill: none;
}

.dc-entry-actions {
  position: absolute;
  top: -4px;
  inset-inline-end: 0;
  display: flex;
  gap: 2px;
}

.dc-thread .dc-entry-actions button {
  background: transparent;
  box-shadow: none;
  opacity: 0.75;
}

.dc-comment-popover:has(.dc-edit-form, .dc-delete-form) .dc-popover-dismiss,
.dc-thread:has(.dc-reply-form[data-dirty]) .dc-entry-actions,
.dc-thread:has(.dc-edit-form, .dc-delete-form) :is(.dc-entry-actions, .dc-reply-form) {
  display: none;
}

@media (hover: hover) and (pointer: fine) {
  .dc-thread-entry:not(:hover, :focus-within) .dc-entry-actions {
    opacity: 0;
  }
}

.dc-delete-form {
  margin: 6px 0 0;
  padding: 8px 10px;
  border: 1px solid color-mix(in srgb, #df5656 40%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, #df5656 6%, transparent);
}

.dc-delete-form .dc-edit-actions {
  margin-top: 6px;
}

.dc-delete-form button {
  border: 0;
  margin: 0;
  padding: 4px 10px;
  border-radius: 6px;
  font: inherit;
  cursor: pointer;
  color: inherit;
  background: color-mix(in srgb, currentColor 9%, transparent);
}

.dc-delete-form button[type="submit"] {
  color: white;
  background: #b4313c;
}

.dc-delete-form button:disabled {
  opacity: 0.6;
  cursor: wait;
}

.dc-thread button.dc-delete:hover, .dc-thread button.dc-delete:focus-visible {
  color: var(--tone-danger, #df5656);
  opacity: 1;
}

.dc-thread button.dc-icon:hover, .dc-edit-actions button.dc-icon:hover {
  background: color-mix(in srgb, currentColor 15%, transparent);
}

.dc-edit-actions button.dc-save:hover {
  background: #8054cb;
  color: white;
}

.dc-edit-error {
  color: var(--tone-danger);
}

.dc-edit-error:empty {
  display: none;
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
  overflow-x: hidden;
  overflow-y: auto;
  overflow-anchor: none;
  scrollbar-width: thin;
  pointer-events: none;
  z-index: 3;
}

.dc-margin-layer[data-scrollable] {
  pointer-events: auto;
}

.dc-margin-card, .dc-comment-popover {
  position: absolute;
  box-sizing: border-box;
  padding: 10px 12px;
  overflow-wrap: anywhere;
  font: 13px/1.5 system-ui, sans-serif;
  color: var(--editor-text-color);
  background: color-mix(in srgb, var(--root-background-color), var(--root-color) 3%);
  border: 1px solid var(--ui-surface-border-color);
  border-radius: 8px;
  box-shadow: 0 7px 22px rgb(0 0 0 / 20%), 0 2px 4px rgb(0 0 0 / 12%);
}

.dc-comment-popover {
  z-index: 4;
  overflow: auto;
  overscroll-behavior: contain;
}

.dc-margin-card {
  width: 100%;
  pointer-events: auto;
  text-align: start;
  user-select: text;
  box-shadow: 0 2px 6px rgb(0 0 0 / 10%);
}

.dc-margin-card:focus,
.dc-margin-card:focus-within {
  outline: none;
  border-color: #b98000;
}

.dc-margin-layer[hidden], .dc-margin-card[hidden], .dc-comment-popover[hidden] {
  display: none;
}

.dc-comment-popover:focus {
  outline: none;
}

.dc-comment-popover .dc-thread-entry:first-child .dc-comment-meta {
  padding-inline-end: 78px;
}

.dc-comment-popover .dc-thread-entry:first-child .dc-entry-actions {
  inset-inline-end: 22px;
}

.dc-popover-dismiss {
  z-index: 1;
  position: absolute;
  top: 6px;
  inset-inline-end: 6px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  width: 24px;
  height: 24px;
  padding: 0;
  font: 16px/1 system-ui, sans-serif;
  opacity: 0.65;
  cursor: pointer;
}

.dc-popover-dismiss:hover {
  background: var(--subtle-background-color);
}
```
