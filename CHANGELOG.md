# Changelog

Notable changes to Tag Match are documented here using the Keep a Changelog format.

## [Unreleased]

## [0.7.1] - 2026-12-29

### Changed

- Each device now remembers its own API key choice instead of saving the Obsidian Secret's name in `data.json`, which can sync across devices. Because an Obsidian Secret exists only on one device and can have a different name on each, choosing a key on one device could previously leave another device without a key. Working keys keep working after the update, while any device that already shows its key as missing needs the key chosen once more.
- The optional command-line tool (CLI) updates separately from the plugin and cannot see a key choice made after updating the plugin until the CLI is updated. Update it under **Setup → Command-line access** using **Copy update command**.
- Preparing requests now takes less time when Tag Match considers many tags, so Obsidian stays more responsive in large vaults. The requests themselves are unchanged.

### Fixed

- Clearing a TypeSafe or OpenRouter key in settings (the × button) no longer writes the key in plain text to Tag Match's `data.json` in the vault. In 0.7.0 and earlier, the key remained there until the plugin next loaded, so a copy may still exist if your vault syncs or is backed up. If you cleared one of those keys and your vault is synced, backed up, or shared, consider creating a new key with the provider and revoking the old one.
- Tag Match now loads settings that change on disk while Obsidian is open (such as through sync) as they arrive, instead of overwriting them the next time you change a setting.

## [0.7.0] - 2026-12-25

### Added

- In **Tagging instructions**, you can now point to vault notes that hold your **General guidance** or **Tag definitions**, in both the plugin and the CLI. Put `[[Note]]` or `[[Note#Heading]]` on its own line; Tag Match sends the linked text without frontmatter, leaves links inside it alone, and shows the resolved text locally in **Preview instructions**.
- On desktop, Tag Match checks an installed CLI at startup and shows a one-time notice when an update is available.

### Changed

- Any wikilink already on its own line in **General guidance** or **Tag definitions** (such as `[[Rules]]`) now sends the linked note’s text to your provider during analysis. Write `\[[Rules]]` to keep a standalone link literal; links inside a sentence stay literal.
- Updating the plugin leaves the optional CLI unchanged. Update it separately under **Setup → Command-line access** (**Copy update command**) to use linked instructions.
- Tags without an entry in **Tag definitions** now use any meaning explained in **General guidance** before falling back to their ordinary meaning.
- Regrouped settings. **Connection and agents** is now **Setup**, holding **Tag matching provider** and **Command-line access**. **Tagging guidance** (now **General guidance**), **Tag definitions**, and the agent drafting prompt moved from **Tagging context** to **How the model evaluates tags → Tagging instructions**.
- Clear a provider’s model field to use its default model, which now appears as the placeholder.
- **Browse vault tags** now shows how your rules treat each tag (such as **Most used**, **May be sampled**, or **Excluded by rule**) instead of a single random sample.
- CLI bulk reports now omit `guidance` and `definitions` so linked note text is not written into reports.
- The settings footer now links to [More tools](https://thirdwind.fyi/) and [Buy me a coffee](https://buymeacoffee.com/nthnwei).

### Fixed

- Editing a provider model field could save a partial ID (such as `gemini-de`) and send note content before failing. Settings now flag malformed IDs inline and keep the last valid model, and both the plugin and CLI check the format before sending requests.
- Adding tags to a note with an empty properties block, or with trailing spaces after its `---`, wrote a second properties block above the first and left the original in the note body. Tag Match now adds tags to the existing block.
- Searching in **Browse vault tags** with a leading `#` (such as `#film`) now matches tags instead of returning no results.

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
