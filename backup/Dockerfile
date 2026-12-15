FROM debian:bookworm-slim

# Install only the client, without the server image's data volume.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl gpg restic \
    && curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc -o /etc/apt/keyrings/pgdg.asc \
    && gpg --batch --show-keys --with-colons /etc/apt/keyrings/pgdg.asc \
        | grep -q '^fpr:::::::::B97B0AFCAA1A47F044F244A07FCC7D46ACCC4CF8:' \
    && echo 'deb [signed-by=/etc/apt/keyrings/pgdg.asc] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main' > /etc/apt/sources.list.d/pgdg.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends postgresql-client-18 \
    && rm -rf /var/lib/apt/lists/*
ENV PATH="/usr/lib/postgresql/18/bin:${PATH}"
COPY backup.sh /opt/backup.sh
USER nobody
RUN restic version && pg_dump --version && pg_restore --version
ENTRYPOINT ["bash", "/opt/backup.sh"]
CMD ["loop"]
