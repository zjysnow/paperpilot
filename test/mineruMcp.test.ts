import { strict as assert } from "node:assert";
import { buildMineruMcpRequests } from "../src/utils/mineruMcp";
import {
  normalizeMineruMcpTier,
  normalizeMineruMode,
} from "../src/utils/mineruConfig";

describe("MinerU MCP stdio requests", function () {
  it("defaults MinerU to its local MCP mode and normalizes valid parsing tiers", function () {
    assert.equal(normalizeMineruMode(undefined), "local");
    assert.equal(normalizeMineruMode("cloud"), "cloud");
    assert.equal(normalizeMineruMcpTier("advanced"), "advanced");
    assert.equal(normalizeMineruMcpTier("unsupported"), "flash");
  });

  it("initializes the MCP session before calling parse_document", function () {
    const messages = buildMineruMcpRequests("tools/call", {
      file_path: "/papers/example.pdf",
      tier: "advanced",
    })
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);

    assert.equal(messages[0]?.method, "initialize");
    assert.equal(messages[1]?.method, "notifications/initialized");
    assert.deepEqual(messages[2], {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "parse_document",
        arguments: {
          file_path: "/papers/example.pdf",
          tier: "advanced",
        },
      },
    });
  });

  it("supports listing the MCP tools for the connection check", function () {
    const messages = buildMineruMcpRequests("tools/list")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);

    assert.equal(messages[0]?.method, "initialize");
    assert.equal(messages[2]?.method, "tools/list");
    assert.deepEqual(messages[2]?.params, {});
  });
});
