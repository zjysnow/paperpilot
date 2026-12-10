import { strict as assert } from "node:assert";
import { config } from "../package.json";
import { clearRemovedDifyPreferences } from "../src/utils/migrations";

type TestPrefs = {
  get(key: string, global?: boolean): unknown;
  set(key: string, value: unknown, global?: boolean): void;
  clear?(key: string, global?: boolean): void;
};

describe("removed Dify preferences migration", function () {
  const prefsPrefix = config.prefsPrefix;
  const migrationKey = `${prefsPrefix}.migrationDifyPreferencesCleanupDone`;
  const keys = [
    `${prefsPrefix}.difyConfig`,
    `${prefsPrefix}.difyConversationIds`,
    "extensions.zotero.zoterollm.difyConfig",
    "extensions.zotero.zoterollm.difyConversationIds",
  ];
  let originalZotero: unknown;

  beforeEach(function () {
    originalZotero = (globalThis as typeof globalThis & { Zotero?: unknown })
      .Zotero;
  });

  afterEach(function () {
    if (originalZotero === undefined) {
      delete (globalThis as typeof globalThis & { Zotero?: unknown }).Zotero;
    } else {
      (globalThis as typeof globalThis & { Zotero?: unknown }).Zotero =
        originalZotero;
    }
  });

  it("clears current and legacy credentials once during startup", function () {
    const values = new Map<string, unknown>([
      [migrationKey, undefined],
      ...keys.map((key) => [key, "secret"] as [string, unknown]),
    ]);
    const cleared: string[] = [];
    const prefs: TestPrefs = {
      get: (key) => values.get(key),
      set: (key, value) => values.set(key, value),
      clear: (key) => {
        cleared.push(key);
        values.delete(key);
      },
    };
    (
      globalThis as typeof globalThis & { Zotero?: { Prefs: TestPrefs } }
    ).Zotero = { Prefs: prefs };

    clearRemovedDifyPreferences();
    clearRemovedDifyPreferences();

    assert.deepEqual(cleared, keys);
    assert.equal(values.get(migrationKey), true);
    assert.ok(keys.every((key) => !values.has(key)));
  });

  it("overwrites stored values when preference clearing is unavailable", function () {
    const values = new Map<string, unknown>([
      [migrationKey, undefined],
      [keys[0], "secret"],
    ]);
    const prefs: TestPrefs = {
      get: (key) => values.get(key),
      set: (key, value) => values.set(key, value),
    };
    (
      globalThis as typeof globalThis & { Zotero?: { Prefs: TestPrefs } }
    ).Zotero = { Prefs: prefs };

    clearRemovedDifyPreferences();

    assert.equal(values.get(keys[0]), "");
    assert.equal(values.get(migrationKey), true);
  });
});
