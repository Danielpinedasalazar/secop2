"""Central configuration. Reads the environment once, validates, fails loudly."""
from __future__ import annotations

from datetime import date
from functools import lru_cache
import logging

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

logger = logging.getLogger(__name__)

class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        env_prefix="SECOP_",
        extra="ignore",  # tolerate unrelated vars in .env
    )

    # --- GCP -----------------------------------------------------------------
    gcp_project_id: str = "secop2-project"
    gcp_region: str = "us-central1"
    gcs_bucket: str = "secop2-project-secop-lake"

    bq_dataset_raw: str = "secop_raw"
    bq_dataset_meta: str = "secop_meta"
    bq_table_raw: str = "contratos"
    bq_table_watermark: str = "watermarks"
    bq_table_runs: str = "load_runs"

    # Impersonation target. None = use ADC directly (your human identity).
    # Set in the container so the pipeline runs as sa-secop-pipeline, not as you.
    impersonate_service_account: str | None = None

    # --- Socrata -------------------------------------------------------------
    socrata_domain: str = "https://www.datos.gov.co"
    socrata_resource: str = "jbjy-vk9h"

    # Optional: in the container this comes from Secret Manager instead.
    socrata_app_token: str | None = None
    socrata_secret_name: str = "socrata-app-token"

    # --- Extraction tuning ---------------------------------------------------
    # 50,000 is the API ceiling, but that was measured selecting ONE column.
    # A real page carries 85 columns (~45 MB). 25,000 keeps memory and retry
    # cost sane; a failed page is a smaller unit of lost work.
    page_size: int = Field(default=25_000, ge=1, le=50_000)

    # Earliest fecha_de_firma in the dataset, from profiling.
    backfill_start: date = date(2015, 6, 1)

    # Re-scan this many days on every incremental run. Late-arriving records
    # are certain here. Overlap is free because the load is idempotent; a gap
    # loses data permanently and silently.
    lookback_days: int = Field(default=7, ge=0)

    # --- HTTP ----------------------------------------------------------------
    request_timeout_s: int = 180
    max_retries: int = 5
    backoff_factor: float = 2.0

    @field_validator("socrata_domain")
    @classmethod
    def _no_trailing_slash(cls, v: str) -> str:
        # Otherwise every URL join produces a double slash, which Socrata
        # answers with a 404 that looks like a missing resource.
        return v.rstrip("/")

    # --- Derived -------------------------------------------------------------
    @property
    def resource_url(self) -> str:
        return f"{self.socrata_domain}/resource/{self.socrata_resource}.json"

    @property
    def raw_table_id(self) -> str:
        return f"{self.gcp_project_id}.{self.bq_dataset_raw}.{self.bq_table_raw}"

    @property
    def watermark_table_id(self) -> str:
        return f"{self.gcp_project_id}.{self.bq_dataset_meta}.{self.bq_table_watermark}"

    @property
    def runs_table_id(self) -> str:
        return f"{self.gcp_project_id}.{self.bq_dataset_meta}.{self.bq_table_runs}"

    def resolve_token(self) -> str:
        """Env var if present, else Secret Manager.

        Imported lazily so that anything not needing the token — tests, a
        --dry-run — does not require GCP credentials to import this module.
        """
        if self.socrata_app_token:
            return self.socrata_app_token

        from google.cloud import secretmanager

        client = secretmanager.SecretManagerServiceClient(
            credentials=get_credentials()
        )
        name = (
            f"projects/{self.gcp_project_id}/secrets/"
            f"{self.socrata_secret_name}/versions/latest"
        )
        return client.access_secret_version(name=name).payload.data.decode().strip()


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Cached so the environment is parsed once per process."""
    return Settings()

@lru_cache(maxsize=1)
def get_credentials():
    """ADC, optionally wrapped in impersonation. Cached: the token exchange
    is a network round trip and all four clients want the same identity."""
    from google.auth import default, impersonated_credentials

    settings = get_settings()
    source, _ = default()

    if not settings.impersonate_service_account:
        logger.info("credentials: ADC direct (no impersonation)")
        return source

    logger.info("credentials: impersonating %s", settings.impersonate_service_account)

    return impersonated_credentials.Credentials(
        source_credentials=source,
        target_principal=settings.impersonate_service_account,
        target_scopes=["https://www.googleapis.com/auth/cloud-platform"],
    )