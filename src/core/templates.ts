/** `{{placeholder}}` templates. Rendering is single-pass: inserted text is never scanned or trimmed. */
const PLACEHOLDER = /\{\{([A-Za-z]\w*)\}\}/;

/** Literal text at even positions, placeholder names at odd positions. Throws on malformed input. */
export function splitTemplate(template: string, allowed: readonly string[]): readonly string[] {
	const pieces = template.split(PLACEHOLDER);
	for (const [index, piece] of pieces.entries()) {
		if (index % 2 === 0 && /\{\{|\}\}/.test(piece)) {
			throw new Error('unmatched "{{" or "}}"');
		}
		if (index % 2 === 1 && !allowed.includes(piece)) {
			const names = allowed.map((name) => `{{${name}}}`).join(", ");
			throw new Error(
				`unknown placeholder {{${piece}}} (allowed: ${names === "" ? "none" : names})`,
			);
		}
	}
	return pieces;
}

/** Joins the text around an empty value without leaving a hole of blank lines or double spaces. */
function closeGap(left: string, right: string, hasBefore: boolean, hasAfter: boolean): string {
	const breakBefore = /\r?\n[ \t]*$/.test(left);
	const breakAfter = /^[ \t]*\r?\n/.test(right);
	if (!hasBefore) {
		return left + right.replace(breakAfter ? /^[ \t]*(?:\r?\n)+/ : /^[ \t]+/, "");
	}
	if (!hasAfter) {
		return left.replace(breakBefore ? /(?:\r?\n)+[ \t]*$/ : /[ \t]+$/, "") + right;
	}
	if (breakBefore && breakAfter) {
		return left + right.replace(/^[ \t]*(?:\r?\n)+/, "");
	}
	if (breakAfter) {
		return left.replace(/[ \t]+$/, "") + right;
	}
	return /[ \t]$/.test(left) ? left + right.replace(/^[ \t]+/, "") : left + right;
}

/** Fills a template. A placeholder whose value is empty disappears together with its separators. */
export function render(template: string, values: Readonly<Record<string, string>>): string {
	const pieces = splitTemplate(template, Object.keys(values)).map((piece, index) =>
		index % 2 === 0 ? piece : (values[piece] ?? ""),
	);
	for (let index = pieces.length - 2; index > 0; index -= 2) {
		if (pieces[index] === "") {
			const hasBefore = pieces.slice(0, index).some((piece) => piece !== "");
			const hasAfter = pieces.slice(index + 1).some((piece) => piece !== "");
			const joined = closeGap(
				pieces[index - 1] ?? "",
				pieces[index + 1] ?? "",
				hasBefore,
				hasAfter,
			);
			pieces.splice(index - 1, 3, joined);
		}
	}
	return pieces.join("");
}
