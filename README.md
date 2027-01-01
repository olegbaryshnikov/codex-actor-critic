# Actor-Critic for Codex

**Codex builds. A separate Critic checks the work.**

A plugin for the Codex CLI. You describe a task and the **Actor**, your normal Codex thread, works
on it. Then the **Critic**, a second thread that can only read the project, inspects the files, runs
the checks and sends the Actor back to work until the task is really done.

[![CI](https://github.com/olegbaryshnikov/codex-actor-critic/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/olegbaryshnikov/codex-actor-critic/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/codex-actor-critic)](https://www.npmjs.com/package/codex-actor-critic)
[![npm downloads per month](https://img.shields.io/npm/dm/codex-actor-critic)](https://www.npmjs.com/package/codex-actor-critic)
[![License: MIT](https://img.shields.io/npm/l/codex-actor-critic)](LICENSE)

![The user task appears first; the Russian-speaking Critic guides and verifies two English-speaking Actor stages](docs/demos/codex-actor-critic-live.gif)

_Real run · `criticFirst: true` · Actor EN / Critic RU · `bilingual: true` · `show: "both"`. [Demo notes](docs/demos/README.md). Chronological replay, not native UI; waits removed and excerpts marked._

## How it works

```mermaid
flowchart LR
    You -- task --> Actor
    Actor -- result --> Critic
    Critic -- follow-up --> Actor
    Critic -- review, summary --> You
    You -. notes .-> Critic
```

- Both agents keep their own thread, so neither sees the other's thoughts.
- The Critic ends every review with a decision: `submit_followup` (more work) or `finish_task` (done).
- Its review notes are for you. The Actor only gets the follow-up.

## Install

You need Node.js 22.18 or newer and the Codex CLI (tested with 0.179.0).

```sh
codex plugin marketplace add olegbaryshnikov/codex-actor-critic --ref main
codex plugin add actor-critic@codex-actor-critic
```

Start Codex, open `/hooks` and trust both hooks of Actor-Critic. Codex asks again after an update.

The plugin is also distributed as [`codex-actor-critic`](https://www.npmjs.com/package/codex-actor-critic) on npm. It is a Codex plugin, not a standalone command; the Git-backed marketplace installation above remains supported.

## Use

Start a task with `$actor-critic`:

```text
$actor-critic Add a URL cleaner CLI that removes tracking parameters. Cover it with tests.
```

|                                    |                                                         |
| ---------------------------------- | ------------------------------------------------------- |
| `$actor-critic <task>`             | Starts a task, or replaces the running one              |
| `$critic <note>`                   | Sends a note to the Critic only                         |
| `$actor-critic status`             | Shows all settings and the state of the loop            |
| `$actor-critic <setting> <value>`  | Changes a setting for this session, `default` undoes it |
| `$actor-critic on`, `off`, `reset` | Switches the Critic, or starts over with a fresh one    |

Everything else you type goes to the Actor as usual.

### See what the Critic is doing

Codex shows the output of a hook only when it is finished. To watch the Critic live, open a second
terminal:

```sh
tail -f ~/.codex/actor-critic/critic.log
```

The log contains everything the Critic writes and runs, including retries and errors. When the review
is done, the same lines appear in Codex together with the result. Set `show` to `actor` if you do not
want to see them there.

## Settings

Put them in `~/.codex/actor-critic/config.json` (or in `$CODEX_HOME/actor-critic/`):

```json
{
	"show": "both",
	"criticFirst": false,
	"maxRounds": 5,
	"criticThinking": "high"
}
```

| Setting          | Default      |                                                                                                                  |
| ---------------- | ------------ | ---------------------------------------------------------------------------------------------------------------- |
| `enabled`        | `true`       | Turns the Critic on or off.                                                                                      |
| `show`           | `"both"`     | Whose output you see: `"both"` or `"actor"`.                                                                     |
| `maxRounds`      | `10`         | How many follow-ups the Critic may send per task. `0` means no limit.                                            |
| `criticFirst`    | `false`      | Ask the Critic to formulate the Actor's first task before the Actor starts.                                      |
| `followupAs`     | `"user"`     | How a follow-up reaches the Actor: `"user"`, as plain text, or `"critique"`, marked as another agent's critique. |
| `actorLanguage`  | not set      | Language of the Actor, for example `"ru"`.                                                                       |
| `criticLanguage` | not set      | Language of the Critic.                                                                                          |
| `bilingual`      | `false`      | Tells each agent which language to use for whom, see below.                                                      |
| `criticModel`    | your model   | Any model your Codex can use.                                                                                    |
| `criticThinking` | your setting | Reasoning effort, for example `"high"`.                                                                          |
| `prompts`        | built-in     | [Your own prompts](docs/prompts.md)                                                                              |

The same names work in the session: `$actor-critic maxRounds 5`. The variables `ACTOR_CRITIC_MODEL`
and `ACTOR_CRITIC_MAX_ROUNDS` override the file.

### Two languages

With `actorLanguage` and `criticLanguage` each agent works in its own language. Add `bilingual` to
make the rules explicit in both prompts. For example, with

```json
{ "actorLanguage": "en", "criticLanguage": "ru", "bilingual": true, "followupAs": "critique" }
```

the Critic writes to you in Russian and to the Actor only in English, and the Actor writes to you in
English and to the Critic only in Russian. `"critique"` helps here, because otherwise the Actor
cannot tell the Critic's messages from yours.

Languages: `en`, `ru`, `zh-CN`, `es`, `pt`, `fr`, `de`, `ja`, `ko`, `ar`, `hi`.

## Good to know

- The Critic always runs read-only and without network access, whatever your own Codex settings
  allow. Checks that need to write files may therefore not run.
- Codex's `UserPromptSubmit` hook adds context; it does not replace the submitted prompt. With
  `criticFirst: true`, the Critic runs synchronously before the Actor's first model request and its
  actionable formulation is added alongside the original request. The original remains visible and
  authoritative; the formulation cannot override it. If the Critic finishes planning without
  proposing work, the plugin reports a successful no-work result and does not start the Actor. This
  is additive-context behavior, not exact prompt-replacement parity with the Pi and Claude Code
  integrations.
- The `UserPromptSubmit` hook has no user-facing review field. Formulation review notes are kept out
  of Actor context and remain in the Critic log; they are not emitted as hook context.
- One review can take up to 10 minutes.

## Development

```sh
npm install
npm run check   # lint, types and tests, including the real Codex with a scripted local API
```

`src/core` is shared with the [pi](https://github.com/olegbaryshnikov/pi-actor-critic) and
[Claude Code](https://github.com/olegbaryshnikov/claude-code-actor-critic) versions, `src/loop.ts`
and `src/state.ts` with Claude Code. Keep files with the same name identical.
