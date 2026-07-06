import { escapeHtml } from "./html";
import { renderMarkdown } from "./markdown";
import { parseMcpToolCall } from "./mcp";
import type { UiChatMessage } from "./types";

export function renderMessageContent(message: UiChatMessage) {
  if (isServiceMessage(message)) {
    return renderServiceMessageContent(message);
  }

  if (message.role !== "assistant") {
    return `<p>${escapeHtml(message.content)}</p>`;
  }

  return renderMarkdown(message.content);
}

export function isMcpToolResultUiMessage(message: UiChatMessage) {
  return message.role === "user" && message.content.startsWith("Результат MCP tool ");
}

export function isAiMcpToolCallMessage(message: UiChatMessage) {
  return message.role === "assistant" && message.content.trim().startsWith("MCP_TOOL_CALL:");
}

export function isServiceMessage(message: UiChatMessage) {
  return isMcpToolResultUiMessage(message) || isAiMcpToolCallMessage(message);
}

export function getMessageClassName(message: UiChatMessage) {
  return `${isMcpToolResultUiMessage(message) ? "mcp" : message.role}${isServiceMessage(message) ? " service" : ""}`;
}

export function getMessageAuthorLabel(message: UiChatMessage) {
  if (isMcpToolResultUiMessage(message)) {
    return "MCP";
  }

  return message.role === "user" ? "Вы" : "AI";
}

function renderServiceMessageContent(message: UiChatMessage) {
  return `
    <details class="service-message-details">
      <summary>
        <span>${escapeHtml(getServiceMessageTitle(message))}</span>
      </summary>
      <pre><code>${escapeHtml(message.content)}</code></pre>
    </details>
  `;
}

function getServiceMessageTitle(message: UiChatMessage) {
  if (isAiMcpToolCallMessage(message)) {
    const toolCall = parseMcpToolCall(message.content);
    const toolName = toolCall ? `${toolCall.serverId}/${toolCall.toolName}` : "MCP tool";
    return `AI запросил вызов ${toolName}`;
  }

  const match = /^Результат MCP tool ([^/]+)\/([^:]+):/.exec(message.content);
  const toolName = match ? `${match[1]}/${match[2]}` : "MCP tool";
  const status = message.content.includes('"isError": true') ? "ошибка" : "готово";
  return `Результат ${toolName}: ${status}`;
}
