import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

function parseEnvValue(rawValue) {
  const value = rawValue.trim();
  const quote = value[0];

  if ((quote === "\"" || quote === "'") && value.at(-1) === quote) {
    return value.slice(1, -1);
  }

  return value;
}

export function loadEnvLocal() {
  const envPath = resolve(process.cwd(), ".env.local");

  if (!existsSync(envPath)) {
    return;
  }

  const content = readFileSync(envPath, "utf8");

  for (const line of content.split(/\r?\n/)) {
    const trimmedLine = line.trim();

    if (!trimmedLine || trimmedLine.startsWith("#")) {
      continue;
    }

    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(trimmedLine);

    if (!match) {
      continue;
    }

    const [, key, rawValue] = match;

    if (process.env[key] === undefined) {
      process.env[key] = parseEnvValue(rawValue);
    }
  }
}

function parseBoolean(value, fallback = false) {
  if (value === undefined) {
    return fallback;
  }

  return value === "1" || value.toLowerCase() === "true";
}

function parseNumber(value, fallback) {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) && numberValue > 0 ? numberValue : fallback;
}

function parseNonNegativeNumber(value, fallback) {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) && numberValue >= 0 ? numberValue : fallback;
}

function toServerConfig(value) {
  if (!value || typeof value !== "object") {
    throw new Error("MCP server config must be an object.");
  }

  const server = {
    id: String(value.id || "").trim(),
    name: String(value.name || value.id || "").trim(),
    url: String(value.url || "").trim(),
    enabled: value.enabled !== false,
    authTokenEnv: value.authTokenEnv ? String(value.authTokenEnv).trim() : "",
    allowedTools: Array.isArray(value.allowedTools)
      ? value.allowedTools.map((toolName) => String(toolName).trim()).filter(Boolean)
      : [],
    timeoutMs: Number(value.timeoutMs || process.env.MCP_TOOL_TIMEOUT_MS || 15000)
  };

  if (!server.id || !server.name || !server.url) {
    throw new Error("MCP server config requires id, name and url.");
  }

  if (!Number.isFinite(server.timeoutMs) || server.timeoutMs < 1000) {
    server.timeoutMs = 15000;
  }

  return server;
}

function readServersFromJson() {
  const rawJson = process.env.MCP_SERVERS_JSON;

  if (rawJson) {
    const parsed = JSON.parse(rawJson);
    const servers = Array.isArray(parsed) ? parsed : parsed.servers;
    return servers.map(toServerConfig);
  }

  const configPath = process.env.MCP_BRIDGE_CONFIG_PATH;

  if (configPath && existsSync(configPath)) {
    const parsed = JSON.parse(readFileSync(configPath, "utf8"));
    const servers = Array.isArray(parsed) ? parsed : parsed.servers;
    return servers.map(toServerConfig);
  }

  return [];
}

function readDefaultYouTrackServer() {
  const url = process.env.MCP_YOUTRACK_URL || process.env.YOUTRACK_MCP_URL;

  if (!url) {
    return [];
  }

  return [
    toServerConfig({
      id: process.env.MCP_YOUTRACK_ID || "youtrack",
      name: process.env.MCP_YOUTRACK_NAME || "YouTrack",
      url,
      authTokenEnv: process.env.MCP_YOUTRACK_TOKEN_ENV || "YOUTRACK_MCP_TOKEN",
      enabled: !parseBoolean(process.env.MCP_YOUTRACK_DISABLED, false),
      allowedTools: (process.env.MCP_YOUTRACK_ALLOWED_TOOLS || "")
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean)
    })
  ];
}

function readDefaultNotesServer() {
  const url = process.env.MCP_NOTES_URL || process.env.NOTES_MCP_URL;

  if (!url) {
    return [];
  }

  return [
    toServerConfig({
      id: process.env.MCP_NOTES_ID || "notes",
      name: process.env.MCP_NOTES_NAME || "Notes",
      url,
      authTokenEnv: process.env.MCP_NOTES_TOKEN_ENV || "NOTES_MCP_TOKEN",
      enabled: !parseBoolean(process.env.MCP_NOTES_DISABLED, false),
      allowedTools: (process.env.MCP_NOTES_ALLOWED_TOOLS || "")
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean)
    })
  ];
}

export function readBridgeConfig() {
  loadEnvLocal();

  const servers = [...readServersFromJson(), ...readDefaultYouTrackServer(), ...readDefaultNotesServer()];
  const ragIndexDir = process.env.RAG_INDEX_DIR || "../indexes/structural";
  const defaultRagPython = existsSync(resolve(process.cwd(), "../.venv/bin/python")) ? "../.venv/bin/python" : "python3";
  const ragEnabled =
    process.env.RAG_ENABLED === undefined
      ? Boolean(ragIndexDir)
      : process.env.RAG_ENABLED === "1" || process.env.RAG_ENABLED.toLowerCase() === "true";
  const ragTopKAfter = parseNumber(process.env.RAG_TOP_K_AFTER || process.env.RAG_TOP_K, 4);
  const ragTopKBefore = parseNumber(process.env.RAG_TOP_K_BEFORE, Math.max(12, ragTopKAfter * 3));
  const ragQueryRewrite = process.env.RAG_QUERY_REWRITE === "none" ? "none" : "heuristic";

  return {
    host: process.env.MCP_BRIDGE_HOST || "127.0.0.1",
    port: Number(process.env.MCP_BRIDGE_PORT || 3001),
    allowedOrigin: process.env.MCP_BRIDGE_ALLOWED_ORIGIN || "http://127.0.0.1:5173",
    bridgeToken: process.env.MCP_BRIDGE_TOKEN || "",
    ragEnabled,
    ragIndexDir,
    ragSearchScript: process.env.RAG_SEARCH_SCRIPT || "../scripts/rag_search.py",
    ragPython: process.env.RAG_PYTHON || defaultRagPython,
    ragTopK: ragTopKAfter,
    ragTopKBefore,
    ragTopKAfter,
    ragMinScore: parseNonNegativeNumber(process.env.RAG_MIN_SCORE, 0.05),
    ragQueryRewrite,
    ragRerank: parseBoolean(process.env.RAG_RERANK, true),
    ragMaxSourceChars: Number(process.env.RAG_MAX_SOURCE_CHARS || 2200),
    ragTimeoutMs: Number(process.env.RAG_TIMEOUT_MS || 15000),
    servers
  };
}

export function toPublicServer(server) {
  return {
    id: server.id,
    name: server.name,
    url: server.url,
    enabled: server.enabled,
    hasAuthToken: Boolean(server.authTokenEnv && process.env[server.authTokenEnv]),
    allowedTools: server.allowedTools
  };
}

export function getServerAuthHeader(server) {
  const token = server.authTokenEnv ? process.env[server.authTokenEnv] : "";
  return token ? { Authorization: `Bearer ${token}` } : {};
}
