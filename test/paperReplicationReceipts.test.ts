import { strict as assert } from "node:assert";
import {
  classifyPaperReplicationCommand,
  writePaperReplicationCommandReceipt,
} from "../src/agent/services/paperReplicationReceipts";

describe("paper replication command receipts", function () {
  let originalIOUtils: unknown;

  beforeEach(function () {
    originalIOUtils = (globalThis as Record<string, unknown>).IOUtils;
  });

  afterEach(function () {
    if (originalIOUtils === undefined) {
      delete (globalThis as Record<string, unknown>).IOUtils;
    } else {
      (globalThis as Record<string, unknown>).IOUtils = originalIOUtils;
    }
  });

  it("classifies only reproduction steps, not Git commits containing test paths", function () {
    assert.equal(
      classifyPaperReplicationCommand(
        "python scripts/validate_data.py --data data",
      ),
      "data_validation",
    );
    assert.equal(
      classifyPaperReplicationCommand("python scripts/smoke_test.py"),
      "smoke_test",
    );
    assert.equal(
      classifyPaperReplicationCommand(
        "git add scripts/smoke_test.py && git commit -m 'Record experiment'",
      ),
      null,
    );
  });

  it("writes bounded, redacted receipts with structured metrics and fingerprints", async function () {
    const writes: Array<{ path: string; content: string }> = [];
    (globalThis as Record<string, unknown>).IOUtils = {
      makeDirectory: async () => undefined,
      write: async (path: string, bytes: Uint8Array) => {
        writes.push({ path, content: new TextDecoder().decode(bytes) });
      },
    };

    const receiptPath = await writePaperReplicationCommandReceipt(
      {
        projectDirectory: "/workspace/private-paper",
        runId: "agent-123-test",
        sequence: 4,
        timestamp: "2026-12-20T04:00:00.000Z",
        durationMs: 1200.8,
        command:
          '"/workspace/private-paper/.paperpilot/conda/bin/python" train.py --api-key=top-secret',
        cwd: "/workspace/private-paper",
        exitCode: 0,
        stdout:
          'PAPERPILOT_DATA_FINGERPRINT=sha256:abc123\nPAPERPILOT_RESULT_JSON={"schemaVersion":1,"seed":7,"metrics":{"accuracy":0.93},"artifacts":["/workspace/private-paper/output/model.bin"]}\n',
        stderr: "Authorization: Bearer very-secret-token",
        gitRevision: "0123456789abcdef0123456789abcdef01234567",
      },
      "experiment",
    );

    assert.equal(writes.length, 1);
    assert.equal(writes[0]?.path, receiptPath);
    assert.match(
      receiptPath,
      /docs\/experiment-receipts\/command-agent-123-test-4\.json$/,
    );
    const receipt = JSON.parse(writes[0]?.content || "{}") as {
      cwd: string;
      command: string;
      exitCode: number;
      durationMs: number;
      dataFingerprint: string;
      result: {
        seed: number;
        metrics: { accuracy: number };
        artifacts: string[];
      };
      stdout: string;
      stderr: string;
    };
    assert.equal(receipt.cwd, ".");
    assert.equal(receipt.exitCode, 0);
    assert.equal(receipt.durationMs, 1200);
    assert.equal(receipt.dataFingerprint, "sha256:abc123");
    assert.equal(receipt.result.seed, 7);
    assert.equal(receipt.result.metrics.accuracy, 0.93);
    assert.deepEqual(receipt.result.artifacts, ["./output/model.bin"]);
    assert.ok(!receipt.command.includes("/workspace/private-paper"));
    assert.ok(!receipt.command.includes("top-secret"));
    assert.ok(!receipt.stderr.includes("very-secret-token"));
    assert.match(receipt.stderr, /\[REDACTED\]/);
  });

  it("surfaces missing receipt I/O instead of returning a success-shaped result", async function () {
    delete (globalThis as Record<string, unknown>).IOUtils;
    await assert.rejects(
      writePaperReplicationCommandReceipt(
        {
          projectDirectory: "/workspace/private-paper",
          runId: "agent-1",
          sequence: 1,
          timestamp: "2026-12-20T04:00:00.000Z",
          durationMs: 1,
          command: "python scripts/validate_data.py",
          cwd: "/workspace/private-paper",
          exitCode: 1,
          stdout: "",
          stderr: "missing data",
        },
        "data_validation",
      ),
      /cannot write experiment receipts/i,
    );
  });
});
