import { conversationRepository } from "../../../core/conversations/repository";
import type { AgentToolDefinition } from "../../types";
import type { ZoteroGateway } from "../../services/zoteroGateway";
import { fail, normalizePositiveInt, ok, validateObject } from "../shared";

const MAX_CONVERSATIONS = 20;
const MAX_MESSAGES_PER_CONVERSATION = 200;
const DEFAULT_MAX_RESULTS = 20;
const MAX_RESULTS = 50;

type PaperChatHistoryInput = {
  itemId?: number;
  query?: string;
  maxResults: number;
};

type PaperChatHistoryRepository = Pick<
  typeof conversationRepository,
  "listCatalogEntries" | "loadMessages"
>;

export function createPaperChatHistoryTool(
  zoteroGateway: ZoteroGateway,
  repository: PaperChatHistoryRepository = conversationRepository,
): AgentToolDefinition<PaperChatHistoryInput, unknown> {
  return {
    spec: {
      name: "paper_chat_history",
      description:
        "Search or retrieve Paper Pilot chat messages associated with a Zotero paper. Results are restricted to the current Zotero library and that paper.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          itemId: {
            type: "number",
            description:
              "Zotero item ID. Defaults to the active paper when available.",
          },
          query: {
            type: "string",
            description:
              "Optional case-insensitive phrase to match in saved chat messages.",
          },
          maxResults: {
            type: "number",
            description: `Maximum messages to return (default ${DEFAULT_MAX_RESULTS}, max ${MAX_RESULTS}).`,
          },
        },
      },
      mutability: "read",
      requiresConfirmation: false,
      exposure: "model",
    },
    validate(args) {
      if (!validateObject<Record<string, unknown>>(args)) {
        return fail("paper_chat_history expects an object");
      }
      const itemId =
        args.itemId === undefined
          ? undefined
          : normalizePositiveInt(args.itemId);
      if (args.itemId !== undefined && !itemId) {
        return fail("itemId must be a positive Zotero item ID");
      }
      if (args.query !== undefined && typeof args.query !== "string") {
        return fail("query must be a string");
      }
      const query =
        typeof args.query === "string" ? args.query.trim().slice(0, 500) : "";
      const requestedMaxResults =
        args.maxResults === undefined
          ? DEFAULT_MAX_RESULTS
          : normalizePositiveInt(args.maxResults);
      if (!requestedMaxResults) {
        return fail("maxResults must be a positive integer");
      }
      return ok({
        itemId,
        query: query || undefined,
        maxResults: Math.min(requestedMaxResults, MAX_RESULTS),
      });
    },
    async execute(input, context) {
      const requestedItemId =
        input.itemId ||
        normalizePositiveInt(context.request.activeItemId) ||
        normalizePositiveInt(
          context.request.selectedPaperContexts?.[0]?.itemId,
        );
      if (!requestedItemId) {
        return {
          ok: false,
          content: {
            error:
              "Specify a Zotero paper itemId or use this tool from an active paper chat.",
          },
        };
      }

      const libraryID = normalizePositiveInt(context.request.libraryID);
      if (!libraryID) {
        return {
          ok: false,
          content: {
            error: "The current Zotero library scope is unavailable.",
          },
        };
      }

      const item = zoteroGateway.resolveBibliographicItem(
        zoteroGateway.getItem(requestedItemId),
      );
      if (!item || Number(item.libraryID) !== libraryID) {
        return {
          ok: false,
          content: {
            error: "The requested Zotero paper is unavailable in this library.",
          },
        };
      }

      const target = zoteroGateway
        .getPaperTargetsByItemIds([item.id])
        .find((entry) => entry.itemId === item.id);
      if (!target) {
        return {
          ok: false,
          content: { error: "Could not resolve the requested Zotero paper." },
        };
      }

      const conversations = await repository.listCatalogEntries({
        system: "upstream",
        kind: "paper",
        libraryID,
        paperItemID: item.id,
        limit: MAX_CONVERSATIONS,
        includeEmpty: false,
      });
      const normalizedQuery = input.query?.toLocaleLowerCase();
      const messageGroups = await Promise.all(
        conversations.map(async (conversation) => ({
          conversation,
          messages: await repository.loadMessages({
            system: "upstream",
            conversationKey: conversation.conversationKey,
            limit: MAX_MESSAGES_PER_CONVERSATION,
          }),
        })),
      );

      const matches = messageGroups.flatMap(({ conversation, messages }) =>
        messages
          .filter(
            (message) =>
              Boolean(message.text.trim()) &&
              (!normalizedQuery ||
                message.text.toLocaleLowerCase().includes(normalizedQuery)),
          )
          .map((message) => ({
            conversation,
            message: {
              role: message.role,
              text: message.text,
              timestamp: message.timestamp,
            },
          })),
      );
      matches.sort((a, b) => b.message.timestamp - a.message.timestamp);
      const returnedMatches = matches.slice(0, input.maxResults);
      const groupedResults = new Map<
        number,
        {
          conversationID: string;
          conversationKey: number;
          title?: string;
          createdAt: number;
          lastActivityAt: number;
          messages: Array<{
            role: "user" | "assistant";
            text: string;
            timestamp: number;
          }>;
        }
      >();
      for (const match of returnedMatches) {
        const key = match.conversation.conversationKey;
        const group = groupedResults.get(key) || {
          conversationID: match.conversation.conversationID,
          conversationKey: key,
          title: match.conversation.title,
          createdAt: match.conversation.createdAt,
          lastActivityAt: match.conversation.lastActivityAt,
          messages: [],
        };
        group.messages.push(match.message);
        groupedResults.set(key, group);
      }

      return {
        content: {
          itemId: item.id,
          title: target.title,
          query: input.query,
          totalConversations: conversations.length,
          matchedMessageCount: matches.length,
          returnedMessageCount: returnedMatches.length,
          truncated:
            matches.length > returnedMatches.length ||
            conversations.length >= MAX_CONVERSATIONS,
          conversations: Array.from(groupedResults.values()),
        },
      };
    },
  };
}
