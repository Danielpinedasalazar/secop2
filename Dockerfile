# syntax=docker/dockerfile:1

FROM python:3.12-slim

# uv, pinned. Copied from the official image — no curl, no install script,
# no network call at build time. Verified 0.12.1 is current on PyPI, 2026-08-03.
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
RUN uv sync --frozen --no-install-project --no-dev

# --- Layer 2: the project itself ------------------------------------------
COPY --chown=appuser:appuser README.md ./
COPY --chown=appuser:appuser src/ ./src/
RUN uv sync --frozen --no-dev --no-editable

ENTRYPOINT ["secop-elt"]