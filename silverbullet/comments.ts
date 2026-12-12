import {
	computeAddComment,
	computeAppendReply,
	computeDeleteComment,
	computeDeleteEntry,
	computeEditEntry,
} from "../src/editor/edits";
import { resolveCodeAnchor } from "../src/format/code-anchor";
import { generateId } from "../src/format/ids";
import { anchorRange, existingIds, parseComments } from "../src/format/parse";

export function listComments(source: string) {
	return parseComments(source)
		.filter((comment) => comment.body !== null)
		.map((comment) => {
			const range = comment.codeLines ? resolveCodeAnchor(source, comment) : anchorRange(comment);
			return {
				id: comment.id,
				quote: comment.quote ?? (range ? source.slice(range.from, range.to) : ""),
				author: comment.author ?? "",
				createdAt: comment.createdAt ?? "",
				status: comment.status,
				thread: comment.thread,
				range,
			};
		});
}

export function findComment(source: string, id: string) {
	return listComments(source).find((comment) => comment.id === id)?.range ?? null;
}

export function editCommentEntry(source: string, id: string, index: number, value: string) {
	const text = value.trim();
	if (!text) return { error: "备注不能为空 / A comment cannot be empty." };
	if (!Number.isSafeInteger(index) || index < 0) return { error: "备注不存在 / Comment entry not found." };
	const result = computeEditEntry(source, id, index, text);
	return result.isErr() ? { error: result.error } : { changes: result.value };
}

export function deleteCommentEntry(source: string, id: string, index: number, expectedText: string) {
	const comment = parseComments(source).find((item) => item.id === id);
	if (
		!comment?.body ||
		!Number.isSafeInteger(index) ||
		index < 0 ||
		!comment.thread[index] ||
		comment.thread[index].text !== expectedText
	) {
		return { error: "这条留言已变动，请重新打开。 / This entry has changed." };
	}
	// Index zero is a message too. Keep the anchor as long as any messages remain.
	const last = comment.thread.length === 1;
	const result = last ? computeDeleteComment(source, id) : computeDeleteEntry(source, id, index);
	if (result.isErr()) return { error: result.error };
	// The upstream marker cleanup removes *all* copies of an ID. Refuse
	// ambiguous copies rather than touching another passage or a code sample.
	if (last && result.value.length !== 1 + Number(!!comment.open) + Number(!!comment.close)) {
		return { error: "发现重复的备注标记，未删除。 / Duplicate comment markers found." };
	}
	return { changes: result.value };
}

function authorName(author: string) {
	return (
		author
			.trim()
			.replace(/[\r\n:()]/g, " ")
			.trim() || "me"
	);
}

export function replyToComment(source: string, id: string, value: string, author: string) {
	const text = value.trim();
	if (!text) return { error: "回复不能为空 / A reply cannot be empty." };
	const result = computeAppendReply(source, id, {
		createdAt: new Date().toISOString(),
		author: authorName(author),
		text,
	});
	return result.isErr() ? { error: result.error } : { changes: result.value };
}

export function createComment(
	source: string,
	from: number,
	to: number,
	expected: string,
	text: string,
	author: string,
) {
	if (!text.trim()) return { error: "Enter a comment before saving." };

	const result = computeAddComment(source, from, to, {
		id: generateId(existingIds(source)),
		createdAt: new Date().toISOString(),
		author: authorName(author),
		text: text.trim(),
		expected,
		allowEmpty: false,
	});
	if (result.isErr()) return { error: result.error };
	return { changes: result.value };
}
