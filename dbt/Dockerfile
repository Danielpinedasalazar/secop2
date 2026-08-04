# syntax=docker/dockerfile:1

FROM python:3.12-slim


COPY --from=ghcr.io/astral-sh/uv:0.12.1 /uv /uvx /usr/local/bin/

ENV PYTHONUNBUFFERED=1 \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_CACHE_DIR=/tmp/uv-cache \
    UV_PYTHON=python3.12 \
    UV_PYTHON_DOWNLOADS=never \
    UV_PROJECT_ENVIRONMENT=/dbt/.venv \
    PATH="/dbt/.venv/bin:$PATH" \
    DBT_PROFILES_DIR=/dbt

RUN useradd --create-home --uid 1000 dbtuser
WORKDIR /dbt
RUN chown dbtuser:dbtuser /dbt
USER dbtuser

# --- Layer 1: dbt itself ---------------------------------------------------
COPY --chown=dbtuser:dbtuser pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev

# --- Layer 2: dbt packages (dbt_utils) -------------------------------------
COPY --chown=dbtuser:dbtuser dbt_project.yml profiles.yml packages.yml ./
RUN dbt deps

# --- Layer 3: the SQL ------------------------------------------------------
COPY --chown=dbtuser:dbtuser models/ ./models/
COPY --chown=dbtuser:dbtuser macros/ ./macros/
COPY --chown=dbtuser:dbtuser tests/ ./tests/

ENTRYPOINT ["dbt"]