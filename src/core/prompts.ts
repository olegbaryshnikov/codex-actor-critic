/** Every text the agents receive, built from the dictionary and the user's `prompts` overrides. */
import { readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { isBlank, messageOf } from "./decision.ts";
import { DICTIONARY, type Dictionary } from "./dictionary.ts";
import { bilingualRule, LANGUAGES, type Locale } from "./languages.ts";
import { isRecord, type Setting } from "./settings.ts";
import { render, splitTemplate } from "./templates.ts";

const INSTRUCTIONS = ["handoffInstruction", "completionInstruction", "clarityInstruction"] as const;

/** Prompts the user can replace, with the placeholders each one may use. */
export const PLACEHOLDERS = {
	actorInitial: ["task", "languageInstruction"],
	criticInitialReview: ["task", "clarifications", "output", ...INSTRUCTIONS, "languageInstruction"],
	criticReview: ["clarifications", "output"],
	formulateInitial: ["task", "query", ...INSTRUCTIONS, "languageInstruction"],
	formulateFollowup: ["task", "query"],
	clarification: ["clarifications"],
	critique: ["followup"],
	taskHeader: [],
	outputHeader: [],
	clarificationHeader: [],
	userQueryHeader: [],
	critiqueHeader: [],
	criticTask: INSTRUCTIONS,
	formulateTask: INSTRUCTIONS,
	handoffInstruction: [],
	completionInstruction: [],
	clarityInstruction: [],
	actorLanguageInstruction: ["language"],
	criticLanguageInstruction: ["language", "criticLanguage"],
	criticRespondInLanguage: ["criticLanguage"],
	criticActorFacingLanguage: ["language", "criticLanguage"],
	criticMixedLanguage: ["language", "criticLanguage"],
	emptyOutputPlaceholder: [],
	taskFinishedNote: [],
	reviewCheckpointQuestion: [],
} as const;

export type PromptKey = keyof typeof PLACEHOLDERS;
export type PromptOverrides = { readonly [K in PromptKey]?: string };

const ACTOR_INITIAL = "{{task}}\n\n{{languageInstruction}}";

function isPromptKey(key: string): key is PromptKey {
	return Object.hasOwn(PLACEHOLDERS, key);
}

function readTemplate(value: unknown, baseDir: string | undefined): string {
	if (typeof value === "string") {
		return value;
	}
	if (!isRecord(value) || typeof value["file"] !== "string" || Object.keys(value).length !== 1) {
		throw new Error('expected text or { "file": "<path>" }');
	}
	const file = value["file"];
	if (!isAbsolute(file) && baseDir === undefined) {
		throw new Error(`relative file "${file}" needs a trusted project`);
	}
	return readFileSync(resolve(baseDir ?? "", file), "utf8");
}

export function parsePrompts(value: unknown, baseDir: string | undefined): PromptOverrides {
	if (!isRecord(value)) {
		throw new Error("expected an object");
	}
	const overrides: { [K in PromptKey]?: string } = {};
	for (const [key, source] of Object.entries(value)) {
		if (!isPromptKey(key)) {
			throw new Error(`unknown prompt "${key}"`);
		}
		try {
			const template = readTemplate(source, baseDir);
			if (isBlank(template)) {
				throw new Error("expected non-empty text");
			}
			splitTemplate(template, PLACEHOLDERS[key]);
			overrides[key] = template;
		} catch (error) {
			throw new Error(`${key}: ${messageOf(error)}`);
		}
	}
	return overrides;
}

export function promptsSetting(about: string): Setting<PromptOverrides> {
	return {
		fallback: {},
		about,
		values: "config file only",
		parse: parsePrompts,
		fromText: (text) => text,
		merge: (lower, higher) => ({ ...lower, ...higher }),
	};
}

export interface PromptSettings {
	readonly actorLanguage: Locale | undefined;
	readonly criticLanguage: Locale | undefined;
	readonly bilingual: boolean;
	readonly prompts: PromptOverrides;
}

export interface Prompts {
	/** The user's overrides. */
	readonly custom: PromptOverrides;
	/** Wording with overrides applied, in the language of the agent that reads it. */
	readonly text: Dictionary;
	/** Language instructions; "" when none are needed. */
	readonly actorLanguage: string;
	readonly criticLanguage: string;
}

function actorLanguageInstruction(settings: PromptSettings, text: Dictionary): string {
	const { actorLanguage, criticLanguage, prompts } = settings;
	if (prompts.actorLanguageInstruction !== undefined) {
		const language = actorLanguage === undefined ? "" : LANGUAGES[actorLanguage];
		return render(prompts.actorLanguageInstruction, { language });
	}
	const rule = settings.bilingual ? bilingualRule(actorLanguage, criticLanguage) : "";
	if (rule !== "") {
		return rule;
	}
	return actorLanguage === undefined ? "" : text.actorLanguageInstruction;
}

/** Which language the Critic uses for `review` and `summary` (user) and for `prompt` (Actor). */
function criticFieldLanguages(settings: PromptSettings, text: Dictionary): string {
	const { actorLanguage, criticLanguage, prompts } = settings;
	const language = actorLanguage === undefined ? "" : LANGUAGES[actorLanguage];
	const names = { language, criticLanguage: LANGUAGES[criticLanguage ?? "en"] };
	if (prompts.criticLanguageInstruction !== undefined) {
		return render(prompts.criticLanguageInstruction, names);
	}
	const forUser = render(text.criticRespondInLanguage, { criticLanguage: names.criticLanguage });
	const forActor = render(text.criticActorFacingLanguage, names);
	if (actorLanguage === undefined) {
		return criticLanguage === undefined ? "" : forUser;
	}
	if (criticLanguage === undefined) {
		return forActor;
	}
	return actorLanguage === criticLanguage
		? `${forUser} ${forActor}`
		: render(text.criticMixedLanguage, names);
}

function criticLanguageInstruction(settings: PromptSettings, text: Dictionary): string {
	const fields = criticFieldLanguages(settings, text);
	const rule =
		settings.bilingual && settings.prompts.criticLanguageInstruction === undefined
			? bilingualRule(settings.criticLanguage, settings.actorLanguage)
			: "";
	return [rule, fields].filter((part) => part !== "").join(" ");
}

export function resolvePrompts(settings: PromptSettings): Prompts {
	const { actorLanguage, criticLanguage, prompts } = settings;
	const actor = DICTIONARY[actorLanguage ?? "en"];
	const text: Dictionary = {
		...DICTIONARY[criticLanguage ?? "en"],
		actorLanguageInstruction: actor.actorLanguageInstruction,
		critiqueHeader: actor.critiqueHeader,
		taskFinishedNote: DICTIONARY[actorLanguage ?? criticLanguage ?? "en"].taskFinishedNote,
		...prompts,
	};
	return {
		custom: prompts,
		text,
		actorLanguage: actorLanguageInstruction(settings, text),
		criticLanguage: criticLanguageInstruction(settings, text),
	};
}

function instructions({ text }: Prompts): Readonly<Record<(typeof INSTRUCTIONS)[number], string>> {
	return {
		handoffInstruction: text.handoffInstruction,
		completionInstruction: text.completionInstruction,
		clarityInstruction: text.clarityInstruction,
	};
}

/** The Actor's first message: the task verbatim, plus its language instruction. */
export function actorPrompt(prompts: Prompts, task: string): string {
	const template = prompts.custom.actorInitial ?? ACTOR_INITIAL;
	if (isBlank(task) && template === ACTOR_INITIAL) {
		return prompts.actorLanguage === "" ? task : prompts.actorLanguage;
	}
	return render(template, { task, languageInstruction: prompts.actorLanguage });
}

/** User notes for the Critic; "" when there are none. */
export function notesPrompt({ custom, text }: Prompts, notes: readonly string[]): string {
	const clarifications = notes.filter((note) => !isBlank(note)).join("\n\n");
	const template = custom.clarification ?? `${text.clarificationHeader}\n{{clarifications}}`;
	return clarifications === "" ? "" : render(template, { clarifications });
}

/** The first message of a Critic session: task, notes, Actor output and how to decide. */
export function firstReviewPrompt(
	prompts: Prompts,
	task: string,
	notes: readonly string[],
	output: string,
): string {
	const { custom, text } = prompts;
	const taskPart = isBlank(task) ? "" : `${text.taskHeader}\n{{task}}\n\n`;
	const template =
		custom.criticInitialReview ??
		`${taskPart}{{clarifications}}\n\n${text.outputHeader}\n{{output}}\n\n${text.criticTask}\n{{languageInstruction}}`;
	return render(template, {
		task: isBlank(task) ? "" : task,
		clarifications: notesPrompt(prompts, notes),
		output,
		...instructions(prompts),
		languageInstruction: prompts.criticLanguage,
	});
}

/** Every later review: only what the Critic has not seen yet. */
export function reviewPrompt(prompts: Prompts, notes: readonly string[], output: string): string {
	const template =
		prompts.custom.criticReview ?? `{{clarifications}}\n\n${prompts.text.outputHeader}\n{{output}}`;
	return render(template, { clarifications: notesPrompt(prompts, notes), output });
}

/** Asks the Critic to turn the user's query into the Actor's task (`criticFirst`). */
export function planPrompt(prompts: Prompts, query: string, isFirst: boolean): string {
	const { custom, text } = prompts;
	const task = isBlank(query) ? "" : query;
	if (!isFirst) {
		const next =
			custom.formulateFollowup ?? `${text.userQueryHeader}\n{{task}}\n\n${text.formulateNext}`;
		return render(next, { task, query: task });
	}
	const first =
		custom.formulateInitial ??
		`${text.userQueryHeader}\n{{task}}\n\n${text.formulateTask}\n{{languageInstruction}}`;
	return render(first, {
		task,
		query: task,
		...instructions(prompts),
		languageInstruction: prompts.criticLanguage,
	});
}

/** A Critic follow-up labelled as another agent's critique (`followupAs: "critique"`). */
export function critiquePrompt({ custom, text }: Prompts, followup: string): string {
	return render(custom.critique ?? `${text.critiqueHeader}\n{{followup}}`, { followup });
}

export function finishedMessage({ text }: Prompts, summary: string): string {
	return isBlank(summary) ? text.taskFinishedNote : summary;
}
