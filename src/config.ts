import { homedir } from "node:os";
import { join } from "node:path";
import { messageOf } from "./core/decision.ts";
import { promptsSetting } from "./core/prompts.ts";
import {
	choice,
	flag,
	type Layer,
	language,
	mergeLayers,
	parseLayer,
	readLayer,
	type Table,
	text,
	type Values,
	wholeNumber,
} from "./core/settings.ts";

const HOME = join(process.env["CODEX_HOME"] ?? join(homedir(), ".codex"), "actor-critic");
export const STATE_DIR = join(HOME, "sessions");
/** Everything the Critic writes and runs, while it happens. */
export const LOG_PATH = join(HOME, "critic.log");

/** Settings that `$actor-critic` may also change for one session. */
export const SESSION_SETTINGS = {
	enabled: flag(true, "Run the Critic after the Actor"),
	show: choice(["both", "actor"], "both", "Whose output to show"),
	maxRounds: wholeNumber(10, "Critic follow-ups per task, 0 = no limit"),
	criticFirst: flag(false, "Critic turns your request into the Actor's first task"),
	followupAs: choice(["user", "critique"], "user", "How a Critic follow-up reaches the Actor"),
	actorLanguage: language("Actor language"),
	criticLanguage: language("Critic language"),
	bilingual: flag(false, "Agents use their own language for you, the other's for each other"),
	criticModel: text("Critic model, default: your Codex model", "model"),
	criticThinking: text("Critic reasoning effort, default: your Codex setting", "effort"),
} satisfies Table;

export const SETTINGS = {
	...SESSION_SETTINGS,
	prompts: promptsSetting("Replacements for the built-in prompts"),
} satisfies Table;

export type Settings = Values<typeof SETTINGS>;
export type SessionLayer = Layer<typeof SESSION_SETTINGS>;

export interface LoadedSettings {
	readonly settings: Settings;
	/** Sources that were ignored, and why. */
	readonly problems: readonly string[];
}

/** Later sources win: config file, environment, session commands. */
export function loadSettings(session: SessionLayer): LoadedSettings {
	const path = join(HOME, "config.json");
	const { ACTOR_CRITIC_MODEL: model, ACTOR_CRITIC_MAX_ROUNDS: maxRounds } = process.env;
	const problems: string[] = [];
	const attempt = <T>(source: string, read: () => T): T | undefined => {
		try {
			return read();
		} catch (error) {
			problems.push(`Ignored ${source}: ${messageOf(error)}`);
			return undefined;
		}
	};
	const settings = mergeLayers<typeof SETTINGS>(SETTINGS, [
		attempt(path, () => readLayer(SETTINGS, path)),
		attempt("ACTOR_CRITIC_* variables", () =>
			parseLayer(SESSION_SETTINGS, {
				criticModel: model,
				maxRounds:
					maxRounds === undefined ? undefined : SESSION_SETTINGS.maxRounds.fromText(maxRounds),
			}),
		),
		session,
	]);
	return { settings, problems };
}
