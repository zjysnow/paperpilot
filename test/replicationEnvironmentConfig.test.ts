import { strict as assert } from "node:assert";
import {
  buildReplicationCondaCreateCommand,
  buildReplicationCondaUpdateCommand,
  containsPythonCommand,
  getReplicationCondaPaths,
  isReplicationCondaEnvironmentReady,
  isReplicationCondaSetupCommand,
  rewritePythonCommandForReplication,
  REPLICATION_CONDA_MANIFEST,
  REPLICATION_CONDA_PREFIX,
} from "../src/utils/replicationEnvironmentConfig";

describe("project-local Conda replication environments", function () {
  const projectDirectory = "/work/paper-project";
  let originalZotero: unknown;
  let originalIOUtils: unknown;

  beforeEach(function () {
    originalZotero = (globalThis as Record<string, unknown>).Zotero;
    originalIOUtils = (globalThis as Record<string, unknown>).IOUtils;
    (globalThis as Record<string, unknown>).Zotero = {
      isWin: process.platform === "win32",
      isMac: process.platform === "darwin",
    };
  });

  afterEach(function () {
    if (originalZotero === undefined) {
      delete (globalThis as Record<string, unknown>).Zotero;
    } else {
      (globalThis as Record<string, unknown>).Zotero = originalZotero;
    }
    if (originalIOUtils === undefined) {
      delete (globalThis as Record<string, unknown>).IOUtils;
    } else {
      (globalThis as Record<string, unknown>).IOUtils = originalIOUtils;
    }
  });

  it("resolves a private prefix and Python executable under each project", function () {
    const paths = getReplicationCondaPaths(projectDirectory);
    assert.equal(
      paths.prefix,
      `${projectDirectory}/${REPLICATION_CONDA_PREFIX}`,
    );
    assert.equal(
      paths.manifest,
      `${projectDirectory}/${REPLICATION_CONDA_MANIFEST}`,
    );
    assert.match(
      paths.pythonExecutable,
      process.platform === "win32" ? /python\.exe$/i : /bin\/python$/,
    );
  });

  it("provides Conda create and update commands pinned to the project prefix", function () {
    assert.match(
      buildReplicationCondaCreateCommand(),
      /conda env create --yes --prefix "\.paperpilot\/conda" --file "environment\.yml"/,
    );
    assert.match(
      buildReplicationCondaUpdateCommand(),
      /conda env update --yes --prune --prefix "\.paperpilot\/conda" --file "environment\.yml"/,
    );
  });

  it("accepts only approved commands targeting this project's prefix and manifest", function () {
    assert.equal(
      isReplicationCondaSetupCommand(
        'conda env create --yes --prefix ".paperpilot/conda" --file "environment.yml"',
        projectDirectory,
        projectDirectory,
      ),
      true,
    );
    assert.equal(
      isReplicationCondaSetupCommand(
        'conda env update --yes --prune -p ".paperpilot/conda" -f "environment.yml"',
        projectDirectory,
        projectDirectory,
      ),
      true,
    );
    assert.equal(
      isReplicationCondaSetupCommand(
        "conda create --yes --name shared-env python",
        projectDirectory,
        projectDirectory,
      ),
      false,
    );
    assert.equal(
      isReplicationCondaSetupCommand(
        "conda env create --yes -p shared-env -f environment.yml",
        projectDirectory,
        projectDirectory,
      ),
      false,
    );
    assert.equal(
      isReplicationCondaSetupCommand(
        'conda env create --yes -p ".paperpilot/conda" -f environment.yml',
        "/work/another-project",
        projectDirectory,
      ),
      false,
    );
    assert.equal(
      isReplicationCondaSetupCommand(
        "conda env create -p .paperpilot/conda -f environment.yml",
        projectDirectory,
        projectDirectory,
      ),
      false,
    );
  });

  it("routes every Python invocation in chained commands to the project interpreter", function () {
    const python = getReplicationCondaPaths(projectDirectory).pythonExecutable;
    assert.equal(
      rewritePythonCommandForReplication(
        "python scripts/check.py && python3 -m train",
        python,
      ),
      `"${python}" scripts/check.py && "${python}" -m train`,
    );
    assert.equal(
      rewritePythonCommandForReplication(
        '"/usr/bin/python3" scripts/check.py',
        python,
      ),
      `"${python}" scripts/check.py`,
    );
    assert.equal(
      containsPythonCommand("env PROJECT=1 /usr/bin/python3 scripts/check.py"),
      true,
    );
    assert.equal(
      rewritePythonCommandForReplication(
        "pip install -r requirements.txt && pytest tests",
        python,
      ),
      `"${python}" -m pip install -r requirements.txt && "${python}" -m pytest tests`,
    );
  });

  it("reports an environment ready only when its project interpreter exists", async function () {
    const pythonExecutable =
      getReplicationCondaPaths(projectDirectory).pythonExecutable;
    (globalThis as Record<string, unknown>).IOUtils = {
      exists: async (path: string) => path === pythonExecutable,
    };

    assert.equal(
      await isReplicationCondaEnvironmentReady(projectDirectory),
      true,
    );
    (globalThis as Record<string, unknown>).IOUtils = {
      exists: async () => false,
    };
    assert.equal(
      await isReplicationCondaEnvironmentReady(projectDirectory),
      false,
    );
  });
});
