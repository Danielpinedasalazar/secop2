"""Entrypoint.

Cloud Run injects $PORT and does not promise 8080. Reading it here rather than
in the Dockerfile keeps the container's ENTRYPOINT in exec form: a shell-form
entrypoint puts /bin/sh at PID 1, and sh does not forward SIGTERM, so the
container stops draining connections on shutdown and Cloud Run kills it.
"""
from __future__ import annotations

import os

import uvicorn


def main() -> None:
    uvicorn.run(
        "secop_api.main:app",
        host="0.0.0.0",  # noqa: S104 -- the container IS the boundary
        port=int(os.environ.get("PORT", "8080")),
        # One worker. Cloud Run scales by container, not by process, and each
        # extra worker would hold its own full copy of the loaded marts.
        workers=1,
        access_log=False,  # Cloud Run already logs every request
    )


if __name__ == "__main__":
    main()
