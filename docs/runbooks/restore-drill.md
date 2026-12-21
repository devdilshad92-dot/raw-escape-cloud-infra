# Local PostgreSQL restore drill

From the repository root run `bash backend/scripts/restore_drill.sh` with
Docker, OpenSSL and the backend virtual environment installed. The script
starts PostgreSQL 16 on a temporary loopback port, migrates a disposable
database and loads sample data. It pipes a custom-format dump into a second
database in the same container. The script compares the Alembic revision,
trip count, batch count and public table count, then removes the container.

A successful result covers the local logical dump and restore path. For a
production recovery exercise use an isolated approved restore of an actual
backup and check recovery time, backup age, record integrity and media access.
