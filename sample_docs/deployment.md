# Demo Deployment Guide

## Local Setup

Install Python and run the indexer from the repository root.
The demo project does not require network access for the default hashing embedding backend.

## Environment Variables

`DOCS_DIR` may point to a local documentation directory.
`EMBEDDING_MODEL_PATH` may point to a local model directory if a neural embedding backend is added later.

## Generated Files

Generated indexes are written to the `indexes` directory.
Chunk metadata is stored in `chunks.jsonl`.
Vectors are stored in `vectors.jsonl`.
Statistics are stored in `stats.json`.

## Privacy

Private documents must stay outside the public repository.
Generated chunks, vectors, and indexes from private documents must not be committed.
