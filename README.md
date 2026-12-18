# Actor-Critic for Codex CLI

A Codex plugin prototype that uses trusted lifecycle hooks to run a persistent Actor→Critic review loop. The Actor is the main Codex thread; a separate Critic thread reviews the shared workspace at each Stop event. The Critic returns a schema-constrained decision. A follow-up continues Actor work; a finish returns the Critic review and summary. A finish is a workflow decision, not a guarantee of correctness.

## Install and trust hooks

Requires Node.js 20+ and Codex CLI. From a clone of this repository:

```sh
npm ci
codex plugin marketplace add /path/to/codex-actor-critic
codex plugin list --available --json
codex plugin add actor-critic@codex-actor-critic
codex plugin list --json
```

Start a new Codex session. Open `/hooks`, review the Actor-Critic `userPromptSubmit` and `stop` hooks, and explicitly trust them. Begin a task with `$actor-critic`. Confirm both hooks are trusted before relying on automatic review; the skill alone does not activate the loop. Review the hook source before trusting it.

The tested native flow used Codex CLI 0.179.0, local marketplace discovery/installation, and explicit hook review/trust. To isolate a test installation, use a new `CODEX_HOME` outside the repository for the marketplace/install commands and when launching Codex. Do not overwrite an existing profile.

The Actor uses the current Codex thread's normal permissions. The Critic runs with Codex's enforced `--sandbox read-only` mode, which is not an individual tool allowlist. Read-only mode can prevent checks that require writes.

## Controls

Control-only prompts are consumed by `UserPromptSubmit`; they do not start a task:

- `$actor-critic status`, `on`, `off`, or `reset`
- `$actor-critic limit N` (`0` is unlimited; default 10 Critic subprocess attempts per task)
- `$actor-critic model MODEL`
- `$actor-critic actor-language LOCALE` and `$actor-critic critic-language LOCALE` (`en`, `ru`, `zh-CN`, `es`, `pt`, `fr`, `de`, `ja`, `ko`, `ar`, `hi`)
- `$actor-critic framing user|critique`
- `$actor-critic route critic|actor` sets where `$actor-critic clarify TEXT` goes; Critic is the default
- `$actor-critic actor-prompt TEXT` and `$actor-critic critic-prompt TEXT` (or `@/trusted/path/file.txt`)
- `$actor-critic clarify TEXT` adds a nonblank item to the private clarification queue for Critic review; pending items are not cleared until the structured decision acknowledges them

The pre-review checkpoint is unavailable because command hooks expose no supported portable question API for interaction. Individual Critic tool allowlists are not available in the tested CLI. The project uses schema-constrained JSON decisions at the hook boundary rather than native `submit_followup` and `finish_task` tools.

## Verification

The PR's scripted native-host integration verifies Actor/Critic attribution, follow-up/resume behavior, structured decisions, and hook orchestration with a fake Codex executable. No provider or authentication was involved in those checks (the scripted checks above); they do not establish live follow-up behavior.

One bounded live run with `gpt-6-luna` on Codex CLI 0.179.0 completed at plugin SHA `388b9431dd50c99a8ac020bfd1d98b9ece8e17d6`: Actor implemented the task, the Critic returned one structured `finish`, and the final state was `finished`. The Critic made no follow-up. There were 9 successful upstream requests (6 Actor, 3 Critic). The Actor reported running the requested test once; the Critic inspected the implementation and test definitions but did not run checks. A separate post-run test run passed 3/3 tests. Follow-up/resume is verified by scripted native-host integration, not this live run. Billed cost is unknown.

Live cancellation and Codex desktop behavior remain unverified. The supported checkpoint and per-tool allowlist limitations above remain. A structured finish records a review decision; it does not guarantee correctness.

## Development

The project has no runtime npm dependencies. Run the normal checks with Node.js 20+:

```sh
npm ci
npm test
npm run lint
npm run typecheck
npm run format:check
```

To enable repository Git checks in this clone without changing global Git configuration, use `git config core.hooksPath .githooks`.
