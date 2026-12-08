import { strict as assert } from "node:assert";
import { createPaperChatHistoryTool } from "../src/agent/tools/read/paperChatHistory";

describe("paper chat history tool", function () {
  const conversations = [
    {
      conversationID: "chat-1",
      conversationKey: 101,
      system: "upstream",
      kind: "paper",
      libraryID: 9,
      paperItemID: 3,
      createdAt: 10,
      lastActivityAt: 30,
      userTurnCount: 2,
      title: "Methods discussion",
    },
  ];
  const messages = [
    { role: "user", text: "Explain the evaluation method", timestamp: 20 },
    {
      role: "assistant",
      text: "The paper uses a blinded evaluation.",
      timestamp: 30,
    },
  ];

  function createTool(libraryID = 9) {
    const repository = {
      listCatalogEntries: async () => conversations,
      loadMessages: async () => messages,
    };
    const item = { id: 3, libraryID };
    const gateway = {
      getItem: () => item,
      resolveBibliographicItem: () => item,
      getPaperTargetsByItemIds: () => [
        { itemId: 3, libraryID, title: "Example paper" },
      ],
    };
    return createPaperChatHistoryTool(gateway as never, repository as never);
  }

  it("returns matching messages grouped under the paper conversation", async function () {
    const tool = createTool();
    const validation = tool.validate({ itemId: 3, query: "BLINDED" });
    assert.equal(validation.ok, true);
    if (!validation.ok) return;

    const result = await tool.execute(validation.value, {
      request: { libraryID: 9 },
    } as never);
    assert.deepEqual(result.content, {
      itemId: 3,
      title: "Example paper",
      query: "BLINDED",
      totalConversations: 1,
      matchedMessageCount: 1,
      returnedMessageCount: 1,
      truncated: false,
      conversations: [
        {
          conversationID: "chat-1",
          conversationKey: 101,
          title: "Methods discussion",
          createdAt: 10,
          lastActivityAt: 30,
          messages: [
            {
              role: "assistant",
              text: "The paper uses a blinded evaluation.",
              timestamp: 30,
            },
          ],
        },
      ],
    });
  });

  it("rejects papers outside the active Zotero library", async function () {
    const tool = createTool(12);
    const validation = tool.validate({ itemId: 3 });
    assert.equal(validation.ok, true);
    if (!validation.ok) return;

    const result = await tool.execute(validation.value, {
      request: { libraryID: 9 },
    } as never);
    assert.equal(result.ok, false);
  });

  it("requires a paper target or active paper context", async function () {
    const tool = createTool();
    const validation = tool.validate({});
    assert.equal(validation.ok, true);
    if (!validation.ok) return;

    const result = await tool.execute(validation.value, {
      request: { libraryID: 9 },
    } as never);
    assert.equal(result.ok, false);
  });
});
