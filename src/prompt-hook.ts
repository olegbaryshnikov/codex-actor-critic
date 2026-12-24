/** UserPromptSubmit hook: `$actor-critic <task>` starts a task; commands and notes are handled here. */
import { loadSettings, SESSION_SETTINGS } from "./config.ts";
import { isBlank, messageOf } from "./core/decision.ts";
import { actorPrompt, resolvePrompts } from "./core/prompts.ts";
import type { Store } from "./core/store.ts";
import { runCommand } from "./loop.ts";
import { createTask, openState, readInput, type State } from "./state.ts";

const ACTOR_ROLE =
	"Actor-Critic mode is active. You are the Actor: implement the user's request in this thread. A separate persistent Critic reviews the workspace after your turn. Follow its instructions without asking the user to relay them. Do not claim verified completion unless the Critic confirms it.";

const COMMANDS = ["status", "on", "off", "reset"];
const SETTING_NAMES = Object.keys(SESSION_SETTINGS).map((name) => name.toLowerCase());

/** `show actor` is a command, but `show the login page` is a task: a setting takes one word. */
function isCommand(text: string): boolean {
	const [name = "", ...values] = text.toLowerCase().split(/\s+/);
	return (
		(values.length === 0 && (name === "" || COMMANDS.includes(name))) ||
		(values.length <= 1 && SETTING_NAMES.includes(name))
	);
}

/** Answers the user directly; the Actor never sees the prompt. */
function reply(reason: string): unknown {
	return { decision: "block", reason };
}

function addNote(store: Store<State>, note: string): unknown {
	return store.update((state) => {
		if (state.task === null || isBlank(note)) {
			return reply("Usage: $critic <note>, while a task is running.");
		}
		state.notes.push(note);
		return reply("Sent to the Critic.");
	});
}

function startTask(store: Store<State>, request: string): unknown {
	return store.update((state) => {
		const { settings, problems } = loadSettings(state.changes);
		if (!settings.enabled) {
			return undefined;
		}
		state.task = createTask(request);
		state.notes = [];
		const prompts = resolvePrompts(settings);
		const context = [ACTOR_ROLE, actorPrompt(prompts, request)];
		const additionalContext = context.filter((text) => text !== "").join("\n\n");
		return {
			hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext },
			...(problems.length === 0 ? {} : { systemMessage: problems.join("\n") }),
		};
	});
}

function handlePrompt(store: Store<State>, prompt: string): unknown {
	const [, name, text = ""] = /^\s*\$(actor-critic|critic)(?:\s+(.*))?$/is.exec(prompt) ?? [];
	if (name?.toLowerCase() === "critic") {
		return addNote(store, text);
	}
	if (name !== undefined && isCommand(text.trim())) {
		try {
			return reply(runCommand(store, text));
		} catch (error) {
			return reply(messageOf(error));
		}
	}
	return /\$actor-critic\b/i.test(prompt)
		? startTask(store, prompt.replace(/\$actor-critic\b\s*/i, ""))
		: undefined;
}

if (process.env["ACTOR_CRITIC_CHILD"] !== "1") {
	const input = readInput();
	const prompt = typeof input["prompt"] === "string" ? input["prompt"] : "";
	const response = handlePrompt(openState(input), prompt);
	if (response !== undefined) {
		process.stdout.write(`${JSON.stringify(response)}\n`);
	}
}
