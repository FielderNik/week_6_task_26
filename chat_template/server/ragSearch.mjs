import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

export function toPublicRagConfig(config) {
  return {
    enabled: config.ragEnabled,
    indexDir: config.ragIndexDir,
    topK: config.ragTopK,
    topKBefore: config.ragTopKBefore,
    topKAfter: config.ragTopKAfter,
    minScore: config.ragMinScore,
    queryRewrite: config.ragQueryRewrite,
    rerank: config.ragRerank,
    maxSourceChars: config.ragMaxSourceChars
  };
}

export async function searchRag(config, query, options = {}) {
  if (!config.ragEnabled) {
    throw new Error("RAG search is disabled. Set RAG_INDEX_DIR to enable it.");
  }

  const indexDir = resolve(process.cwd(), config.ragIndexDir);
  const scriptPath = resolve(process.cwd(), config.ragSearchScript);
  const pythonCommand = config.ragPython.includes("/") ? resolve(process.cwd(), config.ragPython) : config.ragPython;

  if (!existsSync(indexDir)) {
    throw new Error(`RAG index directory was not found: ${indexDir}`);
  }

  if (!existsSync(scriptPath)) {
    throw new Error(`RAG search script was not found: ${scriptPath}`);
  }

  const topKAfter = normalizeNumber(options.topKAfter || options.topK, config.ragTopKAfter);
  const topKBefore = normalizeNumber(options.topKBefore, config.ragTopKBefore);
  const minScore = normalizeNumber(options.minScore, config.ragMinScore, true);
  const queryRewrite =
    options.queryRewrite === "none" || options.queryRewrite === "heuristic" ? options.queryRewrite : config.ragQueryRewrite;
  const rerank = options.rerank === undefined ? config.ragRerank : Boolean(options.rerank);
  const maxSourceChars = normalizeNumber(options.maxSourceChars, config.ragMaxSourceChars);
  const args = [
    scriptPath,
    "--index-dir",
    indexDir,
    "--query",
    query,
    "--top-k-before",
    String(topKBefore),
    "--top-k-after",
    String(topKAfter),
    "--min-score",
    String(minScore),
    "--query-rewrite",
    queryRewrite,
    "--max-source-chars",
    String(maxSourceChars)
  ];

  if (rerank) {
    args.push("--rerank");
  }

  return runPythonJson(pythonCommand, args, config.ragTimeoutMs);
}

function normalizeNumber(value, fallback, allowZero = false) {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) && (allowZero ? numberValue >= 0 : numberValue > 0) ? numberValue : fallback;
}

function runPythonJson(command, args, timeoutMs) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, {
      cwd: process.cwd(),
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timeout = setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      child.kill("SIGTERM");
      reject(new Error("RAG search timed out."));
    }, timeoutMs);

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeout);
      reject(error);
    });
    child.on("close", (code) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeout);

      if (code !== 0) {
        reject(new Error(stderr.trim() || `RAG search exited with code ${code}.`));
        return;
      }

      try {
        resolvePromise(JSON.parse(stdout));
      } catch (error) {
        reject(new Error(`RAG search returned invalid JSON: ${error instanceof Error ? error.message : String(error)}`));
      }
    });
  });
}
