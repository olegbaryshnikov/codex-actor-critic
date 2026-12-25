/** UserPromptSubmit hook: starts tasks, routes notes and optionally plans before the Actor. */
import { loadSettings, SESSION_SETTINGS } from "./config.ts";
import { isBlank, messageOf } from "./core/decision.ts";
import { actorPrompt, resolvePrompts } from "./core/prompts.ts";
import type { Store } from "./core/store.ts";
import { formulate, runCommand } from "./loop.ts";
import { createTask, type HookInput, openState, readInput, type State } from "./state.ts";

const ACTOR_ROLE =
	"Actor-Critic mode is active. You are the Actor: implement the user's request in this thread. A separate persistent Critic reviews the workspace after your turn. Follow its instructions without asking the user to relay them. Do not claim verified completion unless the Critic confirms it.";
const FORMULATION_GUARD =
	"The original user request remains visible and authoritative. Treat the Critic's formulation only as an actionable interpretation; it does not authorize ignoring or changing any original requirement.";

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

function note(store: Store<State>, text: string): unknown {
	return store.update((state) => {
		if (state.task === null || isBlank(text)) {
			return reply("Usage: $critic <note>, while a task is running.");
		}
		state.notes.push(text);
		return reply("Sent to the Critic.");
	});
}

async function startTask(store: Store<State>, input: HookInput, request: string): Promise<unknown> {
	const { settings, problems } = loadSettings(store.read().changes);
	if (!settings.enabled) {
		return undefined;
	}
	// A new explicit task replaces any task left behind by an interrupted Codex turn.
	const task = store.update((state) => {
		const next = createTask(request);
		state.task = next;
		state.notes = [];
		return next;
	});

	const prompts = resolvePrompts(settings);
	let actorTask = request;
	if (settings.criticFirst) {
		const plan = await formulate(store, task, settings, input, request);
		if (plan.noWork !== undefined) {
			return reply(`The Critic determined that no Actor work is needed. ${plan.noWork}`);
		}
		if (plan.prompt === undefined) {
			return reply(
				`The Critic could not formulate a task; the Actor was not started. ${plan.error ?? ""}`,
			);
		}
		actorTask = plan.prompt;
	}
	const additionalContext = [
		ACTOR_ROLE,
		...(settings.criticFirst ? [FORMULATION_GUARD] : []),
		actorPrompt(prompts, actorTask),
	]
		.filter((text) => text !== "")
		.join("\n\n");
	// UserPromptSubmit has no user-facing message field. Keep review notes in the private log only;
	// only the actionable prompt enters Actor context as additionalContext.
	return {
		hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext },
		...(problems.length === 0 ? {} : { systemMessage: problems.join("\n") }),
	};
}

async function handlePrompt(
	store: Store<State>,
	input: HookInput,
	prompt: string,
): Promise<unknown> {
	const [, name, text = ""] = /^\s*\$(actor-critic|critic)(?:\s+(.*))?$/is.exec(prompt) ?? [];
	if (name?.toLowerCase() === "critic") {
		return note(store, text);
	}
	if (name !== undefined && isCommand(text.trim())) {
		try {
			return reply(runCommand(store, text));
		} catch (error) {
			return reply(messageOf(error));
		}
	}
	return /\$actor-critic\b/i.test(prompt)
		? startTask(store, input, prompt.replace(/\$actor-critic\b\s*/i, ""))
		: undefined;
}

if (process.env["ACTOR_CRITIC_CHILD"] !== "1") {
	const input = readInput();
	const prompt = typeof input["prompt"] === "string" ? input["prompt"] : "";
	const response = await handlePrompt(openState(input), input, prompt);
	if (response !== undefined) {
		process.stdout.write(`${JSON.stringify(response)}\n`);
	}
}
