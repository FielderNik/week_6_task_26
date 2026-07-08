# Demo API Notes

## Authentication

The demo API uses a fictional access token.
Tokens in this document are examples only and must not be used in a real service.

## Synchronization

Clients send changes to the API service.
The service validates incoming payloads and returns a status object.
If synchronization fails, the client can retry the request later.

## Search

Search requests are converted into local embeddings.
The vector index returns the closest chunks.
The application displays source, title, section, chunk identifier, and a short preview.

## Response Format

Responses use JSON objects with `status`, `data`, and `error` fields.
Successful responses set `status` to `ok`.
Failed responses include a structured error object.
