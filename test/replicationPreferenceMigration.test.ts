import { strict as assert } from "node:assert";
import { clearLegacyReplicationPythonPreference } from "../src/utils/migrations";

const legacyKey = "extensions.zotero.paperpilot.replicationPythonEnvironment";
const migrationKey =
  "extensions.zotero.paperpilot.migrationReplicationPythonPreferenceCleanupDone";

describe("legacy global replication Python preference cleanup", function () {
  let originalZotero: unknown;

  beforeEach(function () {
    originalZotero = (globalThis as Record<string, unknown>).Zotero;
  });

  afterEach(function () {
    if (originalZotero === undefined) {
      delete (globalThis as Record<string, unknown>).Zotero;
    } else {
      (globalThis as Record<string, unknown>).Zotero = originalZotero;
    }
  });

  it("clears the old global interpreter and runs only once", function () {
    const values = new Map<string, unknown>([[legacyKey, "/shared/python"]]);
    const cleared: string[] = [];
    (globalThis as Record<string, unknown>).Zotero = {
      Prefs: {
        get: (key: string) => values.get(key),
        set: (key: string, value: unknown) => values.set(key, value),
        clear: (key: string) => {
          cleared.push(key);
          values.delete(key);
        },
      },
    };

    clearLegacyReplicationPythonPreference();
    clearLegacyReplicationPythonPreference();

    assert.deepEqual(cleared, [legacyKey]);
    assert.equal(values.get(legacyKey), undefined);
    assert.equal(values.get(migrationKey), true);
  });

  it("clears the old value without Prefs.clear support", function () {
    const values = new Map<string, unknown>([[legacyKey, "/shared/python"]]);
    (globalThis as Record<string, unknown>).Zotero = {
      Prefs: {
        get: (key: string) => values.get(key),
        set: (key: string, value: unknown) => values.set(key, value),
      },
    };

    clearLegacyReplicationPythonPreference();

    assert.equal(values.get(legacyKey), "");
    assert.equal(values.get(migrationKey), true);
  });
});
