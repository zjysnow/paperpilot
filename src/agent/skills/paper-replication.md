---
id: paper-replication
description: Assess, prepare, and continue an evidence-grounded paper reproduction project with isolated Conda, verifiable preflight, and experiment receipts.
version: 2
contexts: single-paper,paper-set
activation: both
match: /\b(reproduce|replicate|reproduction|paper implementation|implement (this|the) paper|reimplement)\b/i
match: /(复现|复刻|重现|实现.*论文|论文.*实现|复现实验)/
---

## Paper reproduction workflow

Use this Skill only for paper-level reproduction, reimplementation, feasibility,
or audit work. Keep the project's evidence and handoff in its files, not only
in chat. The configured Workspace Directory is the only project root; each
paper has its own child folder.

### Choose an honest objective

Before generating code, establish what the user wants and what the paper makes
possible. Set `objective.mode` in the project state to exactly one of:

- `replicate` — test a paper-reported result using a comparable protocol;
- `reimplement` — implement the method when exact result replication is not
  possible or is not the goal;
- `audit` — inspect methods, code, data, or claims without claiming a new
  reproduction result;
- `not_feasible` — explain why evidence, data, access, or compute is
  insufficient and what would unblock the work.

Use paper evidence to recommend the mode. Ask one focused question only when
the user's intended target cannot be inferred. A theory, survey, observational,
or systems paper may need an analysis/audit rather than a training pipeline.
Never invent data, unavailable weights, methods, paper metrics, or results.
Keep reported targets, local measurements, and assumptions visibly separate.

### Inspect before changing files

Before creating, overwriting, initializing Git, or installing anything, inspect
the exact paper workspace with `run_command` and check its Git status. If it has
content, read `paperpilot-replication.json`, README, plan, and relevant
source/configuration files.

- Continue only if the stored paper identity and project match this paper.
- If the directory is empty, prepare a project.
- If its identity is missing or different, do not overwrite or initialize it;
  explain the conflict and wait for the user's choice.
- Wait for the **Prepare paper-replication workspace** approval before writing
  project files. Git initialization/commits and Conda package installation
  have separate confirmation flows.

When Subagents are enabled, the runtime coordinates the focused evidence
summaries required before writes or experiment analysis. Do not duplicate those
investigations in the main context.

### Prepare a project

Read `paper_read({ mode:'overview' })`, then retrieve targeted evidence for the
method, data, implementation details, and evaluation protocol. Use full-text
or figure reading only when it resolves a concrete ambiguity. Record source
locations for paper claims and label inference/assumptions explicitly.

Write all files beneath the exact paper project directory opened by **Open
workspace in VS Code**. Make the project runnable for its objective; do not
force model-training code for `audit` or `not_feasible`. For runnable objectives:

- Map the paper's method, data pipeline, objective, protocol, metrics, and
  success criteria to actual source/configuration files.
- State exact data source/version/license, project-relative layout, schema,
  split rules, and a reproducible fingerprint method in the data contract.
- Provide a validator that exits nonzero with actionable errors when data is
  absent or invalid, plus a bounded smoke test that uses a small sample.
- Make the smoke test exercise the real preprocessing/model/evaluation path
  without starting an unbounded training run.
- Pin the Python and direct package versions needed by the implementation.
  Do not add speculative dependencies; record unavailable requirements as
  blockers.

Every prepared project except `not_feasible` owns a private Conda environment.
For an `audit` with no executable checks, use a minimal pinned environment:

- Track `environment.yml` in the project and ignore `/.paperpilot/conda/`.
- The runtime creates the prefix `.paperpilot/conda` from this manifest; never
  use a named/shared Conda environment, a global Python, or another project's
  interpreter.
- Use `conda env create --yes --prefix .paperpilot/conda --file environment.yml`
  for a new prefix, or `conda env update --yes --prune --prefix
.paperpilot/conda --file environment.yml` to synchronize an existing one.
  This package-install step requires explicit user approval.
- All Python commands must run through the absolute interpreter returned by
  the private prefix. If Conda is unavailable or setup fails, report that
  blocker; do not silently fall back.

Persist resumable state in `paperpilot-replication.json` with `schemaVersion: 2`.
At minimum include paper identity, `objective.mode` and target, phase,
prerequisites, environment `{ "manager":"conda", "prefix":".paperpilot/conda",
"manifest":"environment.yml" }`, data status/fingerprint, latest experiment
receipt, blockers, and one concrete `nextAction`. Preserve prior results when
updating it. The runtime validates this schema before data checks or experiments.
For `not_feasible`, set the environment status to `not_required` and do not
install packages.

The project should include:

- `README.md` with setup, exact commands, outputs, and resume instructions;
- `docs/EVIDENCE.md`, `docs/REPRODUCTION_PLAN.md`,
  `docs/REQUIREMENTS.md`, `docs/DATA_REQUIREMENTS.md`, and
  `docs/DATA_CONTRACT.md`;
- `docs/EXPERIMENT_LOG.md` and `docs/EXPERIMENT_RESULTS.md`, distinguishing
  paper targets from local outcomes;
- `paperpilot-replication.json` with the schema above;
- for runnable objectives, implementation/configuration files,
  `scripts/validate_data.*`, and a bounded `scripts/smoke_test.*`.

Use the project directory as `cwd`. For a new Git repository, initialize it and
commit generated source/docs/configuration; in an existing repository, stage
only files created for this project. Never add raw datasets, checkpoints, or
credentials. Do not report a project complete until its actual writes, Conda
setup, smoke test (when runnable), and commit are confirmed.

### Continue or audit

Read the current state, evidence, data contract, experiment log/results, and
relevant source before acting. Upgrade legacy state to schemaVersion 2 before
running new checks.

For `replicate`/`reimplement`:

1. Confirm the private Conda interpreter exists; create/update only this
   project's prefix if needed.
2. Run the data validator. On success, print a concise
   `PAPERPILOT_DATA_FINGERPRINT=<stable-id>` line near the start of stdout; the
   runtime requires it alongside exit code zero. On failure, stop and write
   `docs/DATA_VALIDATION.md` with exact failures, fixes, and updated state.
3. After successful validation, run the bounded data-backed smoke test. On
   failure, stop and write `docs/PREFLIGHT_REPORT.md` with the actual command,
   failure, remediation, and updated state. Report Python version, platform,
   required package versions, and available accelerator/hardware in its
   structured output when they can be checked reliably.
4. Immediately before an experiment, capture the current source revision with
   `git rev-parse HEAD`. Only after both checks pass may you run one bounded
   next experiment. Running
   it requires a separate explicit approval. Do not download large datasets,
   install unlisted packages, or launch costly/unbounded jobs without explicit
   approval.
5. The runtime automatically saves Conda setup, validation, smoke-test, and
   experiment command receipts under `docs/experiment-receipts/`. Read the
   receipt and use its actual command, exit code, output, duration, seed,
   source revision, Python/platform/hardware, dataset version/fingerprint,
   configuration, metrics, and artifacts when available. The validator should
   print `PAPERPILOT_DATA_FINGERPRINT=<stable fingerprint>`. Emit structured
   output as one concise line near the start of stdout (keep it below 4 KB):

   ```text
   PAPERPILOT_RESULT_JSON={"schemaVersion":1,"seed":42,"datasetVersion":"v1","dataFingerprint":"sha256:...","pythonVersion":"3.12.2","hardware":"CPU","configuration":"configs/default.yaml","metrics":{"accuracy":0.91},"artifacts":["outputs/model.bin"]}
   ```

   Append a human-readable outcome to `docs/EXPERIMENT_LOG.md`, compare to
   paper targets only when protocols match, update
   `docs/EXPERIMENT_RESULTS.md` and project state, then commit generated
   artifacts. A failed experiment is still a recorded outcome, never a
   successful reproduction.

For `audit`/`not_feasible`, do not run training/evaluation or claim a result.
Produce the requested audit/feasibility evidence and a concrete next action.

Keep the user's language in project documents where practical. In the handoff,
report files created, exact data location/contract, blockers, environment
status, exact validation and smoke-test commands, and how to resume.
