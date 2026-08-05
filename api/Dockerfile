# syntax=docker/dockerfile:1

# Same shape as the extractor's Dockerfile at the repo root. The decisions it
# encodes are not restated here; the two that differ are marked.

FROM python:3.12-slim

COPY --from=ghcr.io/astral-sh/uv:0.12.1 /uv /uvx /usr/local/bin/

ENV PYTHONUNBUFFERED=1 \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_CACHE_DIR=/tmp/uv-cache \
    UV_PYTHON=python3.12 \
    UV_PYTHON_DOWNLOADS=never \
    UV_PROJECT_ENVIRONMENT=/app/.venv \
    PATH="/app/.venv/bin:$PATH"

RUN useradd --create-home --uid 1000 appuser
WORKDIR /app
RUN chown appuser:appuser /app
USER appuser

# --- Layer 1: dependencies only -------------------------------------------
COPY --chown=appuser:appuser pyproject.toml uv.lock ./
# --no-dev matters more here than in the extractor: the dev group pulls pytest
# and httpx, neither of which has any business in a serving image.
RUN uv sync --frozen --no-install-project --no-dev

# --- Layer 2: the project itself ------------------------------------------
COPY --chown=appuser:appuser src/ ./src/
RUN uv sync --frozen --no-dev --no-editable

# Documentation only. Cloud Run injects $PORT and routes to it regardless of
# what is declared here; secop_api.__main__ reads it rather than hardcoding.
EXPOSE 8080

# Exec form, so uvicorn is PID 1 and receives SIGTERM directly. A shell-form
# entrypoint would put /bin/sh at PID 1, which does not forward signals, and
# the container would stop draining connections on shutdown.
ENTRYPOINT ["secop-api"]
