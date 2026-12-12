import { describe, expect, it } from "vitest";
import { createComment, deleteCommentEntry, findComment, listComments, replyToComment } from "../silverbullet/comments";
import { applyChanges } from "../src/editor/edits";
import { parseComments } from "../src/format/parse";

describe("SilverBullet Document Comments", () => {
	it("reads an Obsidian thread, locates its text and leaves its source unchanged", () => {
		const source = [
			"原文 <!--c:abc123-->一段学习笔记<!--/c:abc123-->。",
			'<!--co:abc123 by:me at:2026-12-11T17:17:37.832Z status:open quote:"一段学习笔记"',
			"me (2026-12-11T17:17:37.832Z): 你好",
			"-->",
			"",
			"新段落。",
		].join("\n");
		const [comment] = listComments(source);
		expect(comment).toMatchObject({
			id: "abc123",
			author: "me",
			quote: "一段学习笔记",
			thread: [{ text: "你好", timestamp: "2026-12-11T17:17:37.832Z" }],
		});
		const range = findComment(source, "abc123");
		expect(range && source.slice(range.from, range.to)).toBe("一段学习笔记");
		expect(listComments(source)).toEqual([comment]);
	});

	it("writes a timestamp and an anchored thread the Obsidian parser can read", () => {
		const source = "中文学习笔记 📝\n\n下一段。\n";
		const selection = "学习笔记 📝";
		const from = source.indexOf(selection);
		const result = createComment(source, from, from + selection.length, selection, "复习\n第二行", "清柏");
		if (!result.changes) throw new Error(result.error);
		const markdown = applyChanges(source, result.changes);
		const [comment] = parseComments(markdown);
		expect(comment).toMatchObject({
			author: "清柏",
			quote: selection,
			status: "open",
			thread: [{ author: "清柏", text: "复习\n第二行" }],
		});
		expect(new Date(comment!.createdAt!).toISOString()).toBe(comment!.createdAt);
		const range = findComment(markdown, comment!.id);
		expect(range && markdown.slice(range.from, range.to)).toBe(selection);
		expect(markdown.endsWith("\n\n下一段。\n")).toBe(true);
	});

	it("rejects a changed selection and a blank submission", () => {
		expect(createComment("abc", 0, 2, "ax", "note", "me")).toHaveProperty("error");
		expect(createComment("abc", 0, 2, "ab", "  ", "me")).toHaveProperty("error");
	});

	it("appends one reply to the original thread without changing its anchor", () => {
		const source = [
			"原文 <!--c:abc123-->摘录<!--/c:abc123-->。",
			'<!--co:abc123 by:me at:2026-12-11T17:17:37.832Z status:open quote:"摘录"',
			"me (2026-12-11T17:17:37.832Z): 你好",
			"-->",
		].join("\n");
		expect(replyToComment(source, "abc123", "  ", "me")).toHaveProperty("error");
		expect(replyToComment(source, "missing", "abc", "me")).toHaveProperty("error");
		const result = replyToComment(source, "abc123", " 好的\n第二行 ", " 清柏 ");
		if (!result.changes) throw new Error(result.error);
		const [updated] = listComments(applyChanges(source, result.changes));
		const [original] = listComments(source);
		expect(updated).toMatchObject({
			...original,
			thread: [...original!.thread, { author: "清柏", text: "好的\n第二行" }],
		});
		expect(Date.parse(updated!.thread[1]!.timestamp!)).toBeGreaterThan(0);
	});

	it("keeps existing blocks, including resolved threads, byte-for-byte", () => {
		const existing = [
			"Existing <!--c:old-->quote<!--/c:old-->.",
			'<!--co:old by:bob at:2026-12-11T10:00:00Z status:resolved quote:"quote"',
			"bob: 原来的备注",
			"-->",
		].join("\n");
		const source = existing + "\n\nSelect this text.";
		const from = source.indexOf("Select");
		const result = createComment(source, from, from + 6, "Select", "新备注", "me");
		if (!result.changes) throw new Error(result.error);
		const updated = applyChanges(source, result.changes);
		expect(updated.startsWith(existing + "\n\n")).toBe(true);
		expect(listComments(updated).map((comment) => comment.status)).toEqual(["resolved", "open"]);
	});

	describe("single-message deletion", () => {
		const other = "另一个<!--c:abc2-->段落<!--/c:abc2-->。\n<!--co:abc2 status:open\nme: 不动\n-->";
		const source = [
			"一段<!--c:abc-->原文<!--/c:abc-->。",
			'<!--co:abc by:me at:2026-12-11T17:17:37.832Z status:open quote:"原文"',
			"me (2026-12-11T17:17:37.832Z): 相同内容",
			"reader (2026-12-11T17:18:37.832Z): 相同内容",
			"author: 第三条",
			"+👍 first",
			"+@1 👀 second",
			"+@2 🎉 third",
			"-->",
			"",
			other,
		].join("\n");

		const remove = (note: string, index: number, text: string) => {
			const result = deleteCommentEntry(note, "abc", index, text);
			if (!result.changes) throw new Error(result.error);
			return applyChanges(note, result.changes);
		};

		it("distinguishes identical entries and shifts reactions with the remaining replies", () => {
			const original = parseComments(source)[0]!;
			const next = remove(source, 0, "相同内容");
			const kept = parseComments(next)[0]!;
			expect(kept.thread).toEqual(original.thread.slice(1));
			expect(kept.reactions).toEqual([
				{ emoji: "👀", authors: ["second"] },
				{ emoji: "🎉", authors: ["third"], entry: 1 },
			]);
			expect(findComment(next, "abc")).toEqual(findComment(source, "abc"));
			expect(next.endsWith(other)).toBe(true);
			const middle = remove(source, 1, "相同内容");
			expect(parseComments(middle)[0]!.thread).toEqual([original.thread[0], original.thread[2]]);
		});

		it("cleans up only the last message's markers and keeps the unmodified passage", () => {
			const first = remove(source, 2, "第三条");
			const last = remove(first, 1, "相同内容");
			expect(remove(last, 0, "相同内容")).toBe("一段原文。\n\n" + other);
			expect(deleteCommentEntry(last + "\n" + last, "abc", 0, "相同内容")).toHaveProperty("error");
		});

		it("refuses stale text, unknown threads, and invalid indexes", () => {
			expect(deleteCommentEntry(source, "abc", 0, "旧内容")).toHaveProperty("error");
			expect(deleteCommentEntry(source, "unknown", 0, "相同内容")).toHaveProperty("error");
			for (const index of [-1, 0.5, 3, NaN]) {
				expect(deleteCommentEntry(source, "abc", index, "相同内容")).toHaveProperty("error");
			}
		});
	});
});
