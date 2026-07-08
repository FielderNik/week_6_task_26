#!/usr/bin/env python3
import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from indexer.rag import retrieve_rag_context


def main() -> None:
    parser = argparse.ArgumentParser(description="Return local RAG chunks as JSON")
    parser.add_argument("--index-dir", required=True)
    parser.add_argument("--query", required=True)
    parser.add_argument("--top-k", type=int, default=5, help="Legacy alias for final top-K")
    parser.add_argument("--top-k-before", type=int, help="Number of candidates to retrieve before filtering/rerank")
    parser.add_argument("--top-k-after", type=int, help="Number of final chunks after filtering/rerank")
    parser.add_argument("--min-score", type=float, default=0.0, help="Minimum vector similarity for relevance filtering")
    parser.add_argument("--query-rewrite", choices=["none", "heuristic"], default="none")
    parser.add_argument("--rerank", action="store_true", help="Enable local keyword-based reranking")
    parser.add_argument("--max-source-chars", type=int, default=2200)
    args = parser.parse_args()

    top_k_after = args.top_k_after or args.top_k
    top_k_before = args.top_k_before or top_k_after
    result = retrieve_rag_context(
        index_dir=Path(args.index_dir),
        question=args.query,
        top_k_before=top_k_before,
        top_k_after=top_k_after,
        min_score=args.min_score,
        query_rewrite=args.query_rewrite,
        rerank=args.rerank,
    )
    print(
        json.dumps(
            {
                "retrieval": {
                    "original_query": result.retrieval.original_query,
                    "search_query": result.retrieval.search_query,
                    "query_rewrite": result.retrieval.query_rewrite,
                    "rerank": result.retrieval.rerank,
                    "min_score": result.retrieval.min_score,
                    "top_k_before": result.retrieval.top_k_before,
                    "top_k_after": result.retrieval.top_k_after,
                    "candidates_count": result.retrieval.candidates_count,
                    "filtered_count": result.retrieval.filtered_count,
                    "returned_count": result.retrieval.returned_count,
                    "best_score": result.retrieval.best_score,
                    "is_context_sufficient": result.retrieval.is_context_sufficient,
                    "insufficient_reason": result.retrieval.insufficient_reason,
                },
                "sources": [
                    {
                        "score": chunk.score,
                        "vector_score": chunk.vector_score,
                        "rerank_score": chunk.rerank_score,
                        "keyword_score": chunk.keyword_score,
                        "chunk_id": chunk.chunk_id,
                        "source": chunk.source,
                        "title": chunk.title,
                        "section": chunk.section,
                        "heading_path": chunk.heading_path,
                        "quotes": chunk.quotes,
                        "text": chunk.text[: args.max_source_chars],
                    }
                    for chunk in result.sources
                ]
            },
            ensure_ascii=False,
        )
    )


if __name__ == "__main__":
    main()
