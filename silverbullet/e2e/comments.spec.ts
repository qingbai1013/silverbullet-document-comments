import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseComments } from "../../src/format/parse";

const fixtureRoot = process.env.SB_TEST_ROOT || "dist/silverbullet-e2e";
const selection = "Select";
const entry = "网页测试备注 📝";
const popover = (page: Page) => page.getByRole("dialog", { name: "备注 / Comment", exact: true });

const margin = (page: Page, id = "abc123") => page.locator(`.dc-margin-card[data-comment-id="${id}"]`);

async function openNote(page: Page, name: string) {
	await page.goto("/" + name);
	// A fresh browser can render the card before its first space sync has
	// finished. That sync can reload the editor over the first local edit.
	await page.waitForFunction(() => {
		const client = (window as any).client;
		return client?.bootConfig.disableServiceWorker || client?.fullSyncCompleted;
	});
	await expect(page.locator(".cm-content")).toContainText("add a new comment");
	await expect(page.locator('[title^="本页备注"]')).toBeVisible();
}

async function existingHighlight(page: Page) {
	await expect
		.poll(() =>
			page.evaluate(() =>
				Array.from(CSS.highlights.get("sb-document-comments") ?? [], (range) => range.toString()),
			),
		)
		.toContain("旧批注原文");
}

async function highlightPoint(page: Page, quote: string) {
	return page.evaluate((text) => {
		const range = Array.from(CSS.highlights.get("sb-document-comments") ?? []).find(
			(candidate): candidate is Range => candidate instanceof Range && candidate.toString() === text,
		);
		const rect = range?.getClientRects()[0];
		if (!rect) throw new Error("The requested passage has no painted range");
		return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
	}, quote);
}

async function selectText(page: Page) {
	await page.evaluate((phrase) => {
		const editor = (window as any).client.editorView;
		const from = editor.state.doc.toString().indexOf(phrase);
		editor.focus();
		editor.dispatch({ selection: { anchor: from, head: from + phrase.length }, scrollIntoView: true });
	}, selection);
}

async function verifySave(page: Page, name: string) {
	const form = popover(page).locator(".dc-edit-form");
	const input = form.getByRole("textbox", { name: /Comment text/ });
	await expect(input).toBeFocused();
	await expect(page.locator(".sb-prompt")).toHaveCount(0);
	await input.fill(entry);
	await form.getByRole("button", { name: /Save/ }).click();
	await expect(form).toBeHidden();
	await expect
		.poll(async () => {
			const text = await readFile(join(fixtureRoot, "test-space", name + ".md"), "utf8");
			const comments = parseComments(text);
			return comments.map((comment) => ({
				quote: comment.quote,
				text: comment.thread[0]?.text,
				hasTime: Number.isFinite(Date.parse(comment.createdAt ?? "")),
			}));
		})
		.toEqual([
			{ quote: "旧批注原文", text: "来自 Obsidian", hasTime: true },
			{ quote: selection, text: entry, hasTime: true },
		]);
	await page.reload();
	await expect(page.locator(".cm-content")).toContainText("add a new comment");
	const card = page.locator(".dc-comment-card").filter({ hasText: entry });
	if (!(await card.isVisible())) await page.locator('[title^="本页备注"]').click();
	await expect(card).toBeVisible();
}

test("desktop displays the full card immediately and saves a new comment", async ({ page }) => {
	await openNote(page, "Desktop");

	await expect(page.getByRole("button", { name: "Resolve", exact: true })).toHaveCount(0);
	await existingHighlight(page);
	const marginCard = page.locator(".dc-margin-card").filter({ hasText: "来自 Obsidian" });
	await expect(marginCard).toBeVisible();
	await expect(marginCard.getByRole("textbox", { name: /Reply/ })).toBeVisible();
	await expect(popover(page)).toBeHidden();
	await expect(page.locator(".dc-comment-list")).toHaveCount(0);
	await page.locator('[title^="本页备注"]').click();
	const card = page.locator(".dc-comment-card").filter({ hasText: "来自 Obsidian" });
	await expect(card).toBeVisible();
	await card.getByRole("button", { name: /Jump to text/ }).click();
	await expect
		.poll(() =>
			page.evaluate(() => {
				const { state } = (window as any).client.editorView;
				return state.sliceDoc(state.selection.main.from, state.selection.main.to);
			}),
		)
		.toBe("旧批注原文");
	await selectText(page);
	const toolbar = page.getByRole("toolbar", { name: "Formatting" });
	await expect(toolbar.getByRole("button", { name: "Add comment", exact: true })).toHaveCount(0);
	await expect(toolbar.getByRole("button", { name: "Bold", exact: true })).toBeVisible();
	const path = join(fixtureRoot, "test-space", "Desktop.md");
	const before = await readFile(path, "utf8");
	await page.keyboard.press("Control+Alt+c");
	const form = popover(page).locator(".dc-edit-form");
	const input = form.getByRole("textbox", { name: /Comment text/ });
	await expect(input).toBeFocused();
	await input.press("Escape");
	await expect(form).toHaveCount(0);
	expect(await readFile(path, "utf8")).toBe(before);
	await selectText(page);
	await toolbar.getByRole("button", { name: "添加备注 / Add comment", exact: true }).click();
	await verifySave(page, "Desktop");
});

test("desktop focuses the matching card without duplicating it or showing Markdown markers", async ({ page }) => {
	await openNote(page, "Desktop");
	await existingHighlight(page);
	const text = page.locator(".cm-content");
	const openingMarker = text.locator(".sb-comment").filter({ hasText: /^<!--c:abc123-->$/ });
	const closingMarker = text.locator(".sb-comment").filter({ hasText: /^<!--\/c:abc123-->$/ });
	await expect(openingMarker).toHaveCSS("display", "none");
	await expect(closingMarker).toHaveCSS("display", "none");
	await page.evaluate(() => {
		const view = (window as any).client.editorView;
		const position = view.state.doc.toString().indexOf("<!--c:abc123-->");
		view.focus();
		view.dispatch({ selection: { anchor: position } });
	});
	await expect(openingMarker).toHaveCSS("display", "none");
	await expect(closingMarker).toHaveCSS("display", "none");
	const indent = await openingMarker.evaluate((marker) =>
		getComputedStyle(marker.closest(".cm-line")!).getPropertyValue("--sb-inline-comment-indent").trim(),
	);
	expect(indent).toBe("0px");
	const threadWidgets = text.locator(".sb-lua-wrapper:has(.dc-hidden-markup)");
	await expect(threadWidgets.first()).toHaveCSS("display", "none");
	await expect(text.locator(".sb-lua-wrapper:has(.dc-hidden-markup):visible")).toHaveCount(0);
	await expect(text.locator(".sb-comment").filter({ hasText: "regular HTML comment" })).toBeVisible();
	await expect(text).not.toContainText("<!--c:", { useInnerText: true });
	await expect(text).not.toContainText("<!--/c:", { useInnerText: true });
	await expect(text.getByRole("button", { name: "查看备注 / View comments", exact: true })).toHaveCount(0);
	const point = await highlightPoint(page, "旧批注原文");
	await page.mouse.click(point.x, point.y);
	await expect(margin(page)).toBeFocused();
	await expect(popover(page)).toBeHidden();
	await expect(page.locator(".dc-comment-list")).toHaveCount(0);
	await text.locator(".cm-line").filter({ hasText: "add a new comment" }).click();
	await expect(popover(page)).toBeHidden();
	const source = await page.evaluate(() => (window as any).client.editorView.state.doc.toString());
	expect(parseComments(source).some((comment) => comment.quote === "旧批注原文")).toBe(true);
});

test("margin cards follow scrolling and clear when navigating to a different note", async ({ page }) => {
	await openNote(page, "Scrolling");
	const topCard = page.locator('.dc-margin-card[data-comment-id="abc123"]');
	const lowerCard = page.locator('.dc-margin-card[data-comment-id="bottom01"]');
	await expect(topCard).toBeVisible();
	await expect(lowerCard).toHaveCount(0);
	await expect(topCard).toContainText("来自 Obsidian");
	const draft = topCard.getByRole("textbox", { name: /Reply/ });
	await draft.fill("滚动前未发送");

	await page.evaluate(() => {
		const view = (window as any).client.editorView;
		const offset = view.state.doc.toString().indexOf("另一段原文");
		view.dispatch({ selection: { anchor: offset }, scrollIntoView: true });
	});
	const lowerLine = page.locator(".cm-line").filter({ hasText: "另一段原文" }).first();
	await lowerLine.evaluate((line) => line.scrollIntoView({ block: "center" }));
	await expect(lowerCard).toBeVisible();
	await expect(topCard).toBeHidden();
	await expect(popover(page)).toBeHidden();
	await expect(lowerCard).toContainText("页尾的备注");
	const alignment = () => lowerCard.evaluate((card) => {
		const range = Array.from(CSS.highlights.get("sb-document-comments") ?? []).find(
			(candidate): candidate is Range => candidate instanceof Range && candidate.toString() === "另一段原文",
		);
		const text = range?.getClientRects()[0];
		if (!text) throw new Error("The scrolled passage has no painted range");
		const box = card.getBoundingClientRect();
		const scroller = document.querySelector<HTMLElement>(".cm-scroller")!;
		return {
			top: box.top,
			vertical: Math.abs(box.top - text.top),
			isBeside: box.left > text.right,
			insideScrollbar: box.right <= scroller.getBoundingClientRect().left + scroller.clientWidth,
		};
	});
	const initial = await alignment();
	expect(initial.vertical).toBeLessThanOrEqual(4);
	expect(initial.isBeside && initial.insideScrollbar).toBe(true);
	await page.locator(".cm-scroller").evaluate((scroller) => { scroller.scrollTop += 90; });
	await expect.poll(async () => (await alignment()).top).toBeLessThan(initial.top - 50);
	expect((await alignment()).vertical).toBeLessThanOrEqual(4);
	await page.locator(".cm-scroller").evaluate((scroller) => { scroller.scrollTop = 0; });
	await expect(draft).toBeVisible();
	await expect(draft).toHaveValue("滚动前未发送");

	await page.evaluate(() => (window as any).client.navigate({ path: "index.md" }));
	await expect(page.locator(".cm-content")).toContainText("Test space");
	await expect(page.locator(".dc-margin-card")).toHaveCount(0);
	await expect(popover(page)).toBeHidden();
	await expect.poll(() => page.evaluate(() => CSS.highlights.get("sb-document-comments")?.size ?? 0)).toBe(0);
});

test("edits and cancels from both comment views without changing the anchor or metadata", async ({ page }) => {
	await openNote(page, "Editing");
	await existingHighlight(page);
	const path = join(fixtureRoot, "test-space", "Editing.md");
	const [original] = parseComments(await readFile(path, "utf8"));
	const point = await highlightPoint(page, "旧批注原文");
	await page.mouse.click(point.x, point.y);
	await margin(page).getByRole("button", { name: "编辑 / Edit", exact: true }).click();
	const form = page.locator(".dc-edit-form");
	const input = form.getByRole("textbox", { name: /Comment text/ });
	const save = form.getByRole("button", { name: "保存 / Save", exact: true });
	await expect(input).toHaveValue("来自 Obsidian");
	await expect(input).toBeFocused();
	await expect(margin(page).locator(".dc-thread-entry .dc-edit-form")).toBeVisible();
	await expect(margin(page).locator(".dc-reply-form")).toBeHidden();
	const box = (await form.boundingBox())!;
	expect(box.width).toBeLessThanOrEqual(264);
	expect(box.height).toBeLessThanOrEqual(100);
	expect(box.x).toBeGreaterThan(point.x);
	await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
	await expect(input).toBeFocused();
	await input.press("Escape");
	await expect(margin(page)).toContainText("来自 Obsidian");
	await margin(page).getByRole("button", { name: /Edit/ }).click();
	await input.fill("   ");
	await save.click();
	await expect(form.getByRole("alert")).toContainText("备注不能为空");
	const edited = "更新后的备注\n第二行 📝";
	await input.fill(edited);
	await save.click();
	await expect(form).toBeHidden();
	await expect.poll(async () => parseComments(await readFile(path, "utf8"))[0]?.thread).toEqual([
		{ ...original!.thread[0], text: edited },
	]);
	await expect(page.locator(".dc-margin-card")).toContainText("第二行");
	await page.locator('[title^="本页备注"]').click();
	const card = page.locator(".dc-comment-card");
	const sidebarEdit = card.getByRole("button", { name: "编辑 / Edit", exact: true });
	await sidebarEdit.click();
	await expect(card.locator(".dc-edit-form")).toBeVisible();
	await expect(input).toHaveValue(edited);
	await input.fill("放弃这次修改");
	await form.getByRole("button", { name: "取消 / Cancel", exact: true }).click();
	await expect(form).toBeHidden();
	await expect(card).toContainText("第二行");
	await sidebarEdit.click();
	await expect(input).toHaveValue(edited);
	await input.fill("从侧栏保存");
	await save.click();
	await expect(form).toBeHidden();
	await expect(card).toContainText("从侧栏保存");
	await page.reload();
	await existingHighlight(page);
	// SilverBullet may restore the sidebar on reload, leaving no preview margin.
	const close = page.getByRole("button", { name: "Close", exact: true });
	if (await close.isVisible()) await close.click();
	await expect(page.locator(".dc-margin-card")).toContainText("从侧栏保存");
	const [updated] = parseComments(await readFile(path, "utf8"));
	expect(updated).toMatchObject({
		id: original!.id,
		quote: original!.quote,
		author: original!.author,
		createdAt: original!.createdAt,
		status: original!.status,
		thread: [{ ...original!.thread[0], text: "从侧栏保存" }],
	});
	await existingHighlight(page);
});

test("replies and edits one message in place, preserving its neighbours", async ({ page }) => {
	await openNote(page, "Replies");
	const panel = margin(page);
	const reply = panel.getByRole("textbox", { name: /Reply/ });
	await reply.fill("好的");
	await reply.press("Shift+Enter");
	await reply.pressSequentially("OK");
	await expect(reply).toHaveValue("好的\nOK");
	await reply.press("Enter");
	const entries = panel.locator(".dc-thread-entry");
	await expect(entries).toHaveCount(2);
	await entries.last().getByRole("button", { name: /Edit/ }).click();
	const input = entries.last().getByRole("textbox");
	await expect(input).toHaveValue("好的\nOK");
	await expect(entries.first()).toContainText("来自 Obsidian");
	await expect(reply).toBeHidden();
	await input.fill("改好的回复");
	await input.press("Enter");
	await expect(entries.last()).toContainText("改好的回复");
	await expect(reply).toBeVisible();
	const path = join(fixtureRoot, "test-space", "Replies.md");
	await expect.poll(async () => parseComments(await readFile(path, "utf8"))[0]?.thread.map((item) => item.text))
		.toEqual(["来自 Obsidian", "改好的回复"]);
});

test("deletes individual messages from the margin and sidebar, preserving the passage", async ({ page }) => {
	await openNote(page, "Delete");
	await existingHighlight(page);
	const path = join(fixtureRoot, "test-space", "Delete.md");
	const before = await readFile(path, "utf8");
	const original = parseComments(before)[0]!;
	const messages = async () => parseComments(await readFile(path, "utf8"))[0]?.thread;
	const card = margin(page);
	const rows = card.locator(".dc-thread-entry");
	const second = rows.nth(1);
	const trash = second.getByRole("button", { name: /Delete entry/ });
	await second.hover();
	await expect(trash).toBeVisible();
	await trash.click();
	const confirmation = second.locator(".dc-delete-form");
	await expect(confirmation).toContainText("只删除这条留言");
	await expect(second).toContainText("第二条回复");
	await expect(confirmation.getByRole("button", { name: "取消" })).toBeFocused();
	await page.keyboard.press("Escape");
	await expect(confirmation).toHaveCount(0);
	await expect(trash).toBeFocused();
	await trash.click();
	await confirmation.getByRole("button", { name: "取消" }).click();
	expect(await readFile(path, "utf8")).toBe(before);

	await trash.click();
	await confirmation.getByRole("button", { name: "删除", exact: true }).click();
	await expect(rows).toHaveCount(2);
	await expect.poll(messages).toEqual([original.thread[0], original.thread[2]]);
	await existingHighlight(page);
	await page.locator('[title^="本页备注"]').click();
	const sidebar = page.locator(".dc-comment-card");
	const first = sidebar.locator(".dc-thread-entry").first();
	await first.getByRole("button", { name: /Delete entry/ }).click();
	await first.getByRole("button", { name: "删除", exact: true }).click();
	await expect(sidebar.locator(".dc-comment-text")).toHaveText(["第三条回复"]);
	await expect.poll(messages).toEqual([original.thread[2]]);
	await existingHighlight(page);
	await page.reload();
	await existingHighlight(page);
	const close = page.getByRole("button", { name: "Close", exact: true });
	if (await close.isVisible()) await close.click();
	await expect(rows).toHaveCount(1);
	await rows.getByRole("button", { name: /Delete entry/ }).click();
	await expect(rows.locator(".dc-delete-form")).toContainText("原文会保留");
	await rows.getByRole("button", { name: "删除", exact: true }).click();
	await expect(card).toHaveCount(0);
	const clean = before.replace("<!--c:abc123-->", "").replace("<!--/c:abc123-->", "")
		.replace(/\n<!--co:abc123[\s\S]*?-->/, "");
	await expect.poll(() => readFile(path, "utf8")).toBe(clean);
	await page.reload();
	await expect(page.locator(".cm-content")).toContainText("Obsidian 旧批注原文 is here.");
	await expect(card).toHaveCount(0);
});

test("a sync update during confirmation cannot delete a different entry", async ({ page }) => {
	await openNote(page, "DeleteConflict");
	const card = margin(page);
	await card.getByRole("button", { name: /Delete entry/ }).nth(1).click();
	await page.evaluate(() => {
		const view = (window as any).client.editorView;
		const from = view.state.doc.toString().indexOf("reader: 第二条回复");
		view.dispatch({ changes: { from, insert: "reader: 新同步的回复\n" } });
	});
	await card.getByRole("button", { name: "删除", exact: true }).click();
	await expect(card.getByRole("alert")).toContainText("未删除");
	await card.getByRole("button", { name: "取消" }).click();
	await expect(card.locator(".dc-comment-text")).toHaveText(["来自 Obsidian", "新同步的回复", "第二条回复", "第三条回复"]);
});

test("saves a reply on blur exactly once and ignores blank or cancelled replies", async ({ page }) => {
	await openNote(page, "Blur");
	const path = join(fixtureRoot, "test-space", "Blur.md");
	const messages = async () => parseComments(await readFile(path, "utf8"))[0]?.thread.map((item) => item.text);
	const reply = margin(page).getByRole("textbox", { name: /Reply/ });
	const outside = page.locator(".cm-line").filter({ hasText: "add a new comment" });
	await expect(reply).toBeVisible();
	await expect(margin(page).locator(".dc-reply-form button")).toHaveCount(0);
	await reply.fill("   ");
	await outside.click();
	await expect(reply).toHaveValue("");
	await reply.fill("不要保存");
	await reply.press("Escape");
	await expect(reply).toHaveValue("");
	await reply.fill("自动保存\n第二行");
	await outside.click();
	await expect.poll(messages).toEqual(["来自 Obsidian", "自动保存\n第二行"]);
	await expect(reply).toHaveValue("");
	await reply.fill("键盘提交");
	await reply.press("Enter");
	await outside.click();
	await expect.poll(messages).toEqual(["来自 Obsidian", "自动保存\n第二行", "键盘提交"]);
	await page.reload();
	await expect(margin(page).locator(".dc-thread-entry")).toHaveCount(3);
});

test("switching directly between cards saves both replies without losing focus", async ({ page }) => {
	await page.setViewportSize({ width: 1540, height: 1200 });
	await openNote(page, "Switch");
	const first = margin(page).getByRole("textbox", { name: /Reply/ });
	const second = margin(page, "near0").getByRole("textbox", { name: /Reply/ });
	await first.fill("第一张卡片的回复");
	await second.click();
	await expect(margin(page)).toContainText("第一张卡片的回复");
	await expect(second).toBeFocused();
	await page.keyboard.insertText("第二张卡片的回复");
	await second.press("Tab");
	await expect(margin(page, "near0")).toContainText("第二张卡片的回复");
	await expect.poll(async () => {
		const source = await readFile(join(fixtureRoot, "test-space", "Switch.md"), "utf8");
		return parseComments(source).slice(0, 2).map((item) => item.thread.at(-1)?.text);
	}).toEqual(["第一张卡片的回复", "第二张卡片的回复"]);

	// Blur twice in one browser task, before the first save can finish.
	await page.evaluate(() => {
		for (const id of ["abc123", "near0"]) {
			const input = document.querySelector<HTMLTextAreaElement>(
				`.dc-margin-card[data-comment-id="${id}"] .dc-reply-form textarea`,
			)!;
			input.focus();
			input.value = "连续回复 " + id;
			input.dispatchEvent(new Event("input", { bubbles: true }));
			input.blur();
		}
	});
	await expect.poll(async () => {
		const source = await readFile(join(fixtureRoot, "test-space", "Switch.md"), "utf8");
		return parseComments(source).slice(0, 2).map((item) => item.thread.slice(-2).map((entry) => entry.text));
	}).toEqual([["第一张卡片的回复", "连续回复 abc123"], ["第二张卡片的回复", "连续回复 near0"]]);
});

test("does not submit an unfinished IME candidate or overwrite a changed thread", async ({ page }) => {
	await openNote(page, "ReplyConflict");
	const card = margin(page);
	const reply = card.getByRole("textbox", { name: /Reply/ });
	await reply.fill("pin");
	await reply.dispatchEvent("compositionstart");
	await reply.dispatchEvent("keydown", { key: "Enter", isComposing: true });
	await reply.blur();
	await expect(reply).toHaveValue("pin");
	await reply.evaluate((node: HTMLTextAreaElement) => {
		node.value = "拼音";
		node.dispatchEvent(new CompositionEvent("compositionend"));
	});
	await expect(card.locator(".dc-comment-text")).toHaveText(["来自 Obsidian", "拼音"]);
	await reply.fill("暂存的回复");
	await page.evaluate(() => {
		const view = (window as any).client.editorView;
		const from = view.state.doc.toString().indexOf("来自 Obsidian");
		view.dispatch({ changes: { from, to: from + "来自 Obsidian".length, insert: "其他设备的更新" } });
	});
	await reply.blur();
	await expect(card.getByRole("alert")).toContainText("笔记已变动");
	await expect(reply).toHaveValue("暂存的回复");
	await reply.press("Escape");
	await expect(card.locator(".dc-comment-text")).toHaveText(["其他设备的更新", "拼音"]);
});

test("keeps a draft available when the underlying note changes during editing", async ({ page }) => {
	await openNote(page, "Concurrent");
	const panel = margin(page);
	await panel.getByRole("button", { name: /Edit/ }).click();
	const input = panel.getByRole("textbox", { name: /Comment text/ });
	await input.fill("保留草稿");
	await page.evaluate(() => {
		const view = (window as any).client.editorView;
		const from = view.state.doc.toString().indexOf("来自 Obsidian");
		view.dispatch({ changes: { from, to: from + "来自 Obsidian".length, insert: "来自另一台设备" } });
	});
	await panel.getByRole("button", { name: /Save/ }).click();
	await expect(panel.getByRole("alert")).toContainText("笔记已变动");
	await expect(input).toHaveValue("保留草稿");
	await input.press("Escape");
	await expect(input).toBeHidden();
	await expect(panel).toContainText("来自另一台设备");
});

test("shows every entry before interaction and packs adjacent threads without clipping", async ({ page }) => {
	await page.setViewportSize({ width: 1540, height: 1200 });
	await openNote(page, "Dense");
	const cards = page.locator(".dc-margin-card");
	await expect(cards).toHaveCount(4);
	await expect(margin(page).locator(".dc-comment-text")).toHaveText(["来自 Obsidian", "第一条回复", "第二条回复"]);
	await expect(margin(page, "near0")).toContainText("最后几个字");
	await expect(margin(page, "near0").getByRole("textbox", { name: /Reply/ })).toBeVisible();
	const checkLayout = () => cards.evaluateAll((items) => {
		const rows = items.map((item) => item.getBoundingClientRect()).sort((a, b) => a.top - b.top);
		return {
			readable: items.every((item) => [item, ...item.querySelectorAll(".dc-comment-text")].every(
				(el) => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1)),
			separate: rows.every((row, i) => !i || row.top >= rows[i - 1]!.bottom + 6),
			inView: rows.every((row) => row.top >= 0 && row.bottom <= window.innerHeight),
		};
	});
	await expect.poll(checkLayout).toEqual({ readable: true, separate: true, inView: true });
	await page.setViewportSize({ width: 1540, height: 540 });
	const column = page.locator(".dc-margin-layer[data-scrollable]");
	await expect(column).toBeVisible();
	await column.hover();
	await page.mouse.wheel(0, 150);
	await expect.poll(() => column.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
	const target = await highlightPoint(page, "附近的摘录2");
	await page.mouse.click(target.x, target.y);
	await expect(margin(page, "near2")).toBeFocused();
	await expect(margin(page, "near2").getByText("这一条回复需要直接可见")).toBeInViewport();
	await expect(cards).toHaveCount(4);
	await expect(popover(page)).toBeHidden();
});

test.describe("mobile", () => {
	test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

	test("removing the first message on a phone keeps both replies and their highlight", async ({ page }) => {
		await openNote(page, "DeletePhone");
		await existingHighlight(page);
		const point = await highlightPoint(page, "旧批注原文");
		await page.touchscreen.tap(point.x, point.y);
		const panel = popover(page);
		await panel.getByRole("button", { name: /Delete entry/ }).first().tap();
		await panel.getByRole("button", { name: "删除", exact: true }).tap();
		await expect.poll(async () => {
			const source = await readFile(join(fixtureRoot, "test-space", "DeletePhone.md"), "utf8");
			return parseComments(source)[0]?.thread.map((message) => message.text);
		}).toEqual(["第二条回复", "第三条回复"]);
		await existingHighlight(page);
	});

	test("closing the popover commits a typed reply", async ({ page }) => {
		await openNote(page, "PhoneReply");
		await existingHighlight(page);
		const point = await highlightPoint(page, "旧批注原文");
		await page.touchscreen.tap(point.x, point.y);
		const panel = popover(page);
		await panel.getByRole("textbox", { name: /Reply/ }).fill("手机离开时保存");
		await panel.getByRole("button", { name: /Close comment/ }).tap();
		await expect(panel).toBeHidden();
		await expect.poll(async () => {
			const source = await readFile(join(fixtureRoot, "test-space", "PhoneReply.md"), "utf8");
			return parseComments(source)[0]?.thread.map((message) => message.text);
		}).toEqual(["来自 Obsidian", "手机离开时保存"]);
	});

	test("tapping highlighted text opens the matching comment on a phone", async ({ page }) => {
		await openNote(page, "Mobile");
		await existingHighlight(page);
		await expect(page.locator(".dc-margin-card")).toHaveCount(0);
		const position = await highlightPoint(page, "旧批注原文");
		await page.touchscreen.tap(position.x, position.y);
		await expect(popover(page)).toContainText("来自 Obsidian");
		await expect(page.locator(".dc-comment-list")).toHaveCount(0);
		const box = (await popover(page).boundingBox())!;
		expect(box.x).toBeGreaterThanOrEqual(0);
		expect(box.x + box.width).toBeLessThanOrEqual(390);
		expect(box.y > position.y || box.y + box.height < position.y).toBe(true);
		await popover(page).getByRole("button", { name: /Edit/ }).tap();
		const field = popover(page).locator(".dc-edit-form");
		await expect(field.getByRole("textbox")).toHaveValue("来自 Obsidian");
		const editBox = (await field.boundingBox())!;
		expect(editBox.x >= 0 && editBox.x + editBox.width <= 390).toBe(true);
		await field.getByRole("button", { name: /Cancel/ }).tap();
		await popover(page).getByRole("button", { name: /Close comment/ }).tap();
		await expect(popover(page)).toBeHidden();
	});

	test("opens comments and saves with the phone editing toolbar", async ({ page }) => {
		await openNote(page, "Mobile");
		await selectText(page);
		// Headless Chromium uses a physical keyboard even in mobile emulation.
		await page.keyboard.press("Shift");
		await page
			.getByRole("toolbar", { name: "Editing shortcuts" })
			.getByRole("button", { name: "添加备注 / Add comment", exact: true })
			.tap();
		await verifySave(page, "Mobile");
	});
});
