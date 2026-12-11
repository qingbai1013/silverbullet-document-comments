import { computeAddComment } from "../src/editor/edits";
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

export function createComment(
	source: string,
	from: number,
	to: number,
	expected: string,
	text: string,
	author: string,
) {
	if (!text.trim()) return { error: "Enter a comment before saving." };

	const name =
		author
			.trim()
			.replace(/[\r\n:()]/g, " ")
			.trim() || "me";
	const result = computeAddComment(source, from, to, {
		id: generateId(existingIds(source)),
		createdAt: new Date().toISOString(),
		author: name,
		text: text.trim(),
		expected,
		allowEmpty: false,
	});
	if (result.isErr()) return { error: result.error };
	return { changes: result.value };
}
