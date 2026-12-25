# Custom prompts

Every text the plugin sends to an agent can be replaced through `prompts` in the config file.
A value is either the text itself or a file:

```json
{
	"prompts": {
		"clarityInstruction": "Be brief.",
		"criticTask": { "file": "./critic-task.md" }
	}
}
```

Relative paths start at the folder of the config file. Texts may contain the placeholders listed
below, written as `{{task}}`. Inserted text is used exactly as it is. A placeholder without a value
disappears together with the blank lines around it. Unknown names and placeholders are errors.

## Whole messages

| Name                  | Sent to | When                                                   | Placeholders                                                             |
| --------------------- | ------- | ------------------------------------------------------ | ------------------------------------------------------------------------ |
| `actorInitial`        | Actor   | first message (including a `criticFirst` formulation)  | `task`, `languageInstruction`                                            |
| `formulateInitial`    | Critic  | before the Actor's first turn when `criticFirst` is on | `task`, `query`, instructions¹, `languageInstruction`                    |
| `formulateFollowup`   | Critic  | later formulations in the same Critic thread           | `task`, `query`                                                          |
| `criticInitialReview` | Critic  | first review                                           | `task`, `clarifications`, `output`, instructions¹, `languageInstruction` |
| `criticReview`        | Critic  | every later review                                     | `clarifications`, `output`                                               |
| `clarification`       | Critic  | your notes                                             | `clarifications`                                                         |
| `critique`            | Actor   | follow-up with `followupAs: "critique"`                | `followup`                                                               |

¹ `handoffInstruction`, `completionInstruction`, `clarityInstruction`

## Parts of the default messages

| Name                                                                          | What it is                                    | Placeholders                               |
| ----------------------------------------------------------------------------- | --------------------------------------------- | ------------------------------------------ |
| `criticTask`                                                                  | the Critic's role in the first review         | instructions¹                              |
| `handoffInstruction`                                                          | how to send a follow-up                       |                                            |
| `completionInstruction`                                                       | how to finish                                 |                                            |
| `clarityInstruction`                                                          | writing style                                 |                                            |
| `taskHeader`, `outputHeader`, `clarificationHeader`, `critiqueHeader`         | headings                                      |                                            |
| `actorLanguageInstruction`                                                    | which language the Actor uses                 | `language`                                 |
| `criticLanguageInstruction`                                                   | which languages the Critic uses               | `language` (the Actor's), `criticLanguage` |
| `criticRespondInLanguage`, `criticActorFacingLanguage`, `criticMixedLanguage` | parts of `criticLanguageInstruction`          | `criticLanguage`, `language`               |
| `emptyOutputPlaceholder`                                                      | used when the Actor wrote nothing             |                                            |
| `taskFinishedNote`                                                            | shown to you when the Critic gives no summary |                                            |

The defaults exist in 11 languages, see `src/core/dictionary.ts`. The Critic reads them in
`criticLanguage`, the Actor in `actorLanguage`.
