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
Choose **编辑 / Edit** on an entry to update its text, including multiple lines.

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
local editViewName = "document-comments.edit"
local editDraft

local function canEdit()
  return editor.getCurrentEditor() == "page" and not js.window.client.isReadOnlyMode()
end

local function openEdit(id, index, text, author, timestamp)
  if not canEdit() then return end
  local page = editor.getCurrentPage()
  local source = editor.getText()
  local comments = system.invokeFunction("documentComments.list", source)
  for _, comment in ipairs(comments) do
    if comment.id == id then
      local entry = comment.thread[index + 1]
      if entry and entry.text == text and entry.author == author and
          (entry.timestamp or "") == timestamp and unchanged(page, source) then
        editDraft = { page = page, source = source, id = id, index = index, text = text }
        view.open(editViewName)
        return
      end
      break
    end
  end
  editor.flashNotification("备注已变动，请重新打开后再编辑。 / The comment has changed. Open it again to edit.", "error")
end

local function renderEdit()
  local draft = editDraft
  if not draft then return dom.span {} end
  local saving = false
  local input = dom.textarea { rows = "5", class = "dc-edit-input" }
  input.value = draft.text
  input.setAttribute("aria-label", "备注内容 / Comment text")
  local feedback = dom.div { class = "dc-edit-error", role = "alert" }
  local cancel, save
  local function close()
    if editDraft ~= draft or not input.isConnected then return end
    editDraft = nil
    editor.hidePanel("modal")
  end
  local function submit(event)
    event.preventDefault()
    if saving or editDraft ~= draft then return end
    if not canEdit() or not unchanged(draft.page, draft.source) then
      feedback.textContent = "笔记已变动，请保留输入并重新打开备注。 / The note changed. Keep your draft and reopen the comment."
      return
    end
    saving, save.disabled, cancel.disabled = true, true, true
    feedback.textContent = ""
    local value = input.value
    local ok, failure = pcall(function()
      if value ~= draft.text then
        local result = system.invokeFunction("documentComments.editEntry", draft.source, draft.id, draft.index, value)
        if result.error then return result.error end
        if not input.isConnected or editDraft ~= draft then return end
        if not canEdit() or not unchanged(draft.page, draft.source) then
          return "笔记已变动，请保留输入并重新打开备注。 / The note changed. Keep your draft and reopen the comment."
        end
        editor.dispatch { changes = result.changes }
        draft.source, draft.text = editor.getText(), value
      end
      editor.save()
    end)
    saving, save.disabled, cancel.disabled = false, false, false
    if not input.isConnected or editDraft ~= draft then return end
    if not ok or failure then
      feedback.textContent = ok and failure or "保存失败，可重试。 / Save failed. Try again."
      input.focus()
      return
    end
    close()
    editor.flashNotification("备注已保存 / Comment saved.")
  end
  cancel = dom.button { type = "button", onclick = close, dom.text("取消 / Cancel") }
  save = dom.button { type = "submit", dom.text("保存 / Save") }
  return dom.form {
    class = "dc-edit-form", onsubmit = submit, input, feedback,
    dom.div { class = "dc-edit-actions", cancel, save },
  }
end

view.define {
  name = editViewName,
  title = "编辑备注 / Edit comment",
  dock = "modal",
  supportedDocks = { "modal" },
  refreshOnOpen = true,
  widget = widget.new { content = renderEdit },
}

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
  local writable = canEdit()
  for _, item in ipairs(items) do
    local entries = {}
    for index, entry in ipairs(item.thread) do
      table.insert(entries, dom.div {
        class = "dc-thread-entry",
        dom.div {
          class = "dc-thread-header",
          dom.div {
            class = "dc-comment-meta",
            dom.text(tostring(entry.author or item.author) .. " · " .. tostring(entry.timestamp or item.createdAt)),
          },
          writable and dom.button {
            class = "dc-edit-entry", type = "button",
            onclick = function() openEdit(item.id, index - 1, entry.text, entry.author, entry.timestamp or "") end,
            dom.text("编辑 / Edit"),
          } or false,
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
  visuals.install(openEdit)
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
.dc-thread-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.25rem 0.5rem;
}

.dc-thread-header .dc-edit-entry {
  margin: 0;
  border: 0;
  color: inherit;
  background: transparent;
  font-size: 0.8em;
  text-decoration: underline;
  cursor: pointer;
}

.dc-edit-form {
  display: grid;
  gap: 0.65rem;
  padding: 0.7rem;
}

.dc-edit-input {
  box-sizing: border-box;
  width: 100%;
  min-height: 6rem;
  padding: 0.55rem;
  resize: vertical;
  font: inherit;
  color: var(--root-color);
  background: var(--root-background-color);
  border: 1px solid var(--ui-surface-border-color);
  border-radius: 4px;
}

.dc-edit-actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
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
