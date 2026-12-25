# Tag Match

Tag Match finds relevant tags for notes in your Obsidian vault. You can use existing vault tags or provide a specific set, including tags you haven't used yet.

You can review suggestions for an individual note or add matches directly to one note or a batch.

Generating tags note by note can lead to overlapping labels and a bloated tag vocabulary. Tag Match helps you maintain a consistent vocabulary by working from only existing or provided tags, leaving tag creation to you. The included assistant prompt helps you review their meanings and refine your tagging rules as your system evolves.

## Features

- **General and tag-specific guidance.** Give the model vault-wide rules and tag definitions, including when each tag should or shouldn't apply.
- **Fast, low-cost matching.** Decision models like Jev score tags independently against your note and guidance, so you can consider more of your vocabulary at low cost.
- **Configurable tag mix.** Balance your most-used tags with a sample of the rest, so newer and less-used tags get considered without checking your entire vocabulary.
- **Fine-grained controls.** Choose how many tags to check, exclude tags or branches, and set a minimum match score and add limit. Review matches or apply them without review.
- **Use existing tags or a specific set.** Reuse your vault's vocabulary or provide a list, including tags not yet used in the vault.
- **Bulk tagging.** Tag selected notes, folders, or both in the background, with batch-specific settings, progress tracking, results, and undo.
- **Fits existing agent workflows.** Agents can review or apply tags through the optional CLI using the plugin's provider settings, tagging rules, and tag definitions.

## Get started

You need Obsidian 1.13.0 or later and an account with [TypeSafe](https://typesafe.ai/), [OpenRouter](https://openrouter.ai/), [OpenAI](https://developers.openai.com/api/docs/guides/decisions), or [Gemini](https://aistudio.google.com/docs/decisions-api). Analysis requires an API key and paid credits with your chosen provider. Jev via TypeSafe is the default model.

To review tags for your first note:

1. [Install Tag Match from Community plugins](https://community.obsidian.md/plugins/tag-match). Enable it under **Settings → Community plugins**.
2. In **Settings → Tag Match**, choose your **Tag matching provider** under **Setup**. Keep the default model.
3. In the provider's API key field, create or select an Obsidian Secret containing your key. Do this on each device you use. Obsidian does not sync secrets, and Tag Match remembers your selection separately on each device, so the secret can have a different name on each one.
4. Open a Markdown note. Run **Tag Match: Suggest tags for current note…** to open the review dialog.
5. Choose **Analyze note**. Select the suggested tags you want, then choose **Add tags** to apply them.

![Review dialog showing the tags to score, note-specific selection controls, and what analysis sends.](./assets/screenshots/review-setup.png)

To add matches without reviewing them, run **Tag Match: Match and add tags to current note**. Both commands use your tag selection settings and refuse to apply results if the note has changed.

With **Skip short notes** on (the default), adding tags without review skips notes whose description and body together have fewer than 20 words, because their tags would rest mostly on the title. Analyze those notes to review their suggestions. Change the cutoff in **Minimum words**, or turn **Skip short notes** off.

## Tag multiple notes

To apply tags to a batch:

1. Run **Tag Match: Match tags to multiple notes…**. You can also open the tag-matching action from the file explorer's context menu for selected files or folders.
2. Select notes or folders. Use **Show selected** to check the batch.
3. To override your defaults for this run, open **Adjust for this batch**.
4. Choose **Add tags to N notes** to analyze the batch and add matches without reviewing each note.

Use **Run in background** to keep working. Reopen progress through the notice, desktop status bar, or **Tag Match: Show bulk tagging progress** command.

**Stop** cancels remaining work. Requests already running may still use credits. Results show additions, skipped notes, and failures. Notes under the minimum word count are skipped without a request.

**Undo additions** restores notes that haven't changed since tagging. Undo remains available until you close completed results, reload the plugin, or quit Obsidian.

## Tag matching provider

Tag Match uses decision models to score each tag without generating prose. Under **Setup**, each provider has its own API key and model fields. Switching providers preserves the other providers' settings.

To change models, enter a compatible model ID in the provider's **model** field. The link beside the field lists supported models. Clear the field to use the default shown in the placeholder.

| Tag matching provider | Default model | Compatible model IDs |
| --- | --- | --- |
| TypeSafe | `jev-latest` | [TypeSafe models and aliases](https://docs.typesafe.ai/models) |
| OpenRouter | `~typesafe/jev-latest` | [OpenRouter Jev latest alias](https://openrouter.ai/~typesafe/jev-latest) |
| OpenAI | `gpt-6-luna` | [OpenAI Decisions API models](https://developers.openai.com/api/docs/guides/decisions#how-decisions-work) |
| Gemini | `gemini-decision-2` | [Gemini Decision models](https://aistudio.google.com/docs/models/gemini-decision-2) |

OpenRouter routes requests to a hosting provider. Model availability also depends on your OpenRouter account's provider and privacy settings. General chat models are not supported by Tag Match's decision requests.

Model limits and response times differ. Large tag selections use multiple requests, processed in sequence for each note. Tag Match retries with smaller requests when it recognizes a provider's tag-count limit error. If analysis fails, Tag Match returns no partial suggestions for that note.

## How Tag Match chooses tags

### Vault tags

**Selection method** sets how many vault tags to consider. Choose the default, a specific number or percentage, or **All tags**. Considering more tags can find more matches, but can take longer and use more API credits.

With 2,500 eligible tags, the default settings consider 500 per note. **Selection mix** starts at 70% most used and 30% sampled. That gives you the 350 most-used tags plus a sample of 150 from the rest.

Tag Match groups the remaining tags by how often you use them and draws from each group. That gives rarely used tags a chance. The sample varies by note. With the same tag inventory and settings, an unchanged note gets the same sample.

After a review, **Score more tags** draws another sample from tags that haven't been scored yet.

![Default selection of 500 tags, with 350 most used and 150 sampled.](./assets/screenshots/tag-selection.png)

Open **Browse vault tags** to see how often you use each tag. **Most used** marks the top of the list after exclusions. **May be sampled** means the tag is eligible for the sample on any given note. **Excluded by rule** means Tag Match skips it every time those rules apply.

![Vault tags filtered by “film” show which tags are most used, may be sampled, or are excluded by rule.](./assets/screenshots/vault-tags.png)

### A specific set of tags

**Only these tags** in **Selection method** uses the tags you supply, including tags not yet used in the vault. It replaces vault selection and sampling, and ignores **Excluded tags**. Tags already on the note are skipped with either selection method.

### Exclusions and temporary settings

For vault tag selection, **Excluded tags** removes tags before analysis. For example, `admin` excludes that tag, and `work/*` excludes `work` and its descendants. Tagging guidance influences the model's judgment, while exclusions prevent the plugin from considering those tags.

**Adjust for this review** and **Adjust for this batch** override your saved settings for one run.

### How the model evaluates tags

Tag Match chooses candidate tags locally, then asks the decision model to estimate the probability that each tag belongs on the note. The model receives the note's title, description, sampled body, and existing tags. It evaluates each candidate tag using your general guidance, any definition you supplied for that tag, and criteria for a meaningful match. Because tags are evaluated independently, several can qualify for the same note.

Tag Match ranks those probabilities. **Minimum match score** sets how strong a match must be, while **Maximum tags to add** limits how many are preselected for review or added directly. You can change the selection in review mode before adding tags.

Long notes are sampled from the beginning, middle, and end within your text limit. The review shows how many tags will be considered and whether the note was sampled before analysis.

### Tagging instructions

Open **Settings → Tag Match → Tagging instructions**. Both fields are optional. The examples disappear when you type. Leaving a field blank adds no custom rules to the model’s instructions.

Use **General guidance** for rules that apply across tags. The model evaluates one note at a time, so describe what to look for in that note.

In **Tag definitions**, explain what a tag means in your vault. Write one `tag = meaning` per line. For example, `#sf = Science fiction. Skip references to San Francisco.` Tag Match sends a definition only when scoring that tag.

![Empty tagging instruction fields show example guidance and definitions for #sf and #highlights.](./assets/screenshots/tagging-context.png)

#### Reuse instructions from your vault

You can mix your own text with links to one or more Markdown notes. Put each link on its own line in either field.

```text
Skip topics mentioned only in passing.
[[My tagging rules]]
[[Reading notes#Genres]]
```

Tag Match sends the linked note body or section to your provider during analysis. It skips frontmatter and leaves links inside that text alone. Linked definitions still need one `tag = meaning` per line. For free-form notes, use **General guidance**.

When you add a link, **Preview instructions** shows the expanded text locally. If two notes share a name, use a folder path. For long notes, link to a specific heading.

Existing standalone links also expand after an update. To send the literal text `[[Example]]`, write `\[[Example]]`. Links in the middle of a sentence already stay literal.

## Agents and scripts

Agents can review or apply tags to one note or a batch through the optional Node CLI. It uses the plugin's saved provider, model, and tagging preferences. While that vault is open in Obsidian, the CLI also uses the API key selected on that device. An environment variable can supply the key when Obsidian is closed.

On desktop, open **Settings → Tag Match** and select **Command-line access** under **Setup**.

1. Choose **Copy install command**. Run the copied command in a terminal to install the CLI and agent guide beside the plugin without copying credentials.
2. Return to **Command-line access**. Tag Match checks for the CLI automatically. If you return before installation finishes, click the refresh icon to check again.
3. To use Tag Match with an agent, choose **Copy agent prompt** and paste it into your agent’s chat.

Obsidian updates the plugin separately from the CLI. When Tag Match loads, it checks the installed CLI locally. If the companion code has changed, a notice points you to the **Copy update command** button under **Command-line access**. Paste the command into a terminal (PowerShell on Windows) and press Enter. When it finishes, click the refresh icon in Tag Match settings to check the CLI status.

The [agent guide](./docs/agent-cli.md) covers commands, bulk tagging and undo, credentials, and use without Obsidian.

## Install manually

To install without the community plugin browser:

1. Download `main.js`, `manifest.json`, and `styles.css` from the [latest release](https://github.com/nweii/tag-match/releases/latest).
2. Put the files in `<vault>/.obsidian/plugins/tag-match/`.
3. Reload Obsidian.
4. Enable Tag Match under **Settings → Community plugins**.

## Privacy and network access

Analysis sends the note title, description, existing tags, selected body text, candidate tags, tagging guidance, and relevant tag definitions, including text from linked instructions, to your chosen service: `api.typesafe.ai`, `openrouter.ai`, `api.openai.com`, or `generativelanguage.googleapis.com`. With OpenRouter, requests are routed to the model provider. Analysis starts only when you invoke it. There is no background vault scan sent to a model.

API keys stay in Obsidian Secrets on the device where you enter them. Your choice of secret is saved in Obsidian's local storage on that device, outside the vault. Neither the key nor the choice syncs. If you chose a secret in version 0.7.0 or earlier, its name stays in the plugin's `data.json`, and a device without its own choice tries that name first. Tag Match has no client-side telemetry. Provider data handling follows [TypeSafe's privacy policy](https://typesafe.ai/legal/privacy-policy) and, when selected, [OpenRouter's privacy policy](https://openrouter.ai/privacy), [OpenAI's API data policies](https://developers.openai.com/api/docs/guides/your-data), or the [Gemini API terms](https://ai.google.dev/gemini-api/terms).

Copy buttons write to the system clipboard only when clicked. Tag Match never reads it.

The Obsidian plugin operates within your vault. The optional CLI uses the configuration file you specify. To resolve linked instructions, it looks up Markdown notes in the vault that contains the plugin's `data.json`. You can also give the CLI a path to a Markdown file outside the vault to review or tag it.

## About

Tag Match is an independent project by [Nathan Cheng](https://nathancheng.work/). It is not affiliated with Obsidian, TypeSafe, OpenRouter, OpenAI, or Google.

[Report a bug](https://github.com/nweii/tag-match/issues/new/choose) · [Security policy](./SECURITY.md) · [Third-party notices](./THIRD_PARTY_NOTICES.md) · [Buy me a coffee](https://buymeacoffee.com/nthnwei)
