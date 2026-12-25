import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Store } from "../src/core/store.ts";
import { watchTask } from "../src/loop.ts";
import { createState, createTask, type State } from "../src/state.ts";
import { type CriticTurn, Session } from "./session.ts";

const sessions: Session[] = [];
function open(config: Readonly<Record<string, unknown>> = {}): Session {
	const session = new Session(config);
	sessions.push(session);
	return session;
}
afterEach(() => {
	for (const session of sessions.splice(0)) {
		session.close();
	}
});

const FIX: CriticTurn = {
	answer: { decision: "submit_followup", prompt: "Handle NaN.", review: "NaN is missing." },
};
const ACCEPT: CriticTurn = { answer: { decision: "finish_task", summary: "Verified." } };
const WORK = "✓ shell npm test";

describe("the loop", () => {
	it("aborts a cancelled old task without clearing its replacement", () => {
		const directory = mkdtempSync(join(tmpdir(), "codex-cancel-race-"));
		try {
			const store = new Store<State>(
				join(directory, "state.json"),
				createState,
				(value): value is State =>
					typeof value === "object" && value !== null && "version" in value && value.version === 2,
			);
			const oldTask = createTask("old");
			store.update((state) => {
				state.task = oldTask;
			});
			const watcher = watchTask(store, oldTask);
			const newTask = createTask("replacement");
			store.update((state) => {
				state.task = newTask;
			});
			process.emit("SIGTERM");
			assert.equal(watcher.signal.aborted, true);
			assert.equal(store.read().task?.id, newTask.id);
			watcher.close();
		} finally {
			rmSync(directory, { recursive: true, force: true });
		}
	});
	it("plans before the Actor, keeps the original request authoritative, and resumes the same Critic thread", () => {
		const session = open({ criticFirst: true, show: "both" });
		session.critic(
			{
				answer: {
					decision: "submit_followup",
					prompt: "Implement the requested clamp.",
					review: "PRIVATE REVIEW NOTE",
				},
			},
			ACCEPT,
		);
		const submitted = session.prompt("$actor-critic Add clamp().");
		const output = JSON.stringify(submitted);
		assert.match(output, /Implement the requested clamp/);
		assert.match(output, /original user request remains visible and authoritative/i);
		assert.doesNotMatch(output, /PRIVATE REVIEW NOTE/);
		assert.doesNotMatch(String(submitted["systemMessage"]), /PRIVATE REVIEW NOTE/);
		assert.match(session.log(), /PRIVATE REVIEW NOTE/);
		assert.match(session.prompts()[0] ?? "", /# Запрос пользователя|# User query/);
		assert.equal(session.calls("thread/start").length, 1);
		assert.deepEqual(session.stop("Implemented."), { systemMessage: `${WORK}\n\nVerified.` });
		assert.equal(session.calls("thread/resume")[0]?.["threadId"], "critic-1");
		assert.equal(session.calls("turn/start").length, 2);
	});

	it("treats finish_task during formulation as a successful no-work result", () => {
		const session = open({ criticFirst: true });
		session.critic({ answer: { decision: "finish_task", summary: "No work." } });
		const response = session.prompt("$actor-critic Add clamp().");
		assert.equal(response["decision"], "block");
		assert.match(String(response["reason"]), /no Actor work is needed\. No work\./i);
		assert.doesNotMatch(JSON.stringify(response), /hookSpecificOutput/);
		assert.equal(session.calls("turn/start").length, 1);
		assert.match(session.command("status"), /task: none[\s\S]*lastOutcome: finished/);
	});

	it("fails closed on Critic errors, cancellation, and malformed decisions", () => {
		for (const turn of [
			{ error: "provider unavailable" },
			{ status: "interrupted" as const },
			{ answer: "not a handoff" },
		]) {
			const session = open({ criticFirst: true });
			session.critic(turn);
			const response = session.prompt("$actor-critic Do the work.");
			assert.equal(response["decision"], "block");
			assert.equal(session.calls("turn/start").length, 1);
			assert.match(session.command("status"), /task: none/);
			session.close();
		}
	});

	it("uses custom formulation prompts", () => {
		const session = open({
			criticFirst: true,
			prompts: { formulateInitial: "CUSTOM FORMULATION: {{task}}" },
		});
		session.critic({ answer: { decision: "submit_followup", prompt: "Do it." } });
		session.prompt("$actor-critic Keep the behavior.");
		assert.match(session.prompts()[0] ?? "", /^CUSTOM FORMULATION: Keep the behavior\./);
	});

	it("sends the Actor back to work until the Critic accepts", () => {
		const session = open();
		session.critic(FIX, ACCEPT);
		const { hookSpecificOutput } = session.prompt("$actor-critic Add clamp().");
		assert.match(JSON.stringify(hookSpecificOutput), /You are the Actor/);
		assert.deepEqual(session.stop("Added clamp."), {
			decision: "block",
			reason: "Handle NaN.",
			systemMessage: `${WORK}\n\nNaN is missing.`,
		});
		assert.deepEqual(session.stop("Handled NaN."), { systemMessage: `${WORK}\n\nVerified.` });

		const [first = "", second = ""] = session.prompts();
		assert.match(
			first,
			/^# Task other agent is doing\nAdd clamp\(\)\.\n\n# Its output\nAdded clamp\./,
		);
		assert.match(second, /^# Its output\nHandled NaN\.\n\nDo not modify files\./);
		assert.equal(session.calls("thread/start").length, 1);
		assert.equal(session.calls("thread/resume")[0]?.["threadId"], "critic-1");
	});

	it("does not intercept $critic-note or $critic: as the $critic <note> command", () => {
		const session = open();
		assert.deepEqual(session.prompt("$critic-note please keep the hyphen."), {});
		assert.deepEqual(session.prompt("$critic: please keep the colon."), {});
		assert.deepEqual(session.stop("Done."), {});
		assert.deepEqual(session.prompt("$critic please check this."), {
			decision: "block",
			reason: "Usage: $critic <note>, while a task is running.",
		});
	});

	it("reviews only tasks that were started with $actor-critic", () => {
		const session = open();
		assert.deepEqual(session.prompt("Add clamp()."), {});
		assert.deepEqual(session.stop("Done."), {});
		assert.equal(session.command("off"), "Actor-Critic is off.");
		assert.deepEqual(session.prompt("$actor-critic Add clamp()."), {});
		assert.deepEqual(session.stop("Done."), {});
		assert.deepEqual(session.calls("initialize"), []);
	});

	it("replaces a task that never finished, for example after an interrupt", () => {
		const session = open();
		session.critic(ACCEPT);
		session.prompt("$actor-critic Old request.");
		session.prompt("$actor-critic New request.");
		session.stop("Done.");
		assert.match(session.prompts()[0] ?? "", /^# Task other agent is doing\nNew request\./);
	});

	it("stops at maxRounds and shows the follow-up that the Actor never gets", () => {
		const session = open({ maxRounds: 1, show: "both" });
		session.critic(FIX, FIX);
		session.prompt("$actor-critic Task.");
		session.stop("One.");
		assert.deepEqual(session.stop("Two."), {
			systemMessage: `${WORK}\n\nActor-Critic reached maxRounds (1).\n\nNaN is missing.\n\nHandle NaN.`,
		});
		assert.match(session.command("status"), /task: none\n.*\nlastOutcome: max_rounds/);
	});

	it("writes the Critic's work to the log while it happens", () => {
		const session = open();
		session.critic({ commentary: "Checking.", retry: "Overloaded", ...ACCEPT });
		session.prompt("$actor-critic Task.");
		session.stop("Done.");
		assert.match(
			session.log(),
			/^\n--- .*\n! Overloaded \(retrying\)\nChecking\.\n… shell npm test\n✓ shell npm test\n$/,
		);
	});

	it("runs one review when Codex fires the same Stop event twice", async () => {
		const session = open();
		session.critic({ hang: true }, ACCEPT);
		session.prompt("$actor-critic Task.");
		const first = session.startStop("Done.");
		while (session.calls("turn/start").length === 0) {
			await delay(20);
		}
		assert.deepEqual(session.stop("Done."), {});
		session.command("off");
		await once(first, "close");
		assert.equal(session.calls("turn/start").length, 1);
	});
});

describe("notes", () => {
	it("go to the Critic only, also while it reviews", () => {
		const session = open();
		session.critic({ ...ACCEPT, note: "Also reject NaN." }, ACCEPT);
		session.prompt("$actor-critic Task.");
		assert.deepEqual(session.prompt("$critic Use ESM."), {
			decision: "block",
			reason: "Sent to the Critic.",
		});
		session.stop("Done.");
		assert.match(session.prompts()[0] ?? "", /# User clarification\nUse ESM\./);
		assert.match(session.prompts()[1] ?? "", /^# User clarification\nAlso reject NaN\.\n\nDo not/);
	});

	it("need a running task", () => {
		assert.match(String(open().prompt("$critic Use ESM.")["reason"]), /Usage: \$critic <note>/);
	});
});

describe("a Critic that cannot decide never confirms the task", () => {
	const cases: readonly (readonly [string, CriticTurn, RegExp])[] = [
		["fails with an error", { error: "Unauthorized" }, /Unauthorized/],
		["ends the turn early", { status: "failed", answer: "" }, /ended as failed/],
		["crashes", { crash: "secret-token" }, /Codex exited with code 3/],
		["asks for approval", { asksForApproval: true }, /asked for approval or input/],
		["could write files", { canWrite: true }, /read-only permissions/],
		["answers with text", { answer: "Looks good!" }, /did not answer with a decision/],
		["invents a decision", { answer: { decision: "maybe" } }, /unknown decision "maybe"/],
		["sends no instruction", { answer: { decision: "submit_followup" } }, /blank prompt/],
	];
	for (const [name, turn, reason] of cases) {
		it(name, () => {
			const session = open();
			session.critic(turn);
			session.prompt("$actor-critic Task.");
			const { decision, systemMessage } = session.stop("Done.");
			assert.equal(decision, undefined);
			assert.match(String(systemMessage), /The Critic could not review this: /);
			assert.match(String(systemMessage), reason);
			assert.doesNotMatch(String(systemMessage), /secret-token/);
			assert.match(session.command("status"), /lastOutcome: (?:error|inconclusive)/);
		});
	}
});

it("off stops a Critic that is working", { timeout: 20_000 }, async () => {
	const session = open();
	session.critic({ hang: true });
	session.prompt("$actor-critic Task.");
	const hook = session.startStop("Done.");
	let output = "";
	hook.stdout?.on("data", (chunk) => {
		output += String(chunk);
	});
	while (session.calls("turn/start").length === 0) {
		await delay(20);
	}
	const closed = once(hook, "close");
	session.command("off");
	assert.deepEqual(await closed, [0, null]);
	assert.equal(output, "");
	assert.equal(session.calls("turn/interrupt").length, 1);
});

describe("settings", () => {
	it("show: actor hides the Critic's output but not errors", () => {
		const session = open({ show: "actor" });
		session.critic(FIX, ACCEPT);
		session.prompt("$actor-critic Task.");
		assert.deepEqual(session.stop("One."), { decision: "block", reason: "Handle NaN." });
		assert.deepEqual(session.stop("Two."), {});
		assert.match(session.command("show critic"), /"show": expected one of both, actor/);
	});

	it("passes model and effort to the Critic", () => {
		const session = open({ criticModel: "gpt-test", criticThinking: "high" });
		session.critic(ACCEPT);
		session.prompt("$actor-critic Task.");
		session.stop("Done.");
		assert.equal(session.calls("thread/start")[0]?.["model"], "gpt-test");
		assert.equal(session.calls("turn/start")[0]?.["effort"], "high");
	});

	it("labels follow-ups and tells each agent which language to use for whom", () => {
		const session = open({
			followupAs: "critique",
			actorLanguage: "de",
			criticLanguage: "en",
			bilingual: true,
		});
		session.critic(FIX);
		const { hookSpecificOutput } = session.prompt("$actor-critic Task.");
		assert.match(JSON.stringify(hookSpecificOutput), /ausschließlich auf English\./);
		assert.match(String(session.stop("Fertig.")["reason"]), /^# .+\nHandle NaN\.$/);
		assert.match(session.prompts()[0] ?? "", /to the other agent only in Deutsch \(German\)\./);
	});

	it("tells commands from tasks", () => {
		const session = open();
		assert.equal(session.command("maxRounds 3"), "Actor-Critic: maxRounds 3");
		assert.match(session.command(""), /maxRounds: 3/);
		assert.match(session.command("show"), /Usage: show <both\|actor\|default>/);
		const { decision, hookSpecificOutput } = session.prompt("$actor-critic show the login page");
		assert.equal(decision, undefined);
		assert.notEqual(hookSpecificOutput, undefined);
		assert.equal(session.command("reset"), "Actor-Critic was reset.");
		assert.match(session.command("status"), /maxRounds: 10/);
	});

	it("reports what is wrong with the config file and keeps working", () => {
		const session = open({ maxIterations: 3, clarificationRouting: "actor" });
		assert.match(
			session.command("status"),
			/"maxIterations" is now "maxRounds"; "clarificationRouting"/,
		);
	});
});

it("uses configured prompts.actorInitial in Actor task context", () => {
	const session = open({
		prompts: { actorInitial: "[ACTOR TASK] {{task}} :: {{languageInstruction}}" },
	});
	const response = session.prompt("$actor-critic Build it.");
	assert.match(JSON.stringify(response["hookSpecificOutput"]), /\[ACTOR TASK\] Build it\./);
});
