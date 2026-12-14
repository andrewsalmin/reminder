FROM postgres:18-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends restic ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY backup.sh /opt/backup.sh
USER postgres
RUN restic version && pg_dump --version
ENTRYPOINT ["bash", "/opt/backup.sh"]
CMD ["loop"]
