# Actor-Critic for Codex CLI

A Codex plugin prototype with a native skill plus trusted lifecycle hooks. Unlike the initial instruction-only draft, this version implements an automatic Actor→Critic review loop using APIs observed in Codex CLI **0.179.0**:

- The main Codex thread is the Actor and retains its normal persistent conversation history.
- On explicit `$actor-critic` invocation, the hook saves the exact initial user prompt in a private file under `$CODEX_HOME/actor-critic/`.
- A `Stop` hook launches/resumes a separate `codex exec` Critic thread with global `--sandbox read-only` and `--cd <workspace>` options placed before the `exec` subcommand (as required by CLI 0.179.0); structured-output options follow the exec/resume positionals.
- Each Stop resolves the Git repository root from Codex's session `cwd` and launches Critic there, including when Codex was opened in a subdirectory. Codex 0.179 global `--sandbox read-only` and `--cd <repo-root>` precede the `exec` command.
- Every later Stop runs a fresh Critic review, even with unchanged `turn_id`, assistant text, or files; it cannot silently clear an outstanding follow-up based on content equality. A per-session lock serializes simultaneous Stop handlers and makes waiters replay the completed hook response instead of starting competing Critic runs.
- Both initial and resumed Critic subprocesses receive `ACTOR_CRITIC_CHILD=1`. Every plugin hook entry point skips orchestration in that child, so the original verbatim task (including `$actor-critic`) cannot recursively activate an Actor or nested Critic.
- The Critic's structured result is validated. Follow-up continues Actor with only the actionable prompt; review notes are returned separately in Codex's user-facing `systemMessage` and are not included in the continuation reason. A finish decision requires nonblank review evidence and summary. CLI/schema/hook errors become explicitly unverified and preserve any outstanding follow-up in the blocking message.
- The Critic thread ID and Actor-session association persist in `$CODEX_HOME/actor-critic/` (directory mode 0700; state files 0600). There is no SessionEnd deletion hook; Codex resumes the association by the same session ID. A new explicit `$actor-critic` task replaces finished or unverified state instead of reusing its previous task.
- The installed plugin's hooks must be reviewed and trusted before Codex runs them.

The required phrase “Keep it clear, but simplify as possible” is in the Critic instructions. Task and review text are not arbitrarily truncated. The hook implementation is JavaScript checked in strict TypeScript mode (`@ts-check`/`tsc --noEmit`) and has no runtime npm dependencies; it uses Node APIs and the installed official Codex CLI.

## Install with Codex CLI

Requires Node.js and Codex CLI. This repository includes `.agents/plugins/marketplace.json` for local discovery. Add the repo marketplace and install:

```sh
codex plugin marketplace add /path/to/codex-actor-critic
codex plugin list --available --json
codex plugin add actor-critic@codex-actor-critic
codex plugin list --json
```

Start a **new session**, explicitly begin the task with `$actor-critic`, then review and trust the plugin's hooks in Codex (`/hooks`) when prompted. Do not use the skill alone as a substitute if hooks are not active. Review hook source before trusting it; the Critic subprocess can inspect the project workspace.

For a non-global smoke test, set `CODEX_HOME` to a new temporary directory outside the repository before the commands above. The same value should be set when launching Codex. Remove the temporary directory when finished. This isolates settings, plugin cache, and local state from the normal profile; never overwrite an existing `config.toml`.

Optional Critic model override: set `CODEX_ACTOR_CRITIC_CRITIC_MODEL` to a model available in your account. If unset, the Critic inherits Codex's configured default model. The Critic uses read-only sandbox permissions; Actor behavior follows the current Codex thread's normal permission settings.

## Current observed verification

- Official package installed as a **local development dependency**, pinned by the lockfile to the current registry release available during this task: `codex-cli 0.179.0`.
- `codex --help`, `codex plugin --help`, `codex plugin marketplace --help`, `codex exec --help`, `codex exec resume --help`, and `codex features list` inspected. This release exposes plugin marketplace discovery/installation, `exec`/`exec resume`, JSONL events, structured output schemas, read-only sandbox mode, hooks, and multi-agent support.
- In a temporary `CODEX_HOME`, Codex 0.179.0 discovered the local marketplace, listed Actor-Critic as available, installed it, and listed it as enabled. Inspection of the isolated plugin cache confirmed the manifest, hook scripts/schema, and skill were copied. The profile was removed afterward. This validates marketplace discovery and installation/loading into the cache, not hook execution. No provider or authentication was involved in those checks.
- Tests invoke the real local Codex 0.179.0 parser with help-mode initial/resume commands and the actual read-only/workspace/output-schema arguments; this exits before any model request. Scripted fake-Codex tests validate arguments and child markers on initial/resume calls, prove the generated verbatim task cannot activate child state, and exercise repeated same-`turn_id` stops, repository-root resolution from a subdirectory, concurrent Stop serialization, resumable association, task reset, review delivery/isolation, and invalid-output handling.
- Scripted checks are not live Codex agent behavior. `npm test`, `npm run lint`, `npm run typecheck`, and `npm run format:check` pass. CLI plugin discovery/installation and argument parsing are verified; actual hook trust/dispatch, desktop UI delivery of `systemMessage`, skill activation, and an authentic Actor/Critic turn have not been tested. No provider calls or demo were made. Provider/authentication checks remain deferred.
- Codex documentation describes plugins in Codex desktop; this repo's desktop hook behavior has **not** been separately verified. Plugins are documented as unavailable in the IDE extension.

## Scope and remaining limitations

The actual version disproves the earlier blanket claim that Codex cannot support a persistent Actor/Critic loop: Codex 0.179.0 documents stop hooks, local command hooks, plugin packaging, persistent `exec resume` threads, and constrained JSON final output. Those documented facilities are now used for the loop.

This remains a **reduced prototype, not full parity** with the pi/Claude Code implementations. The project does **not** register native tools named exactly `submit_followup({prompt, review?})` and `finish_task({summary?})`. Instead, the Stop hook consumes a JSON-schema-constrained Critic decision, validates it, serializes simultaneous handlers with a per-session lock, and enforces the finish/follow-up behavior at the lifecycle boundary. Sequential Stop events always receive a fresh Critic review, regardless of content equality. This native alternative remains contingent on Codex trusting and dispatching the plugin hooks.

Not implemented in this pass: a localized interactive pre-review checkpoint (the documented command hooks do not expose a portable cross-platform prompt/confirm UI), a clarification queue that routes user clarifications only to Critic, customizable Actor/Critic prompt files and language controls, and the reference implementation's full controls/limits. Per-role tool configuration is limited to Critic read-only sandbox; Critic model can be overridden through the documented environment variable, while Actor uses Codex's normal session settings. These are not silently substituted. The Critic's own thread is persistent; the Actor history is Codex's normal main-thread history. No additional Actor transcript store is created. Desktop hook support remains untested.

## Development

Node.js 20+. To opt in to repository Git checks without changing global Git configuration, run `git config core.hooksPath .githooks` in this clone. The included pre-commit hook runs lint, formatting checks, and scripted tests.

```sh
npm ci
npm test
npm run lint
npm run typecheck
npm run format:check
```
