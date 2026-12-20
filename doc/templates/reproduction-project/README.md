# Paper reproduction project

## Purpose

State the paper identity, the target result, and the success tolerance here.
Link to the corresponding Obsidian reading note and Zotero item without
duplicating the PDF or bibliographic record.

## Quick start

1. Install Conda if needed. This project owns a private prefix at
   `.paperpilot/conda`; do not reuse another project's environment.
2. Create the environment from the tracked manifest:

   ```sh
   conda env create --yes --prefix .paperpilot/conda --file environment.yml
   ```

   To synchronize an existing prefix after changing dependencies:

   ```sh
   conda env update --yes --prune --prefix .paperpilot/conda --file environment.yml
   ```

3. Place data in the project-relative location documented in
   [`docs/DATA_REQUIREMENTS.md`](docs/DATA_REQUIREMENTS.md).
4. Run the data validator:

   ```text
   <validation command>
   ```

5. Run the bounded data-backed smoke test:

   ```text
   <smoke-test command>
   ```

6. Record every meaningful experiment in
   [`docs/EXPERIMENT_RESULTS.md`](docs/EXPERIMENT_RESULTS.md).

## Repository rules

- Do not commit datasets, checkpoints, credentials, or generated outputs.
- Version configurations under `configs/`.
- Record the Git commit, command, configuration, data version, seed,
  environment, hardware, metrics, and artifacts for every result.
- Do not compare metrics with the paper until protocols are comparable.
- Keep `/.paperpilot/conda/`, raw data, checkpoints, and generated outputs out
  of Git. Track `environment.yml` and pin direct dependencies.
- After successful data validation and smoke testing, review/approve each
  bounded experiment command. Paper Pilot stores actual command receipts under
  `docs/experiment-receipts/`.
