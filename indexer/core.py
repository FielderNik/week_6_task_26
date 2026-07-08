from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import re
import statistics
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable, Literal


HEADING_RE = re.compile(r"^(#{1,6})\s+(.+?)\s*$")
TOKEN_RE = re.compile(r"[A-Za-zА-Яа-яЁё0-9_]+", re.UNICODE)


@dataclass(frozen=True)
class Document:
    source: str
    text: str


@dataclass(frozen=True)
class Chunk:
    chunk_id: str
    strategy: str
    source: str
    title: str
    section: str
    heading_path: list[str]
    chunk_index: int
    chunk_count: int
    char_start: int
    char_end: int
    text: str
    content_hash: str


def load_markdown_documents(input_dir: Path) -> list[Document]:
    documents: list[Document] = []
    root = input_dir.resolve()

    for current_root, _, filenames in os.walk(root, followlinks=True):
        for filename in sorted(filenames):
            if not filename.endswith(".md"):
                continue
            path = Path(current_root) / filename
            text = path.read_text(encoding="utf-8", errors="replace")
            relative = path.relative_to(root).as_posix()
            if text.strip():
                documents.append(Document(source=relative, text=text))

    documents.sort(key=lambda doc: doc.source)
    return documents


def slugify(value: str, fallback: str = "chunk") -> str:
    value = value.lower()
    value = re.sub(r"[^a-z0-9а-яё]+", "-", value, flags=re.IGNORECASE)
    value = value.strip("-")
    return value[:80] or fallback


def strip_markdown_markup(value: str) -> str:
    value = re.sub(r"`([^`]+)`", r"\1", value)
    value = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", value)
    value = re.sub(r"[*_~]+", "", value)
    return value.strip()


def first_h1(text: str, fallback: str) -> str:
    for line in text.splitlines():
        match = HEADING_RE.match(line)
        if match and len(match.group(1)) == 1:
            return strip_markdown_markup(match.group(2))
    return fallback


def content_hash(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]


def make_contextual_text(title: str, section: str, text: str) -> str:
    header = f"Document: {title}\nSection: {section or title}\n\n"
    return header + text.strip()


def split_text_fixed(
    text: str,
    max_chars: int,
    overlap_chars: int,
) -> list[tuple[int, int, str]]:
    if max_chars <= 0:
        raise ValueError("max_chars must be positive")
    if overlap_chars < 0 or overlap_chars >= max_chars:
        raise ValueError("overlap_chars must be >= 0 and smaller than max_chars")

    chunks: list[tuple[int, int, str]] = []
    start = 0
    text_length = len(text)

    while start < text_length:
        target_end = min(start + max_chars, text_length)
        end = target_end

        if target_end < text_length:
            paragraph_break = text.rfind("\n\n", start + max_chars // 2, target_end)
            sentence_break = max(
                text.rfind(". ", start + max_chars // 2, target_end),
                text.rfind("! ", start + max_chars // 2, target_end),
                text.rfind("? ", start + max_chars // 2, target_end),
            )
            if paragraph_break != -1:
                end = paragraph_break + 2
            elif sentence_break != -1:
                end = sentence_break + 2

        chunk_text = text[start:end].strip()
        if chunk_text:
            chunks.append((start, end, chunk_text))

        if end >= text_length:
            break
        start = max(0, end - overlap_chars)

    return chunks


def split_long_section(
    text: str,
    base_start: int,
    max_chars: int,
    overlap_chars: int,
) -> list[tuple[int, int, str]]:
    paragraphs = list(re.finditer(r".+?(?:\n\s*\n|$)", text, flags=re.DOTALL))
    chunks: list[tuple[int, int, str]] = []
    current_parts: list[str] = []
    current_start = 0
    current_end = 0

    def flush() -> None:
        nonlocal current_parts, current_start, current_end
        joined = "".join(current_parts).strip()
        if joined:
            chunks.append((base_start + current_start, base_start + current_end, joined))
        current_parts = []
        current_start = current_end

    for paragraph in paragraphs:
        part = paragraph.group(0)
        if not part.strip():
            continue
        if len(part) > max_chars:
            if current_parts:
                flush()
            for local_start, local_end, chunk_text in split_text_fixed(part, max_chars, overlap_chars):
                chunks.append(
                    (
                        base_start + paragraph.start() + local_start,
                        base_start + paragraph.start() + local_end,
                        chunk_text,
                    )
                )
            current_start = paragraph.end()
            current_end = paragraph.end()
            continue

        projected_size = len("".join(current_parts)) + len(part)
        if current_parts and projected_size > max_chars:
            flush()
            if overlap_chars > 0 and chunks:
                previous_tail = chunks[-1][2][-overlap_chars:]
                current_parts = [previous_tail, "\n\n"]
                current_start = max(0, paragraph.start() - overlap_chars)

        if not current_parts:
            current_start = paragraph.start()
        current_parts.append(part)
        current_end = paragraph.end()

    if current_parts:
        flush()

    return chunks


def fixed_chunks(
    documents: list[Document],
    max_chars: int,
    overlap_chars: int,
) -> list[Chunk]:
    chunks: list[Chunk] = []

    for doc in documents:
        title = first_h1(doc.text, Path(doc.source).stem)
        raw_parts = split_text_fixed(doc.text, max_chars, overlap_chars)
        for index, (start, end, text) in enumerate(raw_parts, start=1):
            chunk_text = make_contextual_text(title, title, text)
            source_slug = slugify(doc.source)
            chunk_id = f"fixed_{source_slug}_{index:04d}"
            chunks.append(
                Chunk(
                    chunk_id=chunk_id,
                    strategy="fixed",
                    source=doc.source,
                    title=title,
                    section=title,
                    heading_path=[title],
                    chunk_index=index,
                    chunk_count=len(raw_parts),
                    char_start=start,
                    char_end=end,
                    text=chunk_text,
                    content_hash=content_hash(chunk_text),
                )
            )

    return chunks


@dataclass(frozen=True)
class Section:
    title: str
    section: str
    heading_path: list[str]
    start: int
    end: int
    text: str


def markdown_sections(doc: Document) -> list[Section]:
    headings: list[tuple[int, int, str]] = []
    for match in HEADING_RE.finditer(doc.text, re.MULTILINE):
        level = len(match.group(1))
        heading = strip_markdown_markup(match.group(2))
        headings.append((match.start(), level, heading))

    title = first_h1(doc.text, Path(doc.source).stem)
    if not headings:
        return [Section(title, title, [title], 0, len(doc.text), doc.text)]

    sections: list[Section] = []
    stack: list[tuple[int, str]] = []

    for i, (start, level, heading) in enumerate(headings):
        end = headings[i + 1][0] if i + 1 < len(headings) else len(doc.text)
        while stack and stack[-1][0] >= level:
            stack.pop()
        stack.append((level, heading))

        if level == 1 and start == headings[0][0]:
            section_path = [heading]
        else:
            path = [item[1] for item in stack]
            if path and path[0] != title:
                path = [title] + path
            section_path = path

        section_name = " / ".join(section_path[1:] or section_path)
        section_text = doc.text[start:end].strip()
        if section_text:
            sections.append(
                Section(
                    title=title,
                    section=section_name,
                    heading_path=section_path,
                    start=start,
                    end=end,
                    text=section_text,
                )
            )

    return sections


def structural_chunks(
    documents: list[Document],
    max_chars: int,
    overlap_chars: int,
) -> list[Chunk]:
    chunks: list[Chunk] = []

    for doc in documents:
        sections = markdown_sections(doc)
        per_doc_parts: list[tuple[Section, int, int, str]] = []
        for section in sections:
            if len(section.text) <= max_chars:
                per_doc_parts.append((section, section.start, section.end, section.text))
            else:
                for start, end, text in split_long_section(
                    section.text,
                    section.start,
                    max_chars,
                    overlap_chars,
                ):
                    per_doc_parts.append((section, start, end, text))

        counts: dict[str, int] = {}
        for section, _, _, _ in per_doc_parts:
            key = " / ".join(section.heading_path)
            counts[key] = counts.get(key, 0) + 1

        seen: dict[str, int] = {}
        for section, start, end, text in per_doc_parts:
            key = " / ".join(section.heading_path)
            seen[key] = seen.get(key, 0) + 1
            chunk_text = make_contextual_text(section.title, section.section, text)
            source_slug = slugify(doc.source)
            section_slug = slugify(section.section)
            chunk_id = f"struct_{source_slug}_{section_slug}_{seen[key]:04d}"
            chunks.append(
                Chunk(
                    chunk_id=chunk_id,
                    strategy="structural",
                    source=doc.source,
                    title=section.title,
                    section=section.section,
                    heading_path=section.heading_path,
                    chunk_index=seen[key],
                    chunk_count=counts[key],
                    char_start=start,
                    char_end=end,
                    text=chunk_text,
                    content_hash=content_hash(chunk_text),
                )
            )

    return chunks


EmbeddingInputType = Literal["document", "query"]


class HashingEmbeddingModel:
    backend = "hashing"
    name = "local-hashing-embedding"

    def __init__(self, dimensions: int = 384) -> None:
        self.dimensions = dimensions

    def embed(self, text: str, input_type: EmbeddingInputType = "document") -> list[float]:
        vector = [0.0] * self.dimensions
        tokens = TOKEN_RE.findall(text.lower())
        if not tokens:
            return vector

        for token in tokens:
            digest = hashlib.blake2b(token.encode("utf-8"), digest_size=8).digest()
            value = int.from_bytes(digest, "big")
            index = value % self.dimensions
            sign = 1.0 if (value >> 8) % 2 == 0 else -1.0
            vector[index] += sign

        norm = math.sqrt(sum(value * value for value in vector))
        if norm == 0:
            return vector
        return [value / norm for value in vector]


class SentenceTransformersEmbeddingModel:
    backend = "sentence-transformers"

    def __init__(self, model_name: str, local_files_only: bool = False) -> None:
        try:
            from sentence_transformers import SentenceTransformer
        except ImportError as error:
            raise RuntimeError(
                "sentence-transformers is not installed. Install it with "
                "`python3 -m pip install sentence-transformers` or use `--embedding-backend hashing`."
            ) from error

        self.name = model_name
        self.model_name = model_name
        self.model = SentenceTransformer(model_name, local_files_only=local_files_only)
        get_dimensions = getattr(self.model, "get_embedding_dimension", self.model.get_sentence_embedding_dimension)
        dimensions = get_dimensions()
        self.dimensions = int(dimensions) if dimensions else len(self.embed("dimension probe"))

    def embed(self, text: str, input_type: EmbeddingInputType = "document") -> list[float]:
        prepared_text = self.prepare_text(text, input_type)
        vector = self.model.encode(prepared_text, normalize_embeddings=True, show_progress_bar=False)
        return [float(value) for value in vector.tolist()]

    def prepare_text(self, text: str, input_type: EmbeddingInputType) -> str:
        if "e5" not in self.model_name.lower():
            return text

        prefix = "query" if input_type == "query" else "passage"
        return f"{prefix}: {text}"


def create_embedding_model(
    backend: str,
    model_name: str | None = None,
    dimensions: int = 384,
    local_files_only: bool = False,
) -> HashingEmbeddingModel | SentenceTransformersEmbeddingModel:
    if backend == "hashing":
        return HashingEmbeddingModel(dimensions=dimensions)

    if backend == "sentence-transformers":
        resolved_model_name = model_name or os.getenv("EMBEDDING_MODEL_PATH") or "intfloat/multilingual-e5-small"
        return SentenceTransformersEmbeddingModel(resolved_model_name, local_files_only=local_files_only)

    raise ValueError(f"Unsupported embedding backend: {backend}")


def create_embedding_model_from_stats(
    stats: dict[str, object],
) -> HashingEmbeddingModel | SentenceTransformersEmbeddingModel:
    backend = str(stats.get("embedding_backend") or "")
    model_name = str(stats.get("embedding_model") or "")

    if not backend:
        backend = "hashing" if model_name == HashingEmbeddingModel.name else "sentence-transformers"

    return create_embedding_model(
        backend=backend,
        model_name=model_name if backend == "sentence-transformers" else None,
        dimensions=int(stats.get("embedding_dimensions") or 384),
        local_files_only=backend == "sentence-transformers",
    )


def chunk_to_dict(chunk: Chunk) -> dict[str, object]:
    return {
        "chunk_id": chunk.chunk_id,
        "strategy": chunk.strategy,
        "source": chunk.source,
        "title": chunk.title,
        "section": chunk.section,
        "heading_path": chunk.heading_path,
        "chunk_index": chunk.chunk_index,
        "chunk_count": chunk.chunk_count,
        "char_start": chunk.char_start,
        "char_end": chunk.char_end,
        "content_hash": chunk.content_hash,
        "text": chunk.text,
    }


def write_jsonl(path: Path, rows: Iterable[dict[str, object]]) -> None:
    with path.open("w", encoding="utf-8") as output:
        for row in rows:
            output.write(json.dumps(row, ensure_ascii=False) + "\n")


def read_jsonl(path: Path) -> list[dict[str, object]]:
    with path.open("r", encoding="utf-8") as input_file:
        return [json.loads(line) for line in input_file if line.strip()]


def write_index(
    output_dir: Path,
    chunks: list[Chunk],
    model: HashingEmbeddingModel | SentenceTransformersEmbeddingModel,
    input_dir: Path,
    strategy: str,
    settings: dict[str, object],
) -> None:
    output_dir.mkdir(parents=True, exist_ok=True)
    chunk_rows = [chunk_to_dict(chunk) for chunk in chunks]
    vectors = [
        {
            "id": index,
            "chunk_id": chunk.chunk_id,
            "vector": model.embed(chunk.text, "document"),
        }
        for index, chunk in enumerate(chunks)
    ]

    write_jsonl(output_dir / "chunks.jsonl", chunk_rows)
    write_jsonl(output_dir / "vectors.jsonl", vectors)
    (output_dir / "stats.json").write_text(
        json.dumps(
            build_stats(chunks, input_dir, strategy, model, settings),
            ensure_ascii=False,
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )


def build_stats(
    chunks: list[Chunk],
    input_dir: Path,
    strategy: str,
    model: HashingEmbeddingModel | SentenceTransformersEmbeddingModel,
    settings: dict[str, object],
) -> dict[str, object]:
    sizes = [len(chunk.text) for chunk in chunks]
    sources = {chunk.source for chunk in chunks}
    return {
        "strategy": strategy,
        "input_dir": str(input_dir),
        "embedding_backend": model.backend,
        "embedding_model": model.name,
        "embedding_dimensions": model.dimensions,
        "settings": settings,
        "files": len(sources),
        "chunks": len(chunks),
        "avg_chars": round(statistics.mean(sizes), 2) if sizes else 0,
        "min_chars": min(sizes) if sizes else 0,
        "max_chars": max(sizes) if sizes else 0,
        "total_chars": sum(sizes),
    }


def load_index(index_dir: Path) -> tuple[list[dict[str, object]], list[dict[str, object]]]:
    return read_jsonl(index_dir / "chunks.jsonl"), read_jsonl(index_dir / "vectors.jsonl")


def cosine_score(left: list[float], right: list[float]) -> float:
    return sum(a * b for a, b in zip(left, right))


def search_index(index_dir: Path, query: str, top_k: int) -> list[dict[str, object]]:
    chunks, vectors = load_index(index_dir)
    stats = json.loads((index_dir / "stats.json").read_text(encoding="utf-8"))
    model = create_embedding_model_from_stats(stats)
    query_vector = model.embed(query, "query")

    scored = []
    for vector_row in vectors:
        score = cosine_score(query_vector, vector_row["vector"])
        scored.append((score, int(vector_row["id"])))

    results = []
    for score, chunk_index in sorted(scored, reverse=True)[:top_k]:
        chunk = chunks[chunk_index]
        text = str(chunk["text"])
        results.append(
            {
                "score": round(score, 4),
                "chunk_id": chunk["chunk_id"],
                "source": chunk["source"],
                "title": chunk["title"],
                "section": chunk["section"],
                "preview": re.sub(r"\s+", " ", text[:240]).strip(),
            }
        )
    return results


def anonymized_stats(stats: dict[str, object]) -> dict[str, object]:
    return {
        "strategy": stats["strategy"],
        "embedding_backend": stats.get("embedding_backend", "hashing"),
        "embedding_model": stats["embedding_model"],
        "embedding_dimensions": stats["embedding_dimensions"],
        "files": stats["files"],
        "chunks": stats["chunks"],
        "avg_chars": stats["avg_chars"],
        "min_chars": stats["min_chars"],
        "max_chars": stats["max_chars"],
        "total_chars": stats["total_chars"],
        "settings": stats["settings"],
    }


def write_report(index_root: Path, report_path: Path) -> None:
    fixed_stats = json.loads((index_root / "fixed" / "stats.json").read_text(encoding="utf-8"))
    structural_stats = json.loads((index_root / "structural" / "stats.json").read_text(encoding="utf-8"))
    fixed = anonymized_stats(fixed_stats)
    structural = anonymized_stats(structural_stats)

    lines = [
        "# Day 21 Document Indexing Report",
        "",
        "This report is safe to publish: it contains aggregate statistics only.",
        "Private documents, chunks, source paths, section names, embeddings, and indexes are intentionally excluded.",
        "",
        "## Pipeline",
        "",
        "- Input: local Markdown corpus passed by path.",
        f"- Embeddings: `{fixed['embedding_model']}` via `{fixed.get('embedding_backend', 'hashing')}`.",
        "- Storage: JSONL chunk store plus JSONL vector index.",
        "- Strategies: fixed-size chunking and structural Markdown chunking.",
        "",
        "## Chunking Comparison",
        "",
        "| Strategy | Files | Chunks | Avg chars | Min chars | Max chars | Total chars |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
        f"| fixed | {fixed['files']} | {fixed['chunks']} | {fixed['avg_chars']} | {fixed['min_chars']} | {fixed['max_chars']} | {fixed['total_chars']} |",
        f"| structural | {structural['files']} | {structural['chunks']} | {structural['avg_chars']} | {structural['min_chars']} | {structural['max_chars']} | {structural['total_chars']} |",
        "",
        "## Settings",
        "",
        f"- Fixed settings: `{json.dumps(fixed['settings'], ensure_ascii=False)}`",
        f"- Structural settings: `{json.dumps(structural['settings'], ensure_ascii=False)}`",
        f"- Embedding model: `{fixed['embedding_model']}`",
        f"- Embedding dimensions: `{fixed['embedding_dimensions']}`",
        "",
        "## Conclusion",
        "",
        "Fixed-size chunking produces uniform chunks and is robust for any text.",
        "Structural Markdown chunking keeps section boundaries and metadata, so search results are easier to interpret.",
        "For documentation, the structural strategy is usually preferable, with fixed-size splitting as a fallback for long sections.",
        "",
    ]
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text("\n".join(lines), encoding="utf-8")


def build_indexes(args: argparse.Namespace) -> None:
    input_dir = Path(args.input_dir)
    output_dir = Path(args.output_dir)
    documents = load_markdown_documents(input_dir)
    if not documents:
        raise SystemExit(f"No Markdown documents found in {input_dir}")

    model = create_embedding_model(
        backend=args.embedding_backend,
        model_name=args.embedding_model,
        dimensions=args.dimensions,
    )

    fixed = fixed_chunks(documents, args.fixed_chars, args.fixed_overlap)
    structural = structural_chunks(documents, args.structural_chars, args.structural_overlap)

    write_index(
        output_dir / "fixed",
        fixed,
        model,
        input_dir,
        "fixed",
        {
            "max_chars": args.fixed_chars,
            "overlap_chars": args.fixed_overlap,
            "embedding_backend": args.embedding_backend,
            "embedding_model": model.name,
        },
    )
    write_index(
        output_dir / "structural",
        structural,
        model,
        input_dir,
        "structural",
        {
            "max_chars": args.structural_chars,
            "overlap_chars": args.structural_overlap,
            "embedding_backend": args.embedding_backend,
            "embedding_model": model.name,
        },
    )
    write_report(output_dir, Path(args.report_path))

    print(json.dumps({"documents": len(documents), "fixed_chunks": len(fixed), "structural_chunks": len(structural)}, ensure_ascii=False))


def search(args: argparse.Namespace) -> None:
    results = search_index(Path(args.index_dir), args.query, args.top_k)
    print(json.dumps(results, ensure_ascii=False, indent=2))


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Local Markdown document indexer")
    subparsers = parser.add_subparsers(dest="command", required=True)

    build = subparsers.add_parser("build", help="Build fixed and structural indexes")
    build.add_argument("--input-dir", default=os.getenv("DOCS_DIR", "sample_docs"))
    build.add_argument("--output-dir", default="indexes")
    build.add_argument("--report-path", default="REPORT.md")
    build.add_argument("--embedding-backend", choices=["hashing", "sentence-transformers"], default=os.getenv("EMBEDDING_BACKEND", "hashing"))
    build.add_argument(
        "--embedding-model",
        default=os.getenv("EMBEDDING_MODEL_PATH") or os.getenv("EMBEDDING_MODEL", "intfloat/multilingual-e5-small"),
    )
    build.add_argument("--dimensions", type=int, default=384)
    build.add_argument("--fixed-chars", type=int, default=1400)
    build.add_argument("--fixed-overlap", type=int, default=200)
    build.add_argument("--structural-chars", type=int, default=2200)
    build.add_argument("--structural-overlap", type=int, default=200)
    build.set_defaults(func=build_indexes)

    search_parser = subparsers.add_parser("search", help="Search a generated index")
    search_parser.add_argument("--index-dir", required=True)
    search_parser.add_argument("--query", required=True)
    search_parser.add_argument("--top-k", type=int, default=5)
    search_parser.set_defaults(func=search)

    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> None:
    args = parse_args(argv)
    args.func(args)


if __name__ == "__main__":
    main()
