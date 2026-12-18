# Actor-Critic for Codex

**Implementation and independent review in Codex.**

One Codex session builds; a separate, persistent Critic session reviews the same workspace.

Actor-Critic adds an automatic **build → review → refine** loop to Codex CLI. The Actor codes in your normal thread. A persistent Critic inspects the same workspace, runs checks, and either sends back an actionable follow-up or accepts the result. No copying feedback between chats. No new agent framework to learn.

## See it in action

![Live Codex Actor-Critic demo: Actor builds a URL cleaner, fixes failing tests, and hands off to a separate Critic that reads the files, runs checks, and accepts completion](docs/demos/codex-actor-critic-live.gif)

**URL cleaner + CLI → Actor fixes failing checks → Critic reads and tests → accepted finish.** Independently rerun: **7/7 tests pass**, plus CLI process and import checks.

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

Trusted native hooks capture the task and review each Actor stop. The Critic runs through `codex exec`, resumes its own thread, and returns a schema-constrained **follow-up** or **finish** decision. Only a valid accepted finish records completion; CLI failures, timeouts, and invalid output remain unverified. A review decision is not a guarantee of correctness.

The Critic uses **read-only sandboxing** and noninteractive approval policy. Checks that need filesystem writes may not run. Hooks themselves are trusted local commands that can run outside the sandbox: review their source before approval and keep credentials out of project files.

### CLI compatibility

The runtime uses the public `codex exec` / `codex exec resume` commands, documented JSONL `thread.started.thread_id`, and `--output-schema` / `--output-last-message`. Review prompts travel over **stdin**, not process arguments, avoiding command-line size limits and exposing less task text in process listings. There is no terminal scraping, private transcript parsing, or runtime app-server dependency.

One compatibility exception remains in **0.179.0**: `--config 'approval_policy="never"'`. Although `--config` is marked deprecated in CLI help, it is still documented for arbitrary settings. The root `--ask-for-approval never` flag is accepted before `exec` but does **not** apply to its approval policy in this version. Replacing it would silently change behavior. A named config profile is not equivalent either: project configuration has higher precedence. The plugin keeps this narrow override rather than changing user configuration or weakening Critic permissions.

A provider-free regression runs the **actual CLI** against a scripted loopback Responses endpoint. It checks initial execution and resume, persistent history, a 140 KB verbatim task over stdin, rejection of filesystem writes, and rejection of permission escalation—even when base configuration requests full access and human approvals. This tests CLI behavior, not model judgment. The app-server is used only by the separate installed-hook discovery test.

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

The suite includes scripted lifecycle tests, actual Codex CLI argument parsing, and native hook discovery from an installed plugin. These checks make no model-provider calls. The plugin has **no runtime npm dependencies**.
