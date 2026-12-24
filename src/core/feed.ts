/** Live record of what the Critic writes and does. Each port decides how to show it. */
export type FeedItem =
	| { readonly kind: "text"; readonly text: string }
	| {
			readonly kind: "tool";
			readonly id: string;
			readonly name: string;
			readonly detail: string;
			readonly status: "running" | "done" | "failed";
	  }
	| { readonly kind: "notice"; readonly text: string };

const DETAIL_KEYS = ["command", "file_path", "path", "pattern", "query"] as const;
const DETAIL_LENGTH = 100;
const QUIET_AFTER_MS = 20_000;
const TOOL_MARKS = { running: "…", done: "✓", failed: "✗" } as const;

/** One line that says what a tool call is about, taken from its most telling argument. */
export function describeArguments(args: unknown): string {
	if (typeof args !== "object" || args === null) {
		return "";
	}
	const values: Readonly<Record<string, unknown>> = { ...args };
	const key = DETAIL_KEYS.find((name) => typeof values[name] === "string");
	const text = key === undefined ? "" : String(values[key]).replace(/\s+/g, " ").trim();
	return text.length > DETAIL_LENGTH ? `${text.slice(0, DETAIL_LENGTH - 1)}…` : text;
}

export function formatItem(item: FeedItem): string {
	if (item.kind === "text") {
		return item.text;
	}
	if (item.kind === "notice") {
		return `! ${item.text}`;
	}
	return `${TOOL_MARKS[item.status]} ${item.name} ${item.detail}`.trimEnd();
}

export function formatDuration(ms: number): string {
	const seconds = Math.floor(ms / 1000);
	return seconds < 60
		? `${seconds}s`
		: `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

export class Feed {
	readonly startedAt: number;
	readonly #onChange: (item: FeedItem | undefined) => void;
	#items: FeedItem[] = [];
	#draft = "";
	#activeAt: number;

	/** `onChange` gets the item that was added or finished, or undefined while text is streaming. */
	constructor(onChange: (item: FeedItem | undefined) => void = () => {}) {
		this.#onChange = onChange;
		this.startedAt = Date.now();
		this.#activeAt = this.startedAt;
	}

	get items(): readonly FeedItem[] {
		return this.#items;
	}

	/** Text that is still being written. */
	get draft(): string {
		return this.#draft;
	}

	stream(draft: string): void {
		this.#draft = draft;
		this.#changed(undefined);
	}

	text(text: string): void {
		this.#draft = "";
		if (text.trim() !== "") {
			this.#add({ kind: "text", text: text.trim() });
		}
	}

	notice(text: string): void {
		this.#add({ kind: "notice", text });
	}

	toolStarted(id: string, name: string, args: unknown): void {
		this.#add({ kind: "tool", id, name, detail: describeArguments(args), status: "running" });
	}

	toolEnded(id: string, isError: boolean): void {
		const index = this.#items.findIndex((item) => item.kind === "tool" && item.id === id);
		const item = this.#items[index];
		if (item?.kind === "tool") {
			const ended: FeedItem = { ...item, status: isError ? "failed" : "done" };
			this.#items[index] = ended;
			this.#changed(ended);
		}
	}

	/** Elapsed time, plus how long nothing has happened: the sign of a stuck model. */
	status(now = Date.now()): string {
		const quiet = now - this.#activeAt;
		const elapsed = formatDuration(now - this.startedAt);
		return quiet < QUIET_AFTER_MS
			? elapsed
			: `${elapsed}, no activity for ${formatDuration(quiet)}`;
	}

	#add(item: FeedItem): void {
		this.#items.push(item);
		this.#changed(item);
	}

	#changed(item: FeedItem | undefined): void {
		this.#activeAt = Date.now();
		this.#onChange(item);
	}
}
