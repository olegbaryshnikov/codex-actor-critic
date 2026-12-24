/**
 * Settings engine. A port declares one table; config files, CLI flags and chat commands all use
 * the names, parsers and descriptions from that table.
 */
import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { messageOf } from "./decision.ts";
import { type Locale, resolveLocale } from "./languages.ts";

export interface Setting<T> {
	readonly fallback: T;
	readonly about: string;
	/** Accepted values, shown in usage messages. */
	readonly values: string;
	/** Checks a JSON value. Relative file references resolve against `baseDir`. */
	readonly parse: (value: unknown, baseDir: string | undefined) => T;
	/** Turns command or flag text into the JSON value that `parse` checks. */
	readonly fromText: (text: string) => unknown;
	/** Combines the value of a lower layer with this one. Default: replace. */
	readonly merge?: (lower: T, higher: T) => T;
}

// biome-ignore lint/suspicious/noExplicitAny: `merge` makes Setting invariant, so a table of mixed settings needs `any`.
export type Table = Readonly<Record<string, Setting<any>>>;
export type Values<T extends Table> = { readonly [K in keyof T]: T[K]["fallback"] };
/** Some of the settings. `null` resets a setting to its default. */
export type Layer<T extends Table> = {
	readonly [K in keyof T]?: T[K]["fallback"] | null | undefined;
};

/** Names from version 0.1.0. They are rejected with a pointer to the current name. */
const RENAMED: Readonly<Record<string, string>> = {
	followupFraming: "followupAs",
	midTaskInputTarget: "midTaskInput",
	clarificationRouting: "midTaskInput",
	formulateTaskWithCritic: "criticFirst",
	criticReviewCheckpoint: "askBeforeReview",
	maxIterations: "maxRounds",
	criticThinkingLevel: "criticThinking",
	actorPrompt: "prompts.actorInitial",
	criticPrompt: "prompts.criticInitialReview",
};

export function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function flag(fallback: boolean, about: string): Setting<boolean> {
	return {
		fallback,
		about,
		values: "on|off",
		parse: (value) => {
			if (typeof value !== "boolean") {
				throw new Error("expected true or false");
			}
			return value;
		},
		fromText: (text) => (text === "on" ? true : text === "off" ? false : text),
	};
}

export function choice<const T extends string, F extends T | undefined>(
	options: readonly T[],
	fallback: F,
	about: string,
): Setting<T | F> {
	return {
		fallback,
		about,
		values: options.join("|"),
		parse: (value) => {
			const option = options.find((item) => item === value);
			if (option === undefined) {
				throw new Error(`expected one of ${options.join(", ")}`);
			}
			return option;
		},
		fromText: (text) => text,
	};
}

export function wholeNumber(fallback: number, about: string): Setting<number> {
	return {
		fallback,
		about,
		values: "0, 1, 2…",
		parse: (value) => {
			if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
				throw new Error("expected a whole number, 0 or more");
			}
			return value;
		},
		fromText: (text) => (/^\d+$/.test(text) ? Number(text) : text),
	};
}

export function text(about: string, values: string): Setting<string | undefined> {
	return {
		fallback: undefined,
		about,
		values,
		parse: (value) => {
			if (typeof value !== "string" || value.trim() === "") {
				throw new Error("expected non-empty text");
			}
			return value.trim();
		},
		fromText: (value) => value,
	};
}

export function language(about: string): Setting<Locale | undefined> {
	return {
		fallback: undefined,
		about,
		values: "en, ru, de…",
		parse: resolveLocale,
		fromText: (value) => value,
	};
}

/** A list of names; `allowed` limits them when the host only supports some. */
export function names(
	fallback: readonly string[],
	about: string,
	allowed?: readonly string[],
): Setting<readonly string[]> {
	return {
		fallback,
		about,
		values: fallback.join(","),
		parse: (value) => {
			if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
				throw new Error("expected a list of names");
			}
			const unknown = value.find((item) => allowed !== undefined && !allowed.includes(item));
			if (unknown !== undefined) {
				throw new Error(`"${unknown}" is not one of ${allowed?.join(", ")}`);
			}
			return value;
		},
		fromText: (value) => value.split(",").map((item) => item.trim()),
	};
}

/** Checks a JSON object against the table. Throws once, listing every problem. */
export function parseLayer<T extends Table>(table: T, raw: unknown, baseDir?: string): Layer<T> {
	if (!isRecord(raw)) {
		throw new Error("expected a JSON object");
	}
	const layer: Record<string, unknown> = {};
	const problems: string[] = [];
	for (const [name, value] of Object.entries(raw)) {
		const setting = Object.hasOwn(table, name) ? table[name] : undefined;
		const renamed = Object.hasOwn(RENAMED, name) ? RENAMED[name] : undefined;
		if (setting === undefined) {
			problems.push(
				renamed === undefined ? `unknown setting "${name}"` : `"${name}" is now "${renamed}"`,
			);
		} else if (value === null) {
			layer[name] = null;
		} else if (value !== undefined) {
			try {
				layer[name] = setting.parse(value, baseDir);
			} catch (error) {
				problems.push(`"${name}": ${messageOf(error)}`);
			}
		}
	}
	if (problems.length > 0) {
		throw new Error(problems.join("; "));
	}
	return layer as Layer<T>;
}

/** Reads a JSON config file. A missing file is not an error. */
export function readLayer<T extends Table>(table: T, path: string): Layer<T> | undefined {
	let json: string;
	try {
		json = readFileSync(path, "utf8");
	} catch (error) {
		if (error instanceof Error && "code" in error && error.code === "ENOENT") {
			return undefined;
		}
		throw error;
	}
	return parseLayer(table, JSON.parse(json), dirname(path));
}

/** Combines layers; later layers win. */
export function mergeLayers<T extends Table>(
	table: T,
	layers: readonly (Layer<T> | undefined)[],
): Values<T> {
	const values: Record<string, unknown> = {};
	for (const [name, setting] of Object.entries(table)) {
		let current: unknown = setting.fallback;
		for (const layer of layers) {
			const value: unknown = layer?.[name];
			if (value === null) {
				current = setting.fallback;
			} else if (value !== undefined) {
				current = setting.merge === undefined ? value : setting.merge(current, value);
			}
		}
		values[name] = current;
	}
	return values as Values<T>;
}

export function usage(table: Table): string {
	return Object.entries(table)
		.map(([name, setting]) => `${name} <${setting.values}>`)
		.join("\n");
}

/** Reads `<name> <value>` typed by the user, for example `maxRounds 5` or `criticModel default`. */
export function parseCommand<T extends Table>(table: T, name: string, value: string): Layer<T> {
	const key = Object.keys(table).find((item) => item.toLowerCase() === name.toLowerCase());
	const setting = key === undefined ? undefined : table[key];
	if (key === undefined || setting === undefined) {
		throw new Error(`Unknown setting "${name}". Available:\n${usage(table)}`);
	}
	if (value === "") {
		throw new Error(`Usage: ${key} <${setting.values}|default>`);
	}
	return parseLayer(table, { [key]: value === "default" ? null : setting.fromText(value) });
}

export type Command<T extends Table> =
	| { readonly kind: "status" }
	| { readonly kind: "reset" }
	| { readonly kind: "change"; readonly layer: Layer<T>; readonly reply: string };

/** Reads the text after the command name: `status`, `reset`, `on`, `off` or `<setting> <value>`. */
export function readCommand<T extends Table>(table: T, input: string): Command<T> {
	const [name = "", ...rest] = input.trim().split(/\s+/);
	if (name === "" || name === "status") {
		return { kind: "status" };
	}
	if (name === "reset") {
		return { kind: "reset" };
	}
	if (name === "on" || name === "off") {
		const layer = parseCommand(table, "enabled", name);
		return { kind: "change", layer, reply: `Actor-Critic is ${name}.` };
	}
	const value = rest.join(" ");
	const layer = parseCommand(table, name, value);
	return { kind: "change", layer, reply: `Actor-Critic: ${name} ${value}` };
}

export function describeValues(values: Readonly<Record<string, unknown>>): string {
	return Object.entries(values)
		.map(([name, value]) => {
			const shown = isRecord(value) ? Object.keys(value) : value;
			const list = Array.isArray(shown) ? shown.join(", ") : String(shown ?? "default");
			return `${name}: ${list === "" ? "default" : list}`;
		})
		.join("\n");
}
