export type RemoteMcpServer = {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  hasAuthToken: boolean;
  allowedTools: string[];
};

export type RemoteMcpTool = {
  serverId: string;
  name: string;
  title?: string;
  description: string;
  inputSchema: unknown;
  outputSchema?: unknown;
  annotations?: unknown;
};

export type McpToolCallRequest = {
  serverId: string;
  toolName: string;
  arguments: Record<string, unknown>;
};

export type McpToolCallResult = {
  serverId: string;
  toolName: string;
  isError: boolean;
  content?: Array<{
    type: string;
    text?: string;
    [key: string]: unknown;
  }>;
  structuredContent?: unknown;
  error?: {
    code: string;
    message: string;
  };
};

type McpBridgeErrorResponse = {
  error?: {
    code?: string;
    message?: string;
  };
};

const toolCallMarker = "MCP_TOOL_CALL:";

export function isMcpBridgeConfigured() {
  return getMcpBridgeBaseUrl() !== "";
}

export async function fetchMcpServers(signal?: AbortSignal): Promise<RemoteMcpServer[]> {
  const baseUrl = getMcpBridgeBaseUrl();

  if (!baseUrl) {
    return [];
  }

  const response = await fetch(`${baseUrl}/api/mcp/servers`, { signal });
  const data = (await response.json().catch(() => ({}))) as { servers?: RemoteMcpServer[] } & McpBridgeErrorResponse;

  if (!response.ok) {
    throw createMcpBridgeHttpError(response.status, data);
  }

  return Array.isArray(data.servers) ? data.servers : [];
}

export async function fetchMcpTools(signal?: AbortSignal): Promise<RemoteMcpTool[]> {
  const baseUrl = getMcpBridgeBaseUrl();

  if (!baseUrl) {
    return [];
  }

  const response = await fetch(`${baseUrl}/api/mcp/tools`, { signal });
  const data = (await response.json().catch(() => ({}))) as {
    tools?: RemoteMcpTool[];
    errors?: Array<{ message?: string }>;
  } & McpBridgeErrorResponse;

  if (!response.ok) {
    throw createMcpBridgeHttpError(response.status, data);
  }

  if (!Array.isArray(data.tools)) {
    return [];
  }

  return data.tools;
}

export async function callMcpTool(toolCall: McpToolCallRequest, signal?: AbortSignal): Promise<McpToolCallResult> {
  const baseUrl = getMcpBridgeBaseUrl();

  if (!baseUrl) {
    throw new Error("MCP bridge не настроен.");
  }

  const response = await fetch(`${baseUrl}/api/mcp/tools/call`, {
    method: "POST",
    signal,
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(toolCall),
  });
  const data = (await response.json().catch(() => ({}))) as McpToolCallResult;

  if (!response.ok) {
    throw createMcpBridgeHttpError(response.status, data);
  }

  return data;
}

function createMcpBridgeHttpError(status: number, data: McpBridgeErrorResponse) {
  return new Error(data.error?.message || `MCP bridge вернул ${status}`);
}

export function parseMcpToolCall(content: string): McpToolCallRequest | null {
  const markerIndex = content.indexOf(toolCallMarker);

  if (markerIndex < 0) {
    return null;
  }

  const jsonObject = extractFirstJsonObject(content.slice(markerIndex + toolCallMarker.length));

  if (!jsonObject) {
    return null;
  }

  try {
    const parsed = JSON.parse(jsonObject) as Partial<McpToolCallRequest>;

    if (
      typeof parsed.serverId === "string" &&
      typeof parsed.toolName === "string" &&
      (!parsed.arguments || typeof parsed.arguments === "object")
    ) {
      return {
        serverId: parsed.serverId,
        toolName: parsed.toolName,
        arguments: (parsed.arguments || {}) as Record<string, unknown>,
      };
    }
  } catch {
    return null;
  }

  return null;
}

export function createMcpToolResultMessage(result: McpToolCallResult) {
  return [
    `Результат MCP tool ${result.serverId}/${result.toolName}:`,
    JSON.stringify(
      {
        isError: result.isError,
        content: result.content || [],
        structuredContent: result.structuredContent,
        error: result.error,
      },
      null,
      2,
    ),
  ].join("\n");
}

function extractFirstJsonObject(value: string) {
  const start = value.indexOf("{");

  if (start < 0) {
    return "";
  }

  let depth = 0;
  let isInString = false;
  let isEscaped = false;

  for (let index = start; index < value.length; index += 1) {
    const char = value[index];

    if (isInString) {
      if (isEscaped) {
        isEscaped = false;
      } else if (char === "\\") {
        isEscaped = true;
      } else if (char === "\"") {
        isInString = false;
      }

      continue;
    }

    if (char === "\"") {
      isInString = true;
      continue;
    }

    if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;

      if (depth === 0) {
        return value.slice(start, index + 1);
      }
    }
  }

  return "";
}

function getMcpBridgeBaseUrl() {
  return (import.meta.env.VITE_MCP_BRIDGE_URL || "").replace(/\/+$/, "");
}
