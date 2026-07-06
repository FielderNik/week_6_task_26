import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { getServerAuthHeader } from "./mcpConfig.mjs";

function createClient(server) {
  const transport = new StreamableHTTPClientTransport(new URL(server.url), {
    requestInit: {
      headers: {
        ...getServerAuthHeader(server)
      }
    }
  });
  const client = new Client({
    name: "chat-template-bridge",
    version: "0.1.0"
  });

  return { client, transport };
}

async function withClient(server, callback) {
  const { client, transport } = createClient(server);

  try {
    await client.connect(transport, { timeout: server.timeoutMs });
    return await callback(client);
  } finally {
    await transport.close().catch(() => undefined);
  }
}

function isToolAllowed(server, toolName) {
  return server.allowedTools.length === 0 || server.allowedTools.includes(toolName);
}

export async function listServerTools(server) {
  if (!server.enabled) {
    return [];
  }

  return withClient(server, async (client) => {
    const result = await client.listTools({}, { timeout: server.timeoutMs });

    return result.tools
      .filter((tool) => isToolAllowed(server, tool.name))
      .map((tool) => ({
        serverId: server.id,
        name: tool.name,
        title: tool.title,
        description: tool.description || "",
        inputSchema: tool.inputSchema || {},
        outputSchema: tool.outputSchema,
        annotations: tool.annotations
      }));
  });
}

export async function callServerTool(server, toolName, args) {
  if (!server.enabled) {
    throw new Error(`MCP server "${server.id}" is disabled.`);
  }

  if (!isToolAllowed(server, toolName)) {
    throw new Error(`MCP tool "${toolName}" is not allowed for server "${server.id}".`);
  }

  return withClient(server, (client) =>
    client.callTool(
      {
        name: toolName,
        arguments: args || {}
      },
      undefined,
      { timeout: server.timeoutMs }
    )
  );
}
