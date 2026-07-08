from __future__ import annotations

import json
import re
from dataclasses import dataclass
from pathlib import Path

from indexer.core import TOKEN_RE, cosine_score, create_embedding_model_from_stats, load_index


STOP_WORDS = {
    "a",
    "an",
    "and",
    "are",
    "as",
    "at",
    "be",
    "by",
    "for",
    "from",
    "how",
    "i",
    "in",
    "is",
    "it",
    "of",
    "on",
    "or",
    "the",
    "to",
    "what",
    "when",
    "where",
    "why",
    "with",
    "а",
    "без",
    "бы",
    "в",
    "во",
    "где",
    "для",
    "до",
    "если",
    "же",
    "и",
    "из",
    "или",
    "как",
    "к",
    "ко",
    "ли",
    "на",
    "над",
    "не",
    "но",
    "о",
    "об",
    "от",
    "по",
    "под",
    "при",
    "про",
    "с",
    "со",
    "то",
    "у",
    "что",
    "это",
    "я",
}


@dataclass(frozen=True)
class RetrievedChunk:
    score: float
    vector_score: float
    rerank_score: float
    keyword_score: float
    chunk_id: str
    source: str
    title: str
    section: str
    heading_path: list[str]
    quotes: list[str]
    text: str


@dataclass(frozen=True)
class RetrievalInfo:
    original_query: str
    search_query: str
    query_rewrite: str
    rerank: bool
    min_score: float
    top_k_before: int
    top_k_after: int
    candidates_count: int
    filtered_count: int
    returned_count: int
    best_score: float
    is_context_sufficient: bool
    insufficient_reason: str


@dataclass(frozen=True)
class RagSearchResult:
    sources: list[RetrievedChunk]
    retrieval: RetrievalInfo


@dataclass(frozen=True)
class ScoredCandidate:
    vector_score: float
    rerank_score: float
    keyword_score: float
    chunk_index: int


def retrieve_chunks(index_dir: Path, question: str, top_k: int) -> list[RetrievedChunk]:
    result = retrieve_rag_context(
        index_dir=index_dir,
        question=question,
        top_k_before=top_k,
        top_k_after=top_k,
        min_score=0.0,
        query_rewrite="none",
        rerank=False,
    )
    return result.sources


def retrieve_rag_context(
    index_dir: Path,
    question: str,
    top_k_before: int,
    top_k_after: int,
    min_score: float,
    query_rewrite: str,
    rerank: bool,
) -> RagSearchResult:
    chunks, vectors = load_index(index_dir)
    stats = json.loads((index_dir / "stats.json").read_text(encoding="utf-8"))
    model = create_embedding_model_from_stats(stats)
    search_query = rewrite_query(question) if query_rewrite == "heuristic" else question
    query_vector = model.embed(search_query, "query")
    normalized_top_k_before = max(1, top_k_before)
    normalized_top_k_after = max(1, top_k_after)

    scored: list[tuple[float, int]] = []
    for vector_row in vectors:
        scored.append((cosine_score(query_vector, vector_row["vector"]), int(vector_row["id"])))

    candidates = sorted(scored, reverse=True)[:normalized_top_k_before]
    best_score = candidates[0][0] if candidates else 0.0
    filtered_candidates = [(score, chunk_index) for score, chunk_index in candidates if score >= min_score]
    query_tokens = tokenize_query(search_query)
    reranked_candidates = [
        score_candidate(score, chunk_index, chunks[chunk_index], query_tokens, rerank) for score, chunk_index in filtered_candidates
    ]
    reranked_candidates.sort(key=lambda candidate: candidate.rerank_score, reverse=True)

    results: list[RetrievedChunk] = []
    for candidate in reranked_candidates[:normalized_top_k_after]:
        chunk = chunks[candidate.chunk_index]
        heading_path = chunk.get("heading_path")
        text = str(chunk["text"])
        results.append(
            RetrievedChunk(
                score=round(candidate.rerank_score, 4),
                vector_score=round(candidate.vector_score, 4),
                rerank_score=round(candidate.rerank_score, 4),
                keyword_score=round(candidate.keyword_score, 4),
                chunk_id=str(chunk["chunk_id"]),
                source=str(chunk["source"]),
                title=str(chunk["title"]),
                section=str(chunk["section"]),
                heading_path=[str(item) for item in heading_path] if isinstance(heading_path, list) else [],
                quotes=extract_quotes(text, query_tokens),
                text=text,
            )
        )

    has_quotes = any(chunk.quotes for chunk in results)
    is_context_sufficient = bool(results) and has_quotes and best_score >= min_score
    insufficient_reason = ""
    if not candidates:
        insufficient_reason = "no_candidates"
    elif best_score < min_score:
        insufficient_reason = "below_threshold"
    elif not results:
        insufficient_reason = "no_sources_after_filter"
    elif not has_quotes:
        insufficient_reason = "no_quotes"

    return RagSearchResult(
        sources=results,
        retrieval=RetrievalInfo(
            original_query=question,
            search_query=search_query,
            query_rewrite=query_rewrite,
            rerank=rerank,
            min_score=min_score,
            top_k_before=normalized_top_k_before,
            top_k_after=normalized_top_k_after,
            candidates_count=len(candidates),
            filtered_count=len(filtered_candidates),
            returned_count=len(results),
            best_score=round(best_score, 4),
            is_context_sufficient=is_context_sufficient,
            insufficient_reason=insufficient_reason,
        ),
    )


def rewrite_query(question: str, max_terms: int = 24) -> str:
    tokens = tokenize_query(question)
    if len(tokens) < 2:
        return question.strip()
    return " ".join(tokens[:max_terms])


def tokenize_query(text: str) -> list[str]:
    seen: set[str] = set()
    tokens: list[str] = []
    for token in TOKEN_RE.findall(text.lower()):
        if len(token) <= 2 and not any(char.isdigit() for char in token):
            continue
        if token in STOP_WORDS or token in seen:
            continue
        seen.add(token)
        tokens.append(token)
    return tokens


def score_candidate(
    vector_score: float,
    chunk_index: int,
    chunk: dict[str, object],
    query_tokens: list[str],
    rerank: bool,
) -> ScoredCandidate:
    if not rerank or not query_tokens:
        return ScoredCandidate(
            vector_score=round(vector_score, 6),
            rerank_score=round(vector_score, 6),
            keyword_score=0.0,
            chunk_index=chunk_index,
        )

    title_bonus = overlap_bonus(query_tokens, str(chunk.get("title") or ""), 0.12)
    section_bonus = overlap_bonus(query_tokens, str(chunk.get("section") or ""), 0.10)
    heading_bonus = overlap_bonus(query_tokens, " ".join(str(item) for item in chunk.get("heading_path") or []), 0.08)
    text_bonus = overlap_bonus(query_tokens, str(chunk.get("text") or "")[:700], 0.05)
    keyword_score = title_bonus + section_bonus + heading_bonus + text_bonus
    return ScoredCandidate(
        vector_score=round(vector_score, 6),
        rerank_score=round(vector_score + keyword_score, 6),
        keyword_score=round(keyword_score, 6),
        chunk_index=chunk_index,
    )


def overlap_bonus(query_tokens: list[str], text: str, max_bonus: float) -> float:
    if not query_tokens:
        return 0.0
    field_tokens = set(tokenize_query(text))
    if not field_tokens:
        return 0.0
    matched = len(set(query_tokens) & field_tokens)
    return max_bonus * (matched / len(query_tokens))


def extract_quotes(text: str, query_tokens: list[str], max_quotes: int = 2, max_chars: int = 280) -> list[str]:
    stripped = text.strip()
    if not stripped:
        return []

    quotes: list[str] = []
    token_set = set(query_tokens)
    lowered = text.lower()
    matches = [match.span() for match in TOKEN_RE.finditer(lowered) if match.group(0) in token_set]

    for start, end in matches:
        quote = quote_window(text, start, end, max_chars)
        if quote and quote not in quotes:
            quotes.append(quote)
        if len(quotes) >= max_quotes:
            return quotes

    fallback = first_text_fragment(text, max_chars)
    return [fallback] if fallback else []


def quote_window(text: str, start: int, end: int, max_chars: int) -> str:
    left = max(0, start - max_chars // 3)
    right = min(len(text), left + max_chars)
    if end > right:
        right = min(len(text), end + max_chars // 3)
        left = max(0, right - max_chars)

    left = move_to_word_boundary(text, left, 1)
    right = move_to_word_boundary(text, right, -1)
    return text[left:right].strip()


def first_text_fragment(text: str, max_chars: int) -> str:
    for paragraph in re.split(r"\n\s*\n", text):
        fragment = paragraph.strip()
        if not fragment:
            continue
        if len(fragment) <= max_chars:
            return fragment
        return fragment[: move_to_word_boundary(fragment, max_chars, -1)].strip()
    return ""


def move_to_word_boundary(text: str, index: int, direction: int) -> int:
    index = max(0, min(len(text), index))
    while 0 < index < len(text) and not text[index - 1].isspace() and not text[index].isspace():
        index += direction
    return max(0, min(len(text), index))
