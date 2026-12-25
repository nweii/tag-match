# Tag Match CLI

Use the Tag Match command-line interface (CLI) to suggest tags for Markdown notes from a terminal, a script, or an AI agent. You can review suggestions before saving them or tag a folder in one batch. The CLI uses your plugin settings.

## Install or update the CLI

Install Node.js 22 or later and configure Tag Match in Obsidian on your computer.

1. In **Settings** > **Tag Match**, open **Command-line access** under **Setup**.
2. Select **Copy install command**.
3. Paste the command into Terminal on macOS, PowerShell on Windows, or a terminal on Linux. Press Enter.
4. Return to **Command-line access**. The installed version appears automatically. If the installer was still running when you returned, select the refresh icon to check again.
5. To use an AI agent, select **Copy agent prompt** and paste it into your agent’s chat.

Obsidian updates the plugin separately. When you see **Update available**, select **Copy update command**, run it in your terminal, then select the refresh icon.

## Try an offline preview

The installer saves the script and this guide beside your settings. It leaves your settings and credentials intact. Use `node` to run the script directly.

In Bash or Zsh, replace `VAULT_PATH` with your vault’s absolute path. If you use a custom configuration folder, replace `.obsidian` too. This example checks which tags Tag Match would consider without contacting a provider or editing any notes.

```sh
node "VAULT_PATH/.obsidian/plugins/tag-match/tag-match.mjs" preview \
  --config "VAULT_PATH/.obsidian/plugins/tag-match/data.json" <<'EOF'
{
  "note": {"title": "CLI design", "body": "Notes on Obsidian CLI workflows.", "existingTags": ["notes"]},
  "tags": [{"tag": "design", "count": 18}, {"tag": "obsidian", "count": 12}, {"tag": "research", "count": 7}]
}
EOF
```

Look for `pool.tags` in the JSON output. The `pool.inspected` list explains which tags qualified and which were skipped. Your saved settings can affect the results.

## Connect to a provider

Network commands can use paid credits. To use the key you saved in Obsidian Secrets, enable Obsidian’s CLI and keep this vault open. Add and select the key on each device. Neither the key nor the selection syncs.

To run with Obsidian closed, set your [provider’s environment variable](#override-settings-and-providers). This takes precedence over the saved key. Offline commands need no key.

## Commands at a glance

| Command | Behavior | Stdin JSON |
| --- | --- | --- |
| `preview` | Offline, no writes | `note`, `tags` |
| `suggest` | Network, no writes | `note`, `tags` |
| `review` | Network, no writes | `tags`, optional `existingTags` |
| `apply` | Offline, writes note | `plan`, `selectedTags` |
| `quick-apply` | Network, writes note | `tags`, optional `existingTags` |
| `bulk --dry-run` | Offline, no writes | `notes`/`folders`, `tags` |
| `bulk --suggest` | Network, no writes | `notes`/`folders`, `tags` |
| `bulk --apply` | Network, writes notes | `notes`/`folders`, `tags` |
| `bulk-undo` | Offline, writes with `--apply` | None |

Network commands require credentials. Omit `tags` when using `--only-tags` (`poolMode: "specific"`).

## Review and apply tags to one note

Start with `review` so you can check the suggestions before anything changes. In the following shell examples, replace `CLI_PATH` and `CONFIG_PATH` with the absolute paths to `tag-match.mjs` and `data.json` from the preview. Replace the sample note path with yours.

1. Save your candidate tags and their counts in `review-input.json`. Include any inline tags in `existingTags`. Tag Match reads frontmatter tags automatically.

   ```json
   {"tags": [{"tag": "design", "count": 18}], "existingTags": ["notes"]}
   ```

2. Generate a review plan.

   ```sh
   node "CLI_PATH" review --note "VAULT_PATH/Projects/CLI design.md" --config "CONFIG_PATH" < review-input.json > review-plan.json
   ```

3. Confirm `"status": "review-ready"` and inspect `proposedTags`.
4. Put the full `review-plan.json` object under `plan` and approved tags under `selectedTags` in `apply-input.json`, then run `apply`.

   ```sh
   node "CLI_PATH" apply --config "CONFIG_PATH" < apply-input.json
   ```

5. Confirm `"status": "applied"` or `"no-op"` with matching `path` and `addedTags`.

Use `quick-apply` only when authorized to write without review. With `skipShortNotes` on (default), it refuses notes under `minNoteWords` words in the description and body combined (20 by default). Use `review` for shorter notes. Failed, partial, cancelled, or stale runs never count as completion.

## Tag multiple notes in bulk

Save your selection in `batch.json`. List individual notes, folders, or both. Tag Match includes Markdown files in subfolders, removes duplicates, and skips files in `excludeNotes`.

```json
{
  "notes": ["/Users/example/My Vault/one.md", {"path": "/Users/example/My Vault/two.md", "existingTags": ["inline-tag"]}],
  "folders": ["/Users/example/My Vault/Projects"],
  "excludeNotes": ["/Users/example/My Vault/Projects/skip.md"],
  "tags": [{"tag": "design", "count": 12}],
  "overrides": {"minProbability": 0.8, "maxTagsToAdd": 3}
}
```

Start with a dry run to check the selected notes and estimated requests.

```sh
node "CLI_PATH" bulk --config "CONFIG_PATH" --dry-run < batch.json
```

To get review plans without editing notes, use `--suggest`. Apply approved tags from each plan with `apply`.

```sh
node "CLI_PATH" bulk --config "CONFIG_PATH" --suggest < batch.json
```

**Only run the following command with explicit permission to tag the entire batch without review.** Choose a new, private file path for `RECOVERY_PATH`. With `skipShortNotes` enabled, short notes are skipped before analysis.

```sh
node "CLI_PATH" bulk --config "CONFIG_PATH" --apply --recovery "RECOVERY_PATH" < batch.json
```

### Check batch results

| Option | Effect |
| --- | --- |
| `--concurrency` | Process 1 to 3 notes at once (default 3). Notes share settings and vocabulary but have separate context. |
| `--sort` | Order by `modified` (newest first), `created`, or `alphabetical`. Add `--reverse` to reverse the order. |
| `--search TEXT` | Narrow the selection by title or folder. |
| `--filter STATUS` | Filter results in the JSON report. Totals still cover the entire batch. |
| `--quiet` | Suppress progress messages on standard error. |

The JSON report includes outcomes, counts, settings, and the recovery path when applicable. Exit code `0` means complete, `1` means error or partial completion (including skips), and `130` means cancelled. Check the report before retrying to avoid repeating completed work.

Tag Match skips changed notes and isolates individual errors. Provider-wide failures stop the queue. Ctrl+C cancels unfinished work. Completed changes remain available for undo, and pending requests may still incur charges.

## Undo a bulk run

Preview the changes offline with the recovery file from the batch.

```sh
node "CLI_PATH" bulk-undo --recovery "RECOVERY_PATH"
```

With approval, add `--apply` to restore the notes. Tag Match skips notes edited since tagging and leaves previously restored notes alone. Keep the recovery file until you no longer need it.

## Override settings and providers

Command-line flags take priority over the JSON `overrides` object, which takes priority over saved settings. Neither changes `data.json`.

- `--only-tags 'research, writing'` considers only those tags, including new ones. Repeat the same list for `apply`. Specific lists ignore exclusions, sampling, and minimum uses. An empty list selects nothing.
- `--exclude-tags 'admin, work/*'` filters the inventory. Tag names can include a leading `#`.
- `--min-score 0.8` and `--max-tags 3` control recommendations in every mode. Existing tags are always skipped.

Automatic selection considers up to 250 eligible tags or 20%, whichever is larger. In automatic, percentage, and count modes, `mostUsedPercent` sets the share drawn from your most-used tags (default 70%). Tag Match groups the remaining tags by how often you use them and samples from each group. For example, with 2,500 eligible tags, the defaults give you 350 most used and 150 sampled. The sample stays the same for the same note, inventory, and settings.

To switch providers for one run, include the provider and model fields in `overrides`. Supply the matching key separately.

| Provider | Model field (default) | Environment variable | API host |
| --- | --- | --- | --- |
| `typesafe` | `model` (`jev-latest`) | `TYPESAFE_API_KEY` | `api.typesafe.ai` |
| `openrouter` | `openRouterModel` (`~typesafe/jev-latest`) | `OPENROUTER_API_KEY` | `openrouter.ai` |
| `openai` | `openAiModel` (`gpt-6-luna`) | `OPENAI_API_KEY` | `api.openai.com` |
| `gemini` | `geminiModel` (`gemini-decision-2`) | `GEMINI_API_KEY` | `generativelanguage.googleapis.com` |

```json
{"overrides": {"provider": "openai", "openAiModel": "gpt-6-luna"}}
```

Requests for each note run sequentially. Tag Match retries recognized tag-count limits with smaller batches. Other validation errors stop analysis without returning partial suggestions.

## Reuse instructions from notes

In `guidance` or `definitions`, put `[[Note]]` or `[[Folder/Note#Heading]]` on its own line. The CLI reads the note from the vault containing the plugin's `data.json`, even when Obsidian is closed. Keep one `tag = meaning` per line in linked definitions.

```json
{"overrides": {"guidance": "Tag topics the note explains or compares.\n[[Tagging rules#Projects]]\n\\[[Literal example]]"}}
```

During analysis, your provider receives the linked body or section without frontmatter. Tag Match doesn't expand links within that text. Write `\[[Example]]` in settings or `"\\[[Example]]"` in JSON to keep a standalone link literal. Use `preview` to catch missing notes or headings before making a paid request.

## Privacy and safe writes

Analysis sends the title, description, existing tags, sampled body, candidate tags, guidance, and relevant definitions to your provider. OpenRouter forwards requests to the model host.

The CLI can edit files outside your vault if you specify their paths. It checks the note against its saved snapshot before writing. Recovery files contain original note text and are saved with owner-only permissions before each write. The recovery limit is about 64 MiB of original and updated text combined.

## Reference for agents and scripts

Find `tag-match.mjs` and `data.json` beside the installed `AGENT-CLI.md`. Run `node "CLI_PATH" --help` first and use the adjacent `data.json` for `--config`. Never print keys or settings file contents, or put credentials in arguments or overrides.

Run these commands from the vault root with Obsidian open.

| Command | How to use the result |
| --- | --- |
| `obsidian tags counts format=json` | Pass the array as `tags`. Numeric count strings are accepted. |
| `obsidian tags path='folder/note.md' format=json` | Pass `rows.map(item => item.tag)` as `existingTags`. Obsidian takes a vault-relative path. Tag Match expects an absolute path for `--note`. |

With Obsidian closed, supply the inventory or `--only-tags` and any inline tags yourself. Tag Match reads frontmatter tags automatically.

Read JSON from standard output and diagnostics from standard error. Check the exit code and the reported changes before claiming success.
