#!/usr/bin/env python3
import argparse
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from indexer.rag import retrieve_rag_context


def main() -> None:
    parser = argparse.ArgumentParser(description="Validate Day 24 RAG sources, quotes, and weak-context mode")
    parser.add_argument("--index-dir", required=True)
    parser.add_argument("--questions", required=True, help="Private .md or .jsonl file with evaluation questions")
    parser.add_argument("--top-k-before", type=int, default=20)
    parser.add_argument("--top-k-after", type=int, default=5)
    parser.add_argument("--min-score", type=float, default=0.05)
    parser.add_argument("--query-rewrite", choices=["none", "heuristic"], default="none")
    parser.add_argument("--rerank", action="store_true")
    parser.add_argument("--expected-count", type=int, default=10)
    parser.add_argument("--report-path", default="reports/private/day24_rag_evaluation.md")
    args = parser.parse_args()

    questions = load_questions(Path(args.questions))
    rows = []
    failures = []

    for number, question in enumerate(questions, start=1):
        result = retrieve_rag_context(
            index_dir=Path(args.index_dir),
            question=question,
            top_k_before=args.top_k_before,
            top_k_after=args.top_k_after,
            min_score=args.min_score,
            query_rewrite=args.query_rewrite,
            rerank=args.rerank,
        )
        quote_checks = [
            quote in chunk.text
            for chunk in result.sources
            for quote in chunk.quotes
        ]
        has_sources = len(result.sources) > 0
        has_quotes = any(chunk.quotes for chunk in result.sources)
        quotes_match_chunks = all(quote_checks) if quote_checks else not has_quotes
        is_unknown_mode = not result.retrieval.is_context_sufficient

        if result.retrieval.is_context_sufficient and not has_sources:
            failures.append(f"Q{number}: sufficient context without sources")
        if result.retrieval.is_context_sufficient and not has_quotes:
            failures.append(f"Q{number}: sufficient context without quotes")
        if not quotes_match_chunks:
            failures.append(f"Q{number}: at least one quote is not an exact chunk fragment")

        rows.append(
            {
                "number": number,
                "question": question,
                "has_sources": has_sources,
                "has_quotes": has_quotes,
                "quotes_match_chunks": quotes_match_chunks,
                "is_unknown_mode": is_unknown_mode,
                "retrieval": result.retrieval,
                "sources": result.sources,
            }
        )

    if args.expected_count > 0 and len(questions) != args.expected_count:
        failures.append(f"Expected {args.expected_count} questions, got {len(questions)}")

    write_report(Path(args.report_path), rows, failures)
    print(
        json.dumps(
            {
                "questions": len(questions),
                "failures": failures,
                "report_path": args.report_path,
            },
            ensure_ascii=False,
            indent=2,
        )
    )

    if failures:
        raise SystemExit(1)


def load_questions(path: Path) -> list[str]:
    if path.suffix == ".jsonl":
        return load_jsonl_questions(path)
    return load_markdown_questions(path)


def load_jsonl_questions(path: Path) -> list[str]:
    questions: list[str] = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        row = json.loads(line)
        question = str(row.get("question") or "").strip()
        if question:
            questions.append(question)
    return questions


def load_markdown_questions(path: Path) -> list[str]:
    questions: list[str] = []
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        line = re.sub(r"^[-*]\s+", "", line)
        line = re.sub(r"^\d+[\).]\s+", "", line)
        line = re.sub(r"^(Вопрос|Question)\s*:\s*", "", line, flags=re.IGNORECASE)
        if line:
            questions.append(line)
    return questions


def write_report(path: Path, rows: list[dict[str, object]], failures: list[str]) -> None:
    lines = [
        "# Day 24 RAG Evaluation",
        "",
        "This file is private and may contain local questions, sources, and quotes.",
        "Manual check: mark whether the answer meaning is supported by the quotes after reviewing the model response.",
        "",
        "| # | Sources | Quotes | Quotes Match Chunks | Unknown Mode | Meaning Supported |",
        "| ---: | --- | --- | --- | --- | --- |",
    ]

    for row in rows:
        lines.append(
            "| {number} | {sources} | {quotes} | {match} | {unknown} | manual |".format(
                number=row["number"],
                sources=yes_no(bool(row["has_sources"])),
                quotes=yes_no(bool(row["has_quotes"])),
                match=yes_no(bool(row["quotes_match_chunks"])),
                unknown=yes_no(bool(row["is_unknown_mode"])),
            )
        )

    lines.extend(["", "## Details", ""])

    for row in rows:
        retrieval = row["retrieval"]
        assert not isinstance(retrieval, dict)
        lines.extend(
            [
                f"### Q{row['number']}",
                "",
                f"Question: {row['question']}",
                "",
                f"Best score: {retrieval.best_score}",
                f"Context sufficient: {yes_no(retrieval.is_context_sufficient)}",
                f"Insufficient reason: {retrieval.insufficient_reason or 'none'}",
                "",
                "Sources and quotes:",
            ]
        )
        for chunk in row["sources"]:
            lines.append(f"- source: {chunk.source}; section: {chunk.section}; chunk_id: {chunk.chunk_id}")
            for quote in chunk.quotes:
                lines.append(f"  quote: {quote}")
        lines.append("")

    if failures:
        lines.extend(["## Failures", ""])
        lines.extend(f"- {failure}" for failure in failures)

    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(lines), encoding="utf-8")


def yes_no(value: bool) -> str:
    return "yes" if value else "no"


if __name__ == "__main__":
    main()
