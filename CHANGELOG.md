# Changelog

Notable changes to Tag Match are documented here using the Keep a Changelog format.

## [Unreleased]

### Fixed

- Preparing requests takes less time when Tag Match considers many tags, so Obsidian stays more responsive in large vaults. The requests themselves are unchanged.

## [0.7.0] - 2026-12-16

### Tagging instructions

You can now keep your tagging rules in one or more vault notes. Open **Settings → Tag Match → Tagging instructions** and put `[[Rules]]` or `[[Rules#Topics]]` on its own line alongside any instructions you type. Use **General guidance** for prose and **Tag definitions** for one `tag = meaning` per line.

Both fields are optional. The examples show how to explain an abbreviation like `#sf` or a convention like marking `==highlights==`. Leave the fields blank to use only Tag Match’s built-in criteria.

**If you already use links in these fields**, your saved text stays the same. During analysis, Tag Match now sends the linked guidance and relevant definitions to your provider. It skips frontmatter and leaves links inside the included text alone. Check **Preview instructions** before analyzing a note. Write `\[[Rules]]` to keep a standalone link literal.

Tag Match flags missing notes, ambiguous names and missing headings in settings. It also warns when long instructions may leave too little room for the note.

### Vault tags

**Browse vault tags** shows which tags are most used, which may be sampled for a given note and which your rules exclude. Use counts line up on the right.

### Setup and CLI updates

In **Settings → Tag Match**, **Setup** groups your tag matching provider, API key and model. On desktop, **Command-line access** shows **Optional** until you install the command-line interface (CLI), then the installed version or **Update available**.

If you use the CLI with scripts or agents, update it separately to use linked instructions. Tag Match checks the installed CLI locally and shows a one-time notice when an update is available.

Under **Setup**, open **Command-line access** and choose **Copy update command**. Paste it into a terminal (PowerShell on Windows) and press Enter. When it finishes, click the refresh icon to check the installed version.

The same page includes first-time setup instructions and a prompt you can give an agent. CLI bulk reports now omit guidance and definitions to keep linked note content out of the report.

### Model settings

- Clear the model field to use the provider's default. The empty field shows the default model ID as a placeholder.
- Editing a model ID could save a partial value like `gemini-de`. Tag Match now flags malformed IDs inline and keeps the last valid value in the settings summary.
- The plugin and CLI check the model ID format before sending note content. Your provider still determines model availability and access.

### Settings footer

The author row now links to [More tools](https://thirdwind.fyi/) and [Buy me a coffee](https://buymeacoffee.com/nthnwei).

## [0.6.0] - 2026-12-15

### Changed

- The Gemini provider defaults to [Gemini Decision 2](https://aistudio.google.com/docs/models/gemini-decision-2), which Google describes as more accurate and faster than Decision 1 at the same price. Google publishes no "latest" alias for its decision models, so the default names the version.
- Tag Match no longer saves a provider's model when it matches the default, so a future default change reaches you without editing settings. If you already use Gemini, your settings still name `gemini-decision-1`: change the **Gemini model** to `gemini-decision-2` to switch. Decision 2 spreads its probabilities further toward 0 and 1, so check that your **Minimum match score** still preselects the tags you expect.

## [0.5.0] - 2026-11-13

### Added

- Google's [Gemini Decisions API](https://aistudio.google.com/docs/decisions-api) as a provider option, with Gemini Decision 1 as its default model. When Gemini's safety filters block a note, Tag Match says so instead of showing a generic rejection.
- When Tag Match adds tags without a review step (quick apply and bulk apply), it skips notes with fewer than 20 words in their description and body, since their tags would rest mostly on the title. Runs you review still include them. Turn this off with **Skip short notes**, or change the cutoff in **Minimum words**.

## [0.4.2] - 2026-10-18

### Added

- Development builds retain a bounded diagnostic history on the current device, with a command to copy it. Diagnostics report timing and changed fields without note text, filenames, tag values, or credentials.

### Changed

- The default OpenRouter model is `~typesafe/jev-latest`, which follows the latest Jev model. Existing saved model selections are preserved.

### Fixed

- Automatic timestamps and frontmatter formatting could trigger a false note-change warning after analysis. Applying tags preserves unrelated metadata changes while rejecting changes to the analyzed body, description, or tags.
- Notes without frontmatter and with a leading byte order mark could trigger a false note-change warning. Tagging preserves the marker and continues to reject intervening content edits.
- Bulk undo retains the exact document from immediately before tags were added, including metadata updated during analysis. Recovery limits are checked before writing.

## [0.4.1] - 2026-10-08

### Added

- OpenAI’s Decisions API as a provider option for single-note and bulk tagging, with GPT-6 Luna as its default model.
- A TypeSafe model field and links to compatible model IDs for every provider.

### Fixed

- Clef requests could exceed its 64-question limit and fail before returning matches. Candidate tags are now split into compatible batches.
- Recognized provider question-count limit errors now trigger smaller batches with bounded retries, preserving all candidate tags.

## [0.4.0] - 2026-10-02

### Added

- CLI bulk tagging for selected notes, folders, or a mix of both, with recursive folder selection, note exclusions, search, and sorting.
- Bulk dry runs showing selected notes, candidate tags, and estimated provider requests without API calls or note changes. Separate modes use Jev to return suggestions or apply matches, with up to three notes analyzed in parallel.
- Bulk progress, per-note outcomes, result filters, cancellation, and durable undo through a recovery file. Undo preserves notes edited after tagging.
- Added the option to provide a specific tag list for one note or a batch, including tags not yet in the vault, instead of using existing vault tags.
- Per-run CLI tag selection and matching overrides across single-note and bulk commands. Overrides leave saved settings unchanged.

### Changed

- Renamed the single-note suggestion command to “Suggest tags for current note…” and the instant-apply action to “Match and add tags to current note.” Dialog headings follow the commands.
- Moved “Copy results” beside the results filter above the bulk results list.
- Tag-entry examples omit optional `#` prefixes.

### Fixed

- Tagging dialogs previously jumped in height as content changed. They now keep a stable height and scroll longer content.
- Note titles were clipped at the top of the single-note suggestion dialog. They now display fully, including wrapped lines.

[Unreleased]: https://github.com/nweii/tag-match/compare/0.7.0...HEAD
[0.7.0]: https://github.com/nweii/tag-match/compare/0.6.0...0.7.0
[0.6.0]: https://github.com/nweii/tag-match/compare/0.5.0...0.6.0
[0.5.0]: https://github.com/nweii/tag-match/compare/0.4.2...0.5.0
[0.4.2]: https://github.com/nweii/tag-match/compare/0.4.1...0.4.2
[0.4.1]: https://github.com/nweii/tag-match/compare/0.4.0...0.4.1
[0.4.0]: https://github.com/nweii/tag-match/compare/0.3.0...0.4.0
