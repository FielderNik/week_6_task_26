#!/usr/bin/env node

import { createServer } from "node:http";
import { callServerTool, listServerTools } from "./mcpClient.mjs";
import { readBridgeConfig, toPublicServer } from "./mcpConfig.mjs";
import { searchRag, toPublicRagConfig } from "./ragSearch.mjs";

const config = readBridgeConfig();

function createCorsHeaders(req) {
  const requestOrigin = req.headers.origin;
  const origin = pickAllowedCorsOrigin(config.allowedOrigin, requestOrigin);

  return {
    ...(origin ? { "Access-Control-Allow-Origin": origin } : {}),
    "Access-Control-Allow-Headers": "authorization,content-type",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    Vary: "Origin"
  };
}

function pickAllowedCorsOrigin(allowedOrigin, requestOrigin) {
  if (typeof requestOrigin !== "string" || !requestOrigin) {
    return "";
  }

  const allowedOrigins = allowedOrigin
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (allowedOrigins.includes("*") || allowedOrigins.includes(requestOrigin) || isLocalDevOrigin(requestOrigin)) {
    return requestOrigin;
  }

  return "";
}

function isLocalDevOrigin(origin) {
  try {
    const url = new URL(origin);
    return url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
  } catch {
    return false;
  }
}

function writeJson(req, res, statusCode, body) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json",
    ...createCorsHeaders(req)
  });
  res.end(JSON.stringify(body));
}

function isAuthorized(req) {
  if (!config.bridgeToken) {
    return true;
  }

  return req.headers.authorization === `Bearer ${config.bridgeToken}`;
}

async function readJsonBody(req) {
  const chunks = [];

  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  if (chunks.length === 0) {
    return {};
  }

  const text = Buffer.concat(chunks).toString("utf8");
  return text ? JSON.parse(text) : {};
}

function findServer(serverId) {
  return config.servers.find((server) => server.id === serverId);
}

function serializeError(error) {
  return {
    code: "MCP_BRIDGE_ERROR",
    message: error instanceof Error ? error.message : String(error)
  };
}

async function handleListTools(req, res) {
  const results = await Promise.allSettled(config.servers.filter((server) => server.enabled).map(listServerTools));
  const tools = results.flatMap((result) => (result.status === "fulfilled" ? result.value : []));
  const errors = results.flatMap((result) => (result.status === "rejected" ? [serializeError(result.reason)] : []));

  writeJson(req, res, 200, { tools, errors });
}

async function handleCallTool(req, res) {
  const body = await readJsonBody(req);
  const serverId = typeof body.serverId === "string" ? body.serverId : "";
  const toolName = typeof body.toolName === "string" ? body.toolName : "";
  const args = body.arguments && typeof body.arguments === "object" ? body.arguments : {};

  if (!serverId || !toolName) {
    writeJson(req, res, 400, {
      isError: true,
      error: {
        code: "INVALID_TOOL_CALL",
        message: "serverId and toolName are required."
      }
    });
    return;
  }

  const server = findServer(serverId);

  if (!server) {
    writeJson(req, res, 404, {
      isError: true,
      error: {
        code: "MCP_SERVER_NOT_FOUND",
        message: `MCP server "${serverId}" was not found.`
      }
    });
    return;
  }

  try {
    const result = await callServerTool(server, toolName, args);

    writeJson(req, res, 200, {
      serverId,
      toolName,
      isError: Boolean(result.isError),
      content: result.content || [],
      structuredContent: result.structuredContent
    });
  } catch (error) {
    writeJson(req, res, 502, {
      serverId,
      toolName,
      isError: true,
      error: serializeError(error)
    });
  }
}

async function handleRagSearch(req, res) {
  const body = await readJsonBody(req);
  const query = typeof body.query === "string" ? body.query.trim() : "";

  if (!query) {
    writeJson(req, res, 400, {
      error: {
        code: "INVALID_RAG_QUERY",
        message: "query is required."
      }
    });
    return;
  }

  try {
    const result = await searchRag(config, query, {
      topK: body.topK,
      topKBefore: body.topKBefore,
      topKAfter: body.topKAfter,
      minScore: body.minScore,
      queryRewrite: body.queryRewrite,
      rerank: body.rerank,
      maxSourceChars: body.maxSourceChars
    });
    writeJson(req, res, 200, result);
  } catch (error) {
    writeJson(req, res, 502, {
      error: serializeError(error)
    });
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

  if (req.method === "OPTIONS") {
    res.writeHead(204, createCorsHeaders(req));
    res.end();
    return;
  }

  if (!isAuthorized(req)) {
    writeJson(req, res, 401, {
      error: {
        code: "UNAUTHORIZED",
        message: "Unauthorized."
      }
    });
    return;
  }

  try {
    if (req.method === "GET" && url.pathname === "/api/mcp/servers") {
      writeJson(req, res, 200, { servers: config.servers.map(toPublicServer) });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/mcp/tools") {
      await handleListTools(req, res);
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/mcp/tools/call") {
      await handleCallTool(req, res);
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/rag/config") {
      writeJson(req, res, 200, toPublicRagConfig(config));
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/rag/search") {
      await handleRagSearch(req, res);
      return;
    }

    if (req.method === "GET" && url.pathname === "/health") {
      writeJson(req, res, 200, { status: "ok", service: "chat-template-mcp-bridge" });
      return;
    }

    writeJson(req, res, 404, {
      error: {
        code: "NOT_FOUND",
        message: "Not found."
      }
    });
  } catch (error) {
    console.error("Bridge request failed:", error);
    writeJson(req, res, 500, {
      error: serializeError(error)
    });
  }
});

server.listen(config.port, config.host, () => {
  console.log(`MCP bridge listening on http://${config.host}:${config.port}`);

  if (config.servers.length === 0) {
    console.warn("No remote MCP servers configured. Set MCP_YOUTRACK_URL, MCP_NOTES_URL or MCP_SERVERS_JSON.");
  }

  if (config.ragEnabled) {
    console.log(`RAG search enabled with index ${config.ragIndexDir}`);
  }
});

process.on("SIGINT", () => {
  server.close(() => process.exit(0));
});
