# Actor-Critic for Codex

**Codex builds. A separate Critic checks the work.**

Actor-Critic gives your Codex coding session a persistent, read-only reviewer. The Critic inspects files and checks against your original request, sends actionable feedback to the Actor when work remains, and reports its review before accepting completion.

**Build → review → refine**, without copying feedback between chats.

## See it in action

![Live Codex Actor-Critic demo: Actor creates a URL cleaner and tests; a separate read-only Critic inspects the files and reruns the checks; the final CLI removes tracking parameters while keeping duplicates and fragments](docs/demos/codex-actor-critic-live.gif)

**URL cleaner + CLI → Actor builds and tests → Critic independently checks → cleaned link.** Both sessions pass **5/5 unit tests + real CLI smoke checks**; the final shot shows the generated CLI in use.

_Real Codex CLI and `gpt-6-luna` via Arena. Condensed live transcript in a Codex CLI-inspired terminal frame; captions are editorial, waits and long outputs are shortened. The Critic accepted this task without requesting a follow-up. [Recording details](docs/demos/README.md)._

[Install](#install) · [Use it](#use-it) · [Controls](#controls) · [Configuration](#configuration) · [How it works](#how-it-works) · [Development](#development)

## Install

Requires **Node.js 20+** and Codex CLI with native plugin hooks. Tested with **Codex CLI 0.179.0**. Use your normal Codex model/provider configuration.

```sh
codex plugin marketplace add olegbaryshnikov/codex-actor-critic --ref feat/codex-actor-critic-review
codex plugin add actor-critic@codex-actor-critic
```

Start a new Codex session in your project. Open **`/hooks`**, review the Actor-Critic **UserPromptSubmit** and **Stop** hooks, and trust them. Both must be trusted for automatic review. After a plugin update, approve changed hooks again.

This preview installs from the PR branch; after merging, use `--ref main`. While the repository is private, Git must have access. No `npm install` or build step is needed. For a local checkout, replace the marketplace source with its absolute path.

## Use it

Start a task with `$actor-critic`:

```text
$actor-critic Add a URL cleaner CLI. Remove tracking parameters, preserve
other query parameters and fragments, and cover the behavior with tests.
```

1. **Actor builds** in your current Codex thread.
2. **Critic reviews** in a separate persistent thread with read-only access to the workspace.
3. **Follow-up or finish:** actionable feedback returns to Actor automatically; an accepted finish shows the review to you.

Add a clarification without interrupting the Actor's context:

```text
$actor-critic clarify Keep duplicate query parameters in their original order.
```

Clarifications go only to the Critic by default. Private review notes are shown to you, not included in the Actor's continuation. Use `$actor-critic status` to inspect the task, or `$actor-critic off` to stop the review workflow.

## Controls

Send each command as its own prompt. Control-only prompts are handled before they reach Actor.

| Command                                | Purpose                                                            |
| -------------------------------------- | ------------------------------------------------------------------ |
| `$actor-critic status`                 | Show task status, decisions, review attempts, and limit            |
| `$actor-critic on` / `off` / `reset`   | Enable new tasks, disable review, or reset the current task        |
| `$actor-critic limit N`                | Set the review-attempt budget; default **10**, `0` means unlimited |
| `$actor-critic clarify TEXT`           | Queue a private clarification for the next Critic review           |
| `$actor-critic route critic\|actor`    | Choose the destination of explicit clarifications                  |
| `$actor-critic model MODEL`            | Choose the Critic model; Actor keeps its session model             |
| `$actor-critic actor-language LOCALE`  | Set the Actor language                                             |
| `$actor-critic critic-language LOCALE` | Set the Critic language independently                              |
| `$actor-critic framing user\|critique` | Choose the follow-up label                                         |
| `$actor-critic actor-prompt TEXT`      | Customize Actor instructions; `@/trusted/file.txt` loads a file    |
| `$actor-critic critic-prompt TEXT`     | Customize Critic instructions; `@/trusted/file.txt` loads a file   |

Locales: `en`, `ru`, `zh-CN`, `es`, `pt`, `fr`, `de`, `ja`, `ko`, `ar`, `hi`.

Every Critic subprocess launch consumes a review attempt, including a review that does not acknowledge queued clarifications. Raising an exhausted limit resumes the same task; it does not reactivate an off/cancelled task. Off/reset invalidate in-flight generations so late results cannot continue a cancelled task.

## Configuration

Controls persist settings in `~/.codex/actor-critic/config.json`, or under `$CODEX_HOME/actor-critic/` when using a custom profile. Task state and the Actor–Critic thread association live there too. State files use owner-only permissions.

By default, the Critic uses Codex's configured model. `$actor-critic model MODEL` selects another; `CODEX_ACTOR_CRITIC_CRITIC_MODEL` supplies an environment default when no model is configured in the plugin.

Prompt templates use dependency-free, **single-pass** `{{placeholder}}` substitution:

- Actor: `{{task}}`, `{{language}}`.
- Critic: `{{task}}`, `{{actor_message}}`, `{{language}}`, `{{clarifications}}`.

Inserted values stay verbatim and are not expanded again. Unknown placeholders become empty. Prompt files are trusted UTF-8 input. Items in the private clarification queue are delivered even if a custom Critic template omits their placeholder; they are retained until the structured decision acknowledges them.

## How it works

Trusted native hooks capture the task and review each Actor stop. The Critic runs in a separate `codex app-server` process over stdio, resumes its own thread, and returns a schema-constrained **follow-up** or **finish** decision. Only a valid accepted finish records completion; CLI failures, timeouts, and invalid output remain unverified. The Critic is instructed to verify every acceptance criterion and use an equivalent read-only check or request follow-up when a required check is blocked—not waive it or weaken the tests. A review decision is not a guarantee of correctness.

The Critic uses **read-only sandboxing** and noninteractive approval policy. Checks that need filesystem writes may not run. Hooks themselves are trusted local commands that can run outside the sandbox: review their source before approval and keep credentials out of project files.

### Integration and compatibility

The Critic uses the public App Server methods `thread/start`, `thread/resume`, and `turn/start`, with **`experimentalApi: false`**. Read-only/no-network sandboxing and `approvalPolicy: "never"` are explicit request fields; the returned thread permissions are checked before starting a review. Prompts travel over stdio, decisions use `outputSchema`, and thread ids come from API responses. Unexpected requests for approval or user input fail closed. Off/reset interrupt an active review and invalidate late results; timeouts also interrupt and clean up the child process.

There are **no generic `--config` overrides, generated user profiles, copied Codex homes, private transcript parsing, or temporary decision files** in the review transport. Existing Critic threads created by `codex exec` can be resumed through the new adapter. The plugin uses only the root portable `plugin.json` manifest and native command hooks; no legacy compatibility manifest or `plugin_hooks` flag is needed. Your Codex configuration and authentication remain in their normal location.

Tested with **Codex CLI 0.179.0**. Its help still labels the App Server command experimental; the documented stable API surface is selected by disabling experimental capabilities. This is not a promise of compatibility with every future Codex release. See the [App Server protocol](https://developers.openai.com/codex/app-server) and [plugin packaging](https://developers.openai.com/plugins/build/plugins).

Provider-free regressions exercise the **actual Codex process** against scripted loopback Responses endpoints: initial review, process-restart resume, migration from an exec thread, a 140 KB verbatim task, write/escalation rejection over permissive user/project configuration, and cancellation/timeout of a pending turn. Separate scripted protocol tests cover invalid output, errors, interactive requests, and incomplete turns. These tests verify integration behavior, not model judgment. The GIF records a real run of the App Server adapter with the stricter completion instructions; both sessions run the complete demo checks.

### Current boundaries

- **Codex CLI is the target.** Desktop behavior and live cancellation have not been verified.
- There is no interactive pre-review checkpoint or per-tool Critic allowlist in the tested integration.
- Decisions use constrained JSON at the hook boundary, not native tools named `submit_followup` / `finish_task`.
- The GIF shows live inspection, test execution, and accepted finish. Follow-up/resume and cancellation guards also have scripted regression coverage; this live run did not exercise them.

## Development

Clone the repository, then install development dependencies and enable the local checks:

```sh
npm ci
git config core.hooksPath .githooks
npm test
npm run lint
npm run typecheck
npm run format:check
```

The suite includes scripted lifecycle tests, actual Codex App Server integration, and native hook discovery from an installed plugin. These checks make no model-provider calls. The plugin has **no runtime npm dependencies**.
