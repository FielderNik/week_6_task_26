import type { RagSearchResult } from "./rag";
import type { ChatMessage, RagTaskMemory } from "./types";

export const emptyRagTaskMemory: RagTaskMemory = {
  goal: "",
  clarifiedFacts: [],
  constraints: [],
  terms: [],
  openQuestions: [],
  lastFocus: "",
  updatedAt: "",
};

export function normalizeRagTaskMemory(value: Partial<RagTaskMemory> | null | undefined): RagTaskMemory {
  return {
    goal: normalizeString(value?.goal),
    clarifiedFacts: normalizeStringList(value?.clarifiedFacts),
    constraints: normalizeStringList(value?.constraints),
    terms: normalizeStringList(value?.terms),
    openQuestions: normalizeStringList(value?.openQuestions),
    lastFocus: normalizeString(value?.lastFocus),
    updatedAt: normalizeString(value?.updatedAt),
  };
}

export function hasRagTaskMemoryContent(memory: RagTaskMemory) {
  return Boolean(
    memory.goal.trim() ||
      memory.lastFocus.trim() ||
      memory.clarifiedFacts.length ||
      memory.constraints.length ||
      memory.terms.length ||
      memory.openQuestions.length,
  );
}

export function createRagTaskMemoryBlock(memory: RagTaskMemory) {
  const normalized = normalizeRagTaskMemory(memory);

  if (!hasRagTaskMemoryContent(normalized)) {
    return "";
  }

  return [
    "Память текущей RAG-задачи:",
    `- цель диалога: ${normalized.goal || "не зафиксирована"}`,
    `- уже уточнено пользователем: ${formatList(normalized.clarifiedFacts)}`,
    `- ограничения: ${formatList(normalized.constraints)}`,
    `- термины: ${formatList(normalized.terms)}`,
    `- открытые вопросы: ${formatList(normalized.openQuestions)}`,
    `- текущий фокус: ${normalized.lastFocus || "не зафиксирован"}`,
    "",
    "Правила использования памяти задачи:",
    "- Используй ее только как контекст диалога и список уже принятых уточнений.",
    "- Не считай факты из памяти задачи источниками документации.",
    "- Ответ по документации все равно должен опираться на найденный RAG-контекст и выводить источники.",
  ].join("\n");
}

export function createRagTaskMemoryUpdateMessages(
  previousMemory: RagTaskMemory,
  userMessage: string,
  assistantAnswer: string,
  ragContext?: RagSearchResult,
): ChatMessage[] {
  const retrieval = ragContext?.retrieval;
  const sources = ragContext?.sources || [];
  const sourceSummary = sources
    .slice(0, 5)
    .map((source) => `- source: ${source.source}; section: ${source.section}; chunk_id: ${source.chunk_id}`)
    .join("\n");

  return [
    {
      role: "user",
      content: [
        "Обнови память текущей RAG-задачи после нового обмена.",
        "Верни только JSON-объект без markdown.",
        "Сохраняй цель, уточнения, ограничения и термины, если пользователь их зафиксировал явно или они устойчиво следуют из диалога.",
        "Не добавляй факты из RAG-источников как пользовательские ограничения, если пользователь их не принял.",
        "Не удаляй уже зафиксированную цель или ограничения без явной смены цели пользователем.",
        "",
        "Формат:",
        JSON.stringify(emptyRagTaskMemory, null, 2),
        "",
        "Предыдущая память:",
        JSON.stringify(previousMemory, null, 2),
        "",
        "Новый вопрос пользователя:",
        userMessage,
        "",
        "Ответ ассистента:",
        assistantAnswer,
        "",
        "RAG retrieval:",
        retrieval
          ? JSON.stringify(
              {
                search_query: retrieval.search_query,
                is_context_sufficient: retrieval.is_context_sufficient,
                best_score: retrieval.best_score,
                insufficient_reason: retrieval.insufficient_reason,
              },
              null,
              2,
            )
          : "RAG не использовался.",
        "",
        "Источники:",
        sourceSummary || "Нет источников.",
      ].join("\n"),
    },
  ];
}

export function parseRagTaskMemoryUpdate(content: string, previousMemory: RagTaskMemory): RagTaskMemory {
  const parsed = JSON.parse(extractJsonObject(content)) as Partial<RagTaskMemory>;
  return normalizeRagTaskMemory({
    ...normalizeRagTaskMemory(previousMemory),
    ...parsed,
    updatedAt: new Date().toISOString(),
  });
}

function normalizeString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeStringList(value: unknown) {
  if (!Array.isArray(value)) {
    return [];
  }

  return Array.from(
    new Set(
      value
        .map((item) => (typeof item === "string" ? item.trim() : ""))
        .filter(Boolean)
        .slice(0, 12),
    ),
  );
}

function formatList(items: string[]) {
  return items.length ? items.join("; ") : "нет";
}

function extractJsonObject(content: string) {
  const trimmed = content.trim();

  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    return trimmed;
  }

  const match = trimmed.match(/\{[\s\S]*\}/);

  if (!match) {
    throw new Error("Memory update did not return JSON.");
  }

  return match[0];
}
