/** Stop hook: the Critic reviews the Actor's turn and either sends it back to work or accepts it. */
import { spawnSync } from "node:child_process";
import { formatItem } from "./core/feed.ts";
import { openLog } from "./live.ts";
import { review, type StopOutput } from "./loop.ts";
import { readInput } from "./state.ts";

/** The Critic reviews the whole repository even if Codex was started in a subdirectory. */
function workspaceRoot(cwd: string): string {
	const git = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf8" });
	return git.status === 0 ? git.stdout.trim() : cwd;
}

if (process.env["ACTOR_CRITIC_CHILD"] !== "1") {
	const input = readInput();
	const { last_assistant_message: message } = input;
	const cwd = workspaceRoot(input.cwd);
	const feed = openLog(cwd);
	const output = typeof message === "string" ? message : "";
	const response = await review({ input, output, cwd, feed });
	if (response !== undefined) {
		// Codex cannot show the Critic's work live, so it comes along with the result.
		const work = feed.items.map(formatItem).join("\n");
		const { systemMessage } = response;
		const complete: StopOutput =
			systemMessage === undefined || work === ""
				? response
				: { ...response, systemMessage: `${work}\n\n${systemMessage}` };
		process.stdout.write(`${JSON.stringify(complete)}\n`);
	}
}
