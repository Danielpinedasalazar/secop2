"""Configuration. Read once at import, validated, no silent defaults for
anything that would change a published number."""
from __future__ import annotations

from functools import lru_cache

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        env_prefix="SECOP_API_",
        extra="ignore",
    )

    # --- GCP -----------------------------------------------------------------
    # Explicit, never inferred. Attached (Cloud Run) and impersonated
    # credentials carry no quota project, so a client that relies on inference
    # fails on billing attribution rather than on auth -- which reads like a
    # permissions problem and is not one.
    gcp_project_id: str = "secop2-project"
    bq_dataset_marts: str = "secop_marts"

    # There is deliberately NO impersonate_service_account setting here, unlike
    # src/secop_elt/config.py. The extractor and dbt run on a laptop and have to
    # impersonate; Cloud Run attaches sa-secop-dashboard as the service identity
    # and the metadata server hands out its credentials directly. One code path
    # for both environments -- locally the same call resolves to your ADC.

    # --- Cost guard ----------------------------------------------------------
    # Ceiling for the one live query (Q2). 384 MiB.
    #
    # Measured 2026-08-05 against the live marts:
    #   one entity, one year, joined to dim_proveedor   163.0 MiB billed
    #   one entity, ALL years, same join                449.0 MiB billed
    #
    # 384 MiB is ~2.3x the worst bounded drill-down, and deliberately BELOW the
    # unbounded figure: if the year filter is ever dropped the query fails
    # instead of billing. The ceiling doubles as a regression test. dbt's
    # equivalent is 20 GiB (dbt/profiles.yml) -- a full staging build, not a
    # single-entity read.
    max_bytes_billed: int = Field(default=402_653_184, gt=0)

    # --- Ranking defaults ----------------------------------------------------
    # Minimum denominators. An entity with 3 contracts, all direct, is not the
    # most direct-contracting entity in Colombia; it is noise at the top of a
    # ranking. Same trap in Q4, where min(contratos_finalizados) is 1 live.
    min_contratos_default: int = Field(default=50, ge=1)
    min_finalizados_default: int = Field(default=30, ge=1)

    limit_default: int = Field(default=25, ge=1)
    limit_max: int = Field(default=200, ge=1)
    top_proveedores_max: int = Field(default=50, ge=1)

    @property
    def marts(self) -> str:
        return f"{self.gcp_project_id}.{self.bq_dataset_marts}"


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
