import { parseMcpToolCall } from "./mcp";
import type { McpToolCallRequest, McpToolCallResult, RemoteMcpTool } from "./mcp";
import type { ProviderExchangeLog } from "./providers";
import type { ChatMessage, TokenUsage, UiChatMessage } from "./types";

type ChatCompletionResult = {
  content: string;
  usage?: TokenUsage;
  exchangeLog: ProviderExchangeLog;
};

export type McpToolFlowContext = {
  getTools: () => RemoteMcpTool[];
  getMessages: () => UiChatMessage[];
  setMessages: (messages: UiChatMessage[]) => void;
  getAbortSignal: () => AbortSignal | undefined;
  confirmToolCall: (toolCall: McpToolCallRequest) => boolean;
  callTool: (toolCall: McpToolCallRequest, signal?: AbortSignal) => Promise<McpToolCallResult>;
  createToolResultMessage: (result: McpToolCallResult) => string;
  requestFollowUp: (messages: ChatMessage[], signal?: AbortSignal) => Promise<ChatCompletionResult>;
  queueExchangeLog: (exchangeLog: ProviderExchangeLog) => void;
  addTokenUsageToTotal: (usage: TokenUsage) => void;
  applyPromptTokenUsageToLastMessage: (messages: UiChatMessage[], usage: TokenUsage) => UiChatMessage[];
  createCompletionTokenUsage: (usage: TokenUsage) => TokenUsage;
  renderMessages: () => void;
};

export function findMcpTool(tools: RemoteMcpTool[], toolCall: McpToolCallRequest) {
  return tools.find((tool) => tool.serverId === toolCall.serverId && tool.name === toolCall.toolName) || null;
}

export async function runMcpToolCallSequence(
  assistantContent: string,
  context: McpToolFlowContext,
): Promise<string | null> {
  const maxToolCalls = 5;
  let currentAssistantContent = assistantContent;

  for (let toolCallIndex = 0; toolCallIndex < maxToolCalls; toolCallIndex += 1) {
    const toolCall = parseMcpToolCall(currentAssistantContent);

    if (!toolCall) {
      return currentAssistantContent;
    }

    if (!findMcpTool(context.getTools(), toolCall)) {
      context.setMessages([
        ...context.getMessages(),
        {
          role: "assistant",
          content: `MCP tool ${toolCall.serverId}/${toolCall.toolName} не найден среди подключенных tools.`,
          createdAt: new Date().toISOString(),
        },
      ]);
      return null;
    }

    if (!context.confirmToolCall(toolCall)) {
      context.setMessages([
        ...context.getMessages(),
        {
          role: "assistant",
          content: "MCP tool call отменен пользователем.",
          createdAt: new Date().toISOString(),
        },
      ]);
      return null;
    }

    try {
      const toolResult = await context.callTool(toolCall, context.getAbortSignal());
      context.setMessages([
        ...context.getMessages(),
        {
          role: "user",
          content: context.createToolResultMessage(toolResult),
          createdAt: new Date().toISOString(),
        },
      ]);
      context.renderMessages();

      if (toolResult.isError) {
        return null;
      }

      const apiMessages: ChatMessage[] = context.getMessages().map(({ role, content }) => ({ role, content }));
      const result = await context.requestFollowUp(apiMessages, context.getAbortSignal());
      context.queueExchangeLog(result.exchangeLog);

      const usage = result.usage;
      let completedMessages = context.getMessages();

      if (usage) {
        context.addTokenUsageToTotal(usage);
        completedMessages = context.applyPromptTokenUsageToLastMessage(context.getMessages(), usage);
      }

      context.setMessages([
        ...completedMessages,
        {
          role: "assistant",
          content: result.content,
          createdAt: new Date().toISOString(),
          ...(usage ? { tokenUsage: context.createCompletionTokenUsage(usage) } : {}),
        },
      ]);
      currentAssistantContent = result.content;
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        throw error;
      }

      context.setMessages([
        ...context.getMessages(),
        {
          role: "assistant",
          content: error instanceof Error ? `MCP tool call failed: ${error.message}` : "MCP tool call failed.",
          createdAt: new Date().toISOString(),
        },
      ]);
      return null;
    }
  }

  context.setMessages([
    ...context.getMessages(),
    {
      role: "assistant",
      content: "MCP tool call остановлен: достигнут лимит последовательных вызовов.",
      createdAt: new Date().toISOString(),
    },
  ]);
  return null;
}
