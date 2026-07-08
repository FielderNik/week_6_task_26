# Demo Service Architecture

## Overview

Demo Service is a fictional application used only for public testing of the indexing pipeline.
It contains enough structure to exercise Markdown heading parsing, metadata extraction, and semantic-style search.

## Components

The system has a web application, an API service, and a background worker.
The web application sends requests to the API service.
The background worker processes scheduled jobs and writes results to local storage.

## Data Flow

User actions create commands.
Commands are validated by the API service.
Validated commands are stored and then processed asynchronously by the worker.

## Error Handling

Errors are recorded with a stable code, a human-readable message, and a timestamp.
Transient failures may be retried by the worker.
Validation failures are returned to the caller immediately.
