# Changelog

## [Unreleased]

## [0.3.2]

### Fixed

- Enable public npm distribution instead of marking the package as private.
- Declare the MIT license and include the license file in the package.
- Add npm discovery metadata and an explicit allowlist for the distributed plugin files.
- Align package, lockfile, plugin manifest and Critic client versions at `0.3.2`.

The Actor–Critic workflow and dependencies are unchanged. Git-backed marketplace installation remains supported.

## [0.3.1]

### Fixed

- Align package and lockfile versions with the published release (`0.3.1`).
- Align the plugin manifest version so installers can recognize this release.
- Report the matching plugin version when initializing the Critic client.

This is a release-metadata correction; the Actor–Critic workflow is unchanged.

## [0.3.0]

### Changed settings and commands

Old settings are rejected with a hint to the new name. Commands use the names of the settings.

| Before                            | Now                                                 |
| --------------------------------- | --------------------------------------------------- |
| `maxIterations`, `limit N`        | `maxRounds`: counts follow-ups, not review attempts |
| `followupFraming`, `framing`      | `followupAs`                                        |
| `clarify TEXT`                    | `$critic TEXT`                                      |
| `clarificationRouting`, `route`   | removed: a normal message already goes to the Actor |
| `actorPrompt`, `criticPrompt`     | `prompts`, see [docs/prompts.md](docs/prompts.md)   |
| `CODEX_ACTOR_CRITIC_CRITIC_MODEL` | `ACTOR_CRITIC_MODEL`                                |

Commands now change only the current session and no longer rewrite the config file. When a review fails
or `maxRounds` is reached, you get a message and the task ends; the Actor is not started again just to
tell you. Needs Node.js 22.18, because the hooks are TypeScript now.

### Added

- `criticFirst`: synchronously formulate the Actor's initial task in `UserPromptSubmit` and pass it as additional context. Codex does not support replacing the submitted prompt, so the original request remains visible and authoritative. A Critic `finish_task` during planning is a successful no-work result, not a formulation failure.
- Live log of everything the Critic writes and runs, and the same lines in the result.
- `show`: hide the Critic's output in Codex.
- `bilingual`: explicit language rules for both agents. The Critic's prompts now exist in 11 languages.
- `criticThinking`.

### Fixed

- A provider error that Codex was about to retry ended the review.
- After an interrupt, a new `$actor-critic` task was ignored and the Critic reviewed the old one.
- `$actor-critic limit the login attempts` was read as a command instead of a task.
- The Critic got the whole task again with every review.
