import type { RagQueryRewriteMode, RagSearchSettings } from "./types";
import { createRagTaskMemoryBlock } from "./ragTaskMemory";
import type { RagTaskMemory } from "./types";

export type RagSource = {
  score: number;
  vector_score?: number;
  rerank_score?: number;
  keyword_score?: number;
  chunk_id: string;
  source: string;
  title: string;
  section: string;
  heading_path?: string[];
  quotes?: string[];
  text: string;
};

export type RagSearchResult = {
  retrieval?: {
    original_query: string;
    search_query: string;
    query_rewrite: string;
    rerank: boolean;
    min_score: number;
    top_k_before: number;
    top_k_after: number;
    candidates_count: number;
    filtered_count: number;
    returned_count: number;
    best_score?: number;
    is_context_sufficient?: boolean;
    insufficient_reason?: string;
  };
  sources: RagSource[];
};

export type RagSearchOptions = Partial<RagSearchSettings> & {
  topKBefore?: number;
  topKAfter?: number;
  minScore?: number;
  queryRewrite?: RagQueryRewriteMode;
  rerank?: boolean;
};

type RagBridgeErrorResponse = {
  error?: {
    code?: string;
    message?: string;
  };
};

export function isRagBridgeConfigured() {
  return getBridgeBaseUrl() !== "";
}

export async function fetchRagContext(
  query: string,
  options: RagSearchOptions = {},
  signal?: AbortSignal,
): Promise<RagSearchResult> {
  const baseUrl = getBridgeBaseUrl();

  if (!baseUrl) {
    throw new Error("RAG требует VITE_MCP_BRIDGE_URL и запущенный backend bridge.");
  }

  const response = await fetch(`${baseUrl}/api/rag/search`, {
    method: "POST",
    signal,
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query, ...options }),
  });
  const data = (await response.json().catch(() => ({}))) as RagSearchResult & RagBridgeErrorResponse;

  if (!response.ok) {
    throw new Error(data.error?.message || `RAG bridge вернул ${response.status}`);
  }

  return {
    retrieval: data.retrieval,
    sources: Array.isArray(data.sources) ? data.sources : [],
  };
}

export function createRagPrompt(
  question: string,
  sources: RagSource[],
  retrieval?: RagSearchResult["retrieval"],
  taskMemory?: RagTaskMemory,
) {
  const context = sources.length > 0 ? sources.map(formatSourceBlock).join("\n\n---\n\n") : "Контекст не найден.";
  const isContextSufficient = retrieval ? retrieval.is_context_sufficient === true : sources.length > 0;
  const taskMemoryBlock = taskMemory ? createRagTaskMemoryBlock(taskMemory) : "";
  const retrievalInfo = retrieval
    ? [
        `search_query: ${retrieval.search_query}`,
        `retrieved_before_filter: ${retrieval.candidates_count}`,
        `retrieved_after_filter: ${retrieval.filtered_count}`,
        `best_score: ${retrieval.best_score ?? "unknown"}`,
        `min_score: ${retrieval.min_score}`,
        `is_context_sufficient: ${retrieval.is_context_sufficient === true}`,
        retrieval.insufficient_reason ? `insufficient_reason: ${retrieval.insufficient_reason}` : "",
      ].filter(Boolean).join("\n")
    : "";

  if (!isContextSufficient) {
    return [
      "Ответь строго в формате ниже.",
      "Контекст ниже порога релевантности или релевантные источники не найдены.",
      "Не отвечай по памяти и не используй догадки.",
      taskMemoryBlock ? "\n" + taskMemoryBlock : "",
      retrievalInfo ? "\nПараметры поиска:\n" + retrievalInfo : "",
      "",
      "Ответ:",
      "Не знаю. В найденном контексте недостаточно релевантной информации. Уточните вопрос.",
      "",
      "Источники:",
      "Нет релевантных источников выше порога.",
      "",
      "Цитаты:",
      "Нет цитат из релевантного контекста.",
      "",
      `Вопрос: ${question}`,
    ].join("\n");
  }

  return [
    "Ответь на вопрос пользователя только на основе приведенного контекста.",
    "Каждый факт в ответе должен подтверждаться цитатой из поля quotes.",
    "Если цитаты не подтверждают ответ, скажи: \"Не знаю. В найденном контексте недостаточно релевантной информации. Уточните вопрос.\"",
    "Не добавляй источники, которых нет в контексте.",
    taskMemoryBlock,
    "Верни ответ строго в формате:",
    "Ответ:",
    "...",
    "",
    "Источники:",
    "- source: ...; section: ...; chunk_id: ...",
    "",
    "Цитаты:",
    "- \"...\"",
    retrievalInfo ? "\nПараметры поиска:\n" + retrievalInfo : "",
    "",
    "Контекст:",
    context,
    "",
    `Вопрос: ${question}`,
  ].join("\n");
}

function formatSourceBlock(source: RagSource, index: number) {
  return [
    `[${index + 1}]`,
    `source: ${source.source}`,
    `title: ${source.title}`,
    `section: ${source.section}`,
    `chunk_id: ${source.chunk_id}`,
    `score: ${source.score}`,
    source.vector_score === undefined ? "" : `vector_score: ${source.vector_score}`,
    source.keyword_score === undefined ? "" : `keyword_score: ${source.keyword_score}`,
    "quotes:",
    ...(source.quotes || []).map((quote) => `- "${formatQuote(quote)}"`),
    "text:",
    source.text.trim(),
  ].filter(Boolean).join("\n");
}

function formatQuote(quote: string) {
  return quote.trim().replace(/\s+/g, " ");
}

function getBridgeBaseUrl() {
  return (import.meta.env.VITE_MCP_BRIDGE_URL || "").replace(/\/+$/, "");
}
