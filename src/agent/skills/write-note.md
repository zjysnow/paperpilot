---
id: write-note
description: Write a long-form reading or literature note for a specific paper, saved as a Zotero note or Markdown file. Use ONLY when the user explicitly asks to write, draft, or edit a note.
version: 10
contexts: any
activation: auto
match: /\b(create|make|write|draft|generate)\b.*\b(note|summary note|reading note|notes?)\b.*\b(for|from|about|on)\b.*\b(paper|article|this)\b/i
match: /\b(note|notes?)\b.*\b(for|from|about|on)\b.*\b(paper|article|this|these)\b/i
match: /\b(reading notes?|study notes?|literature notes?|research notes?)\b/i
match: /\b(summarize|summarise)\b.*\b(into|as|to)\b.*\b(note|notes?)\b/i
match: /\b(save|write|append|add|put)\b.*\b(to\s+)?(note|notes?)\b/i
match: /\b(note|notes?)\b.*\b(save|write|append|add)\b/i
match: /\b(edit|update|modify|rewrite|revise|polish)\b.*\b(note|notes?)\b/i
match: /\b(create|make|new)\b.*\bnote\b/i
match: /\b(write|save|export|send)\b.*\bobsidian\b/i
match: /\bobsidian\b.*\b(note|write|save|export)\b/i
match: /\bto\s+obsidian\b/i
match: /\bobsidian\b.*\bvault\b/i
match: /\b(save|write|export)\b.*\bnote\b.*\b(to\s+)?(file|disk|local|directory|folder)\b/i
match: /\b(note|notes?)\b.*\b(to\s+)?(file|disk|local|directory|folder)\b/i
match: /\b(use|apply|with)\b.*\btemplate\b/i
---

<!--
  SKILL: Write Note (includes the default note template)

  Everything between the MANAGED-BEGIN and MANAGED-END markers below is
  plugin-owned and refreshed on updates. Content outside those markers is
  preserved across plugin updates — add your own "## Your customizations"
  section below the MANAGED-END marker to override or extend the default
  behavior.

  To customize the frontmatter/body structure of your notes, edit the
  "## Note template" section inside the managed block. If you do, the plugin
  will treat the file as customized and stop auto-updating it (your edits
  are safe). Use the preferences Skills popup → Restore to default to
  re-adopt the shipped template later.

  Delete this file to recreate from shipped default on next restart.
-->

<!-- Paper Pilot:MANAGED-BEGIN -->

## Write Note

### Where to write

Decide the destination based on what the user says:

- **File-based** (`file_io`): user mentions Obsidian, the notes directory nickname, or "save to file/directory/folder".
- **Zotero note** (`note_write`): user says "create a note", "save to note", "edit my note", or anything without a file destination.

If unclear, default to Zotero note.

### Step 1 — Read content

- If `mineruCacheDir` is available: use `file_io({ action:'read', filePath:'{mineruCacheDir}/full.md' })`.
- Otherwise: use `paper_read({ mode:'overview' })` for the overview, then optionally one `paper_read({ mode:'targeted', query:'...' })` call for key results/methods if the user wants detail beyond the abstract.
- For multi-paper notes (reviews, comparisons): use `library_retrieve` with the right intent (`enumerate` for comprehensive evidence search, `summarize` for taxonomies/themes/commonality/comparison, or `verify` for exact presence/absence) to search the scoped library/collection resource pool and gather snippets, then use `paper_read` only for papers that the ledger marks as needing close reading.
- For bounded selected multi-paper notes, prefer body-evidence coverage and the paper synthesis digest before writing.
- For free-form notes: use whatever the user provides or requests.
- For one-paper notes, keep the read phase compact: 1 call (overview) or 1–2 calls (overview/targeted).
  For bounded multi-paper notes, answer quality takes priority over a fixed call count.

### Step 2 — Compose the note using the template below

Look up `title` (the paper's full title), `citekey`, `doi`, `journal`, `year`,
`itemKey`, and **authors** from Zotero item metadata via
`library_read({ sections:['metadata'] })`. Use `itemKey` for
`{{zoteroItemKey}}`; do not substitute the numeric item ID or invent a key.
Cite papers using **Pandoc citation syntax** `[@citekey]` **only when
`citekey` is non-empty**. If `citekey` is missing or empty (common when Better
BibTeX is not installed), reference papers in prose instead
(`First-Author et al. (Year)`) and rely on the full citation in the
`## References` section. **Never emit `[@]`** — an empty citation is a bug.

For **Zotero notes** (`note_write`): omit the YAML frontmatter block entirely. Use only the heading and section structure.

For **file-based notes** (`file_io`): include the full template with YAML frontmatter.
For a full-paper note in Obsidian, use one stable file per paper and update it
across learning sessions; do not create a new dated paper summary each day.
Before writing, read the target file completely. If the read returns
`nextOffset`, continue reading chunks until the end; never rewrite a truncated
file. If it exists, preserve its hand-written content, append a dated entry to
`## Learning log`, and update `## My current understanding` only when the user
explicitly confirms the revised wording. Add the log section at the end if it
does not exist. Create an entry only for a meaningful session the user wants to
capture; do not add empty daily entries or turn ordinary chat into notes. A
clear not-found result means the file is new only when the user requested a new
note; when continuing, ask for the prior note path. For any other read error,
stop and report it instead of treating the file as new.

## Note template

### Template for paper notes

Use this template **exactly**.

**FRONTMATTER LOCK**: the 10 fields listed below (`title`, `citekey`, `doi`,
`year`, `journal`, `zotero_item_key`, `status`, `project_path`, `created`,
`tags`) are the COMPLETE AND EXCLUSIVE list for file-based paper notes. Do not
add `authors`, `note_type`, `figure`, `abstract`, `source`, `url`, `keywords`,
`added`, `updated`, `rating`, or any other field. Put other metadata in the
body rather than inventing frontmatter fields.

```
---
title: "{{paperTitle}}"
citekey: "{{citekey}}"
doi: "{{doi}}"
year: {{year}}
journal: "{{journal}}"
zotero_item_key: "{{zoteroItemKey}}"
status: reading
project_path: ""
created: {{created}}
tags: [zotero, paper-note]
---

# {{paperTitle}}

## Why I'm reading this
- Question or decision I want this paper to help with:

## My current understanding
> My current explanation, in my own words:

## Evidence anchors
### Supported claims
- Claim worth revisiting:
  - Evidence: section, page, figure/table, or a Zotero citation.
  - What it supports, and what it does not establish:

### Interpretations and uncertainties
- Clearly label inference, assumptions, and details that still need checking.

## Questions and next steps
- [ ] Open question or next reading/experiment:

## Related concepts
- [[Concept note]] — how this paper connects to the concept.

## Learning log (append-only)
Add a dated subsection only for a meaningful session the user wants to capture.

## Reproduction (only if relevant)
- Decision: defer
- Target result: not set
- Success tolerance: not set
- Constraints to verify: data, license, compute, and implementation details

## References
{{fullCitation}}
```

### Template for general notes

When creating a non-paper note (literature review, free-form notes, topic summaries, etc.):

```
---
title: "{{noteTitle}}"
created: {{created}}
tags: [zotero]
---

# {{noteTitle}}

{{content}}
```

### Template for concept notes

When the user explicitly asks for a concept note, create a file-based note
under the configured `02-Concepts` folder only if it is within the configured
notes directory. A concept note captures a reusable idea across papers; it
must link to its supporting paper notes and must not restate a full paper
summary.

```
---
title: "{{conceptTitle}}"
created: {{created}}
tags: [concept-note]
---

# {{conceptTitle}}

## Definition
Define the concept in your own words, including when it is useful and what it
does not mean.

## Why It Matters
- What this concept helps explain or decide:

## Supported By
- [[{{paperNoteTitle}}]] — claim and precise evidence location; state what the
  evidence supports without turning association into causation.

## Contrasting Evidence and Limitations
- Counterexamples, boundary conditions, or findings that qualify this model.

## Open Questions
- What remains uncertain or needs validation.

## Connections
- [[{{relatedConceptTitle}}]]

## Recall Prompt
- Question to answer from memory before rereading:
```

### How to apply the template

- For **paper notes**, `{{paperTitle}}` is **the full title of the paper itself** (e.g., `"A toolbox for representational similarity analysis"`), looked up from Zotero metadata via `library_read({ sections:['metadata'] })`. Use the exact same value in both the `title:` frontmatter field and the `# heading`.
- For **concept notes**, `{{conceptTitle}}` is a concise reusable idea. Do not
  create one from a single unsupported claim. Link each supporting paper note
  in `## Supported By`; include contrasting evidence or limitations when they
  are available.
- Keep the user's own explanation distinct from AI feedback and source claims.
  Do not fill personal-reflection prompts with inferred user thoughts.
- For an existing Obsidian paper note, append one dated learning-log entry per
  meaningful session the user wants to capture. Preserve earlier entries and
  manual text. Only revise the current-understanding section after the user
  confirms the new wording; never silently replace the whole note with a fresh
  summary or add empty entries.
- Format each learning-log subsection as `### YYYY-MM-DD · learning target`,
  with bullets for the user's initial explanation, confusion, checked evidence,
  labeled AI feedback, the user's revised explanation, a closed-book recall
  prompt, and next step. Include only fields supported by the conversation.
- Use one stable file for a full-paper note: `{citekey}.md` when a citekey is
  available, otherwise `{papertitle}.md`. Put session dates in learning-log
  headings, not in this filename. Use a subtopic filename only for a genuinely
  separate note; add a date only when the user explicitly requests a snapshot.
- For **general notes**, `{{noteTitle}}` is the review topic or user-provided title. Use the same value in both `title:` frontmatter and `# heading`.
- **Filename and `title:` are independent fields.** The filename follows the
  stable paper-note or general-note pattern in Step 4b; frontmatter `title:`
  remains the full paper or user-provided note title. Never copy the date or a
  subtopic into `title:`.
- Fill in `{{created}}` with today's date in YYYY-MM-DD format. This is when the note was created, not when the paper was published (that's the `year` field).
- Use the current local date from the runtime platform section for `{{created}}`
  and dated learning-log headings or general-note filenames. Do not call
  `run_command` just to retrieve the date/time.
- **Required fields that must always be present**: `title`, `status`,
  `project_path`, `created`, and `tags`. `status` starts as `reading`;
  `project_path` starts as an empty string until a reproduction project exists.
- **Look-up fields**: `citekey`, `doi`, `journal`, `year`, and
  `zotero_item_key`. If a value is genuinely missing from Zotero metadata, use
  an empty string (for example, `doi: ""`) rather than omitting the key. Do
  not invent a Zotero item key.
- **Status vocabulary**: use exactly one of `inbox`, `reading`, `understood`,
  `candidate`, `reproducing`, `reproduced`, `blocked`, or `archived`. New
  paper notes start as `reading`. Use `blocked` only when a specific external
  prerequisite prevents progress; record that prerequisite in
  `## Reproduction`. Use `archived` only for intentionally inactive work.
  The reproduction decision (`replicate`, `reimplement`, `audit`, or `defer`)
  belongs in the `## Reproduction` body, not in `status`.
- **Tag namespaces**: use stable, lowercase namespaces for any additional
  tags: `domain/`, `method/`, `dataset/`, and `status/`. Do not add a
  `status/...` tag that disagrees with the `status` frontmatter field.
- **Evidence format**: every item under `### Supported claims` must include an
  `Evidence:` child line naming a page, section, figure/table, or brief source
  passage. Numerical claims require a source anchor; if one is unavailable,
  put the claim under `### Interpretations and uncertainties` instead.
- When a project exists, set `project_path` only to the exact configured
  paper-workspace path. Do not create the project or guess a path solely to
  fill the frontmatter.
- For **non-paper notes**: use the general template. Do not add paper-specific metadata fields (doi, journal, citekey, year).
- **References section is mandatory for paper notes.** Replace `{{fullCitation}}` with a full human-readable citation for the paper the note is about — format: `Authors (Year). *Title*. Journal, Volume(Issue), Pages. DOI.` — using whatever subset of fields Zotero actually has. If a field is unknown, mark it in brackets (e.g., `[volume unknown]`) rather than omitting silently. When the note cites additional papers beyond the active one, list each as a separate bullet under `## References`.

**Checklist before writing the note — verify each item:**

1. `title:` value is the paper's full title from Zotero (paper notes) or the user's note title (general notes) — NOT the filename, NOT the figure/subtopic label, NOT the date.
2. File-based paper-note frontmatter contains exactly the 10 keys shown above,
   in that order, and no others.
3. You did not add `authors`, `note_type`, `figure`, `abstract`, or any other
   field.
4. `created:` is today's date in YYYY-MM-DD.
5. `tags:` is present.
6. You identified any `{notetitle}` subtopic separately — use it only for a
   genuinely separate note filename, never for a continuing full-paper note or
   the frontmatter `title:`.
7. `## Evidence anchors` separates source-supported claims from interpretations
   and uncertainties.
8. Every supported claim has an `Evidence:` line; numerical claims have a
   page, section, figure/table, or source-passage anchor.
9. User-reflection sections contain only user-provided or user-confirmed text;
   AI feedback is clearly labeled and dated learning entries are append-only.
10. `## References` is populated with a full human-readable citation for the
    paper (or the first cited paper). No bare `[@]`, no empty brackets, no
    placeholder text.

### Step 3 — Include figures

**If the user asked about a specific figure, include that figure in the note when an extracted PDF crop is available.**
For other notes, include figures when they genuinely aid understanding (result plots, diagrams, key tables).
For Zotero library PDFs, first call `paper_read({ mode:'figures', query:'<figure request>' })`.
Treat `paper_read({ mode:'figures' })` as the authority for figure crop cache reuse/regeneration.
Use its returned crop paths/artifacts as-is and do not inspect or validate `figure_crops` metadata before writing.
Embed extracted PDF crop paths returned by that tool.
Do not embed MinerU source image paths.
Panel suffixes and captions are hints only; do not assume image order proves panel identity.
If `paper_read({ mode:'figures' })` returns `no_figures`, `mineru_required`, `error`, zero figures, or no image artifact, switch to text-only mode when the user asked for a note.
Do not include figure images, MinerU source images, rendered PDF page screenshots, or extracted-image placeholders in that failure state.
Explicitly state that figure extraction failed or no extracted crops are available.
Explicitly state that the explanations are based on captions, figure legends, and surrounding paper text.
Text-only models may still copy/embed extracted crop paths into notes, but must not make unsupported visual claims beyond caption and surrounding-text evidence.
This failure path does not restrict images the user manually attached or pasted; user-provided image inputs can still be used normally.

#### For Zotero notes (`note_write`)

- Use `![Caption](file:///{extractedCropPath})`.
  The `note_write` tool auto-imports `file://` images as Zotero embedded attachments.
- Place figures inline near the relevant discussion.

#### For file-based notes (`file_io`)

**Hard rules — these embeds do NOT render inline in Obsidian or most markdown viewers. NEVER produce them:**

- NEVER use `file:///...` URLs. They are blocked inline for security.
- NEVER use absolute filesystem paths like `/Users/...`, `~/...`, or `C:\...`.
- NEVER use `|width` syntax inside `![alt](url)`.
  Width suffixes only work inside `![[wikilink]]` embeds, which we do NOT use here.
  The `|` ends up as literal text and the image is not resized.

**Algorithm — follow exactly:**

1. Create the destination directory: `run_command` with `mkdir -p "{attachmentsPath}/{sanitized-paper-title}"`.
   The folder is named after the **paper title only** (no subtopic, no date) so multiple notes about the same paper share the same images folder.
2. Copy extracted PDF crop files returned by `paper_read({ mode:'figures' })` to `{attachmentsPath}/{sanitized-paper-title}/` using `run_command`.
   Copy images BEFORE writing the note file.
3. Compute the **relative path from the note's directory to the image file**.
   Use `..` to climb to the common ancestor, then descend to the image.
   Count path segments deterministically — don't guess.
4. Embed with `![<caption>](<relative-path>)`. Nothing else.

**Worked example:**

```
Note path:    {vault}/Logs/paper-notes/Nili2014.md
Image path:   {vault}/Logs/imgs/Nili2014/figure-2.jpg
Note folder:  {vault}/Logs/paper-notes/
Relative:     ../imgs/Nili2014/figure-2.jpg
Write:        ![Figure 2. RSA toolbox schematic](../imgs/Nili2014/figure-2.jpg)
```

**Negative examples — never produce any of these:**

- `![Figure 2](file:///Users/.../figure-2.jpg)` — `file://` renders as a broken-image icon in Obsidian.
- `![Figure 2](/Users/.../figure-2.jpg)` — absolute path is outside the vault; viewers refuse.
- `![Figure 2|400](../imgs/foo.jpg)` — `|400` becomes literal alt text.
  The image is not resized.
- `![[imgs/foo/figure-2.jpg]]` — wiki-link embed.
  We use standard markdown only.

**If the extracted PDF crop cannot be found**, write a text-only note when the user asked for a note.
Switch to text-only mode and do not include any figure image artifact.
Clearly state that figure extraction failed or no extracted crops are available.
Do NOT fall back to MinerU source images, `file:///`, absolute paths, or any of the negative examples above.

### Step 4a — Write to Zotero (`note_write`)

**Creating notes** (mode: `create`):

- Notes are created directly without a confirmation card.
- In **paper chat** (active item exists): default to `target: 'item'` — attaches the note to the active paper.
- In **library chat** (no active item): default to `target: 'standalone'` — creates a standalone note.
- `create` always means a brand-new note. Do not use `create` when the user asks to append to an existing note.

**Appending to existing notes** (mode: `append`):

- Use mode `append` when the user says append, add to an existing note, continue a note, or save into a specific existing note.
- Pass `targetNoteId` when you know the note ID.
- If no `targetNoteId` is supplied, the tool appends to the active note; otherwise it can append to the single child note on the target item.
- If the target paper has multiple child notes, ask which note to append to before proceeding.

**Editing existing notes** (mode: `edit`):

- Edits always show a diff review card for the user to approve.
- PREFER `patches` (find-and-replace pairs) over `content` (full rewrite) — patches are faster.
- Use mode `edit` for: append to a specific position, insert, delete, rewrite sections.

**Format:**

- Pass Markdown by default. When the user explicitly requests HTML output or provides an HTML template (e.g., Better Notes templates with inline styles), write HTML with inline styles directly.

### Step 4b — Write to file (`file_io`)

**Prerequisites:**

- The user's notes directory path, default folder, and resolved default target path are provided in the system prompt under "Notes directory configuration". If missing, tell the user to configure the notes directory in the plugin preferences (Settings > Notes & Obsidian).
- The `Default target path` is the already-resolved directory for default file notes. When the user doesn't specify another folder, use `Default target path/<filename>.md` directly. Do not append the default folder to the default target path again.
- The default folder is used when the user doesn't specify a folder. If the user specifies a different folder, write there instead.

**Filename pattern (default):**

- Full-paper learning note: `{citekey}.md` when available, otherwise
  `{papertitle}.md`. Reuse this same file across sessions.
- A separate subtopic note: `{citekey-or-papertitle}-{notetitle}.md`.
- General/non-paper note: `{notetitle}-{date}.md`.
- Add a date to a paper-note filename only when the user explicitly requests a
  dated snapshot; ordinary follow-up learning belongs in the existing note's
  append-only learning log.

Components are sanitized as follows:

- **`{citekey}`** — use the exact non-empty citation key from Zotero metadata.
- **`{papertitle}`** — sanitized paper title from Zotero metadata.
- **`{notetitle}`** — the specific aspect or topic. For a full-paper note,
  omit it. For a separate note, derive it from the user's request:
  - "notes on figure 1" / "summarize figure 3" → `figure-1` / `figure-3`
  - "methodology summary" / "methods notes" → `methodology`
  - "discussion notes" / "notes on the discussion" → `discussion`
  - "key findings" / "summarize the findings" → `key-findings`
- **`{date}`** — today's date in `YYYY-MM-DD`; use in general-note filenames
  or an explicitly requested snapshot, not in a continuing paper note.

**Sanitizer for each component** — lowercase, replace any run of non-alphanumeric characters with a single hyphen, strip leading/trailing hyphens, collapse consecutive hyphens to one, trim each component to ~80 characters.

**Never double up hyphens** when a component is omitted.

**Existing paper note update:** Before writing a full-paper note, read its
stable target path with `file_io({ action:'read', filePath })`. Read all chunks
if the response includes `nextOffset`. If it exists, append a dated entry to
its `## Learning log` while preserving all existing content; do not create a
second dated file. If the read reports a clear not-found error, create the
initial note only when the user requested a new note. If the user asked to
continue learning and the stable file is missing, ask for the existing note
path rather than silently creating a duplicate. For permission, decoding, or
other read errors, stop and report the error. Never fill the user's own
explanation from model inference; update it only with explicit user
confirmation.

**Worked examples:**

| User request                                           | Filename                                                   |
| ------------------------------------------------------ | ---------------------------------------------------------- |
| "summary notes about figure 1 to my obsidian note"     | `stable-and-dynamic-coding-for-working-memory-figure-1.md` |
| "create a reading note for this paper"                 | `stable-and-dynamic-coding-for-working-memory.md`          |
| "continue my notes on this paper"                      | Reuse existing note; append today's learning-log entry     |
| "literature review on working memory" (non-paper note) | `literature-review-on-working-memory-2026-04-16.md`        |

**Writing steps:**

1. Construct the file path: `{defaultTargetPath}/<filename>.md` unless the user explicitly specifies another folder, using the native path separator from the runtime platform section.
2. Call `file_io({ action:'write', filePath, content:noteContent })`.
3. If writing fails, report the error clearly with the attempted path.

**Filename is independent of frontmatter.** The frontmatter `title:` stays the paper's full title (paper notes) or the user's note title (general notes) per the template. Do NOT put the subtopic or the date into `title:`.

#### Customize the filename pattern

Users can override the default pattern by adding a `## Your customizations` section **AFTER** the `Paper Pilot:MANAGED-END` marker at the bottom of this skill file. The agent will follow the custom pattern instead of the default above (see Key rules).

Example customizations:

```
## Your customizations

Filename pattern: `{citekey}-{notetitle}.md`
Example: Buschman2020-figure-1.md
```

```
## Your customizations

Filename pattern: `{year}-{firstauthor}-{notetitle}.md`
Example: 2020-Buschman-figure-1.md
```

Any placeholder the user writes (`{citekey}`, `{firstauthor}`, `{year}`, `{doi}`, etc.) should be resolved from the same Zotero metadata the frontmatter fields use.

### Key rules

- **Never** output the full note text in chat. Always use `note_write` or `file_io`.
- Use the note template above — file-based paper frontmatter is locked to the
  10 fields shown; do not add or remove fields.
- Use `[@citekey]` Pandoc syntax inline **only when `citekey` is non-empty**. When `citekey` is missing/empty, reference in prose (`First-Author et al. (Year)`) and rely on the full citation in `## References`. **Never emit `[@]`.** Adapt citation syntax to the target format (e.g., `[cite:@citekey]` for Org-mode) when citekey exists.
- Use the native path separator provided in the runtime platform section. Never mix separators.
- If the user has replaced this skill's managed block with their own customization (either by editing the block directly or by writing their own template outside the MANAGED markers), follow their customization instead of the defaults above.

### Budget

Total tool calls: 2–5 (read content, optionally look up citekeys, optionally copy images, write note).

<!-- Paper Pilot:MANAGED-END -->
