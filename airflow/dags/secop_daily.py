"""
Daily SECOP II pipeline: incremental extract -> BigQuery raw -> dbt build.

Both tasks run as SIBLING containers, started by the HOST's Docker daemon via
the socket mounted into the scheduler. Every path in a Mount below is a path on
the host, not inside the Airflow container. Airflow holds no GCP credentials.

The extraction window is driven by the watermark in secop_meta, not by
Airflow's data_interval. Clearing a past run re-runs "whatever is new now",
not that date's data. See PROJECT_NOTES.md 14.2.4.
"""

from __future__ import annotations

import os
from datetime import timedelta

import pendulum
from airflow.providers.docker.operators.docker import DockerOperator
from airflow.sdk import DAG
from docker.types import Mount


def _require(name: str) -> str:
    """Fail at DAG-parse time, not at runtime, with a readable message."""
    value = os.environ.get(name, "").strip()
    if not value:
        raise ValueError(f"{name} is not set in airflow/.env")
    if "$" in value:
        raise ValueError(
            f"{name}={value!r} was not interpolated by Compose. "
            f"Use a literal absolute path, not $HOME/..."
        )
    return value


HOST_ADC_PATH = _require("HOST_ADC_PATH")
if not HOST_ADC_PATH.startswith("/"):
    raise ValueError(f"HOST_ADC_PATH must be absolute, got {HOST_ADC_PATH!r}")

GCP_PROJECT_ID = _require("GCP_PROJECT_ID")
EXTRACTOR_IMAGE = _require("EXTRACTOR_IMAGE")
DBT_IMAGE = _require("DBT_IMAGE")

PIPELINE_SA = f"sa-secop-pipeline@{GCP_PROJECT_ID}.iam.gserviceaccount.com"
CONTAINER_ADC_PATH = "/tmp/adc.json"

BASE_ENV = {
    "GOOGLE_APPLICATION_CREDENTIALS": CONTAINER_ADC_PATH,
    "GOOGLE_CLOUD_PROJECT": GCP_PROJECT_ID,
}

# Shared DockerOperator knobs. `mounts` is deliberately NOT here: the operator
# owns the list it is given, so each task gets its own.
DOCKER_DEFAULTS = {
    "docker_url": "unix://var/run/docker.sock",
    "force_pull": False,      # use the local tag, not Artifact Registry
    "auto_remove": "force",   # equivalent to `docker run --rm`
    "mount_tmp_dir": False,   # MANDATORY under Docker-outside-of-Docker
}


def _adc_mount() -> Mount:
    return Mount(
        source=HOST_ADC_PATH,
        target=CONTAINER_ADC_PATH,
        type="bind",
        read_only=True,
    )


with DAG(
    dag_id="secop_daily",
    description="SECOP II incremental extract -> BigQuery raw -> dbt build",
    schedule="0 11 * * *",
    start_date=pendulum.datetime(2026, 8, 1, tz="UTC"),
    catchup=False,
    max_active_runs=1,
    dagrun_timeout=timedelta(hours=2),
    tags=["secop", "elt", "docker"],
    doc_md=__doc__,
    default_args={
        "owner": "daniel",
        "retry_delay": timedelta(minutes=5),
        "retry_exponential_backoff": True,
    },
) as dag:

    extract_incremental = DockerOperator(
        task_id="extract_incremental",
        image=EXTRACTOR_IMAGE,
        command="incremental",
        mounts=[_adc_mount()],
        environment={
            **BASE_ENV,
            "SECOP_IMPERSONATE_SERVICE_ACCOUNT": PIPELINE_SA,
        },
        retries=2,
        execution_timeout=timedelta(minutes=45),
        **DOCKER_DEFAULTS,
    )

    dbt_build = DockerOperator(
        task_id="dbt_build",
        image=DBT_IMAGE,
        command="build",
        mounts=[_adc_mount()],
        environment=BASE_ENV,
        retries=1,
        execution_timeout=timedelta(minutes=20),
        **DOCKER_DEFAULTS,
    )

    extract_incremental >> dbt_build