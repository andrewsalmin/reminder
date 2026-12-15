"""Apply ordered SQL migrations atomically before the application starts."""
import asyncio
from hashlib import sha256
import os
from pathlib import Path

import asyncpg


async def migrate(conn: asyncpg.Connection) -> None:
    files = sorted(Path(__file__).with_name("migrations").glob("*.sql"))
    if not files:
        raise RuntimeError("No migrations found")
    async with conn.transaction():
        await conn.execute("SELECT pg_advisory_xact_lock(473821)")
        await conn.execute("""
            CREATE TABLE IF NOT EXISTS schema_migrations (
                name text PRIMARY KEY, checksum text NOT NULL,
                applied_at timestamptz NOT NULL DEFAULT now()
            )
        """)
        applied = dict(await conn.fetch("SELECT name, checksum FROM schema_migrations ORDER BY name"))
        if list(applied) != [p.name for p in files[:len(applied)]]:
            raise RuntimeError("Database migration history differs from this release")
        for path in files:
            sql = path.read_text(encoding="utf8")
            digest = sha256(sql.encode()).hexdigest()
            if path.name in applied:
                if applied[path.name] != digest:
                    raise RuntimeError(f"Modified migration: {path.name}")
                continue
            await conn.execute(sql)
            await conn.execute("INSERT INTO schema_migrations(name, checksum) VALUES($1,$2)",
                               path.name, digest)
            print(f"Applied {path.name}")
        await conn.execute("""
            SELECT u.id,u.telegram_id,u.username,u.timezone,r.text,r.remind_at,r.sent,
                   r.created_at,r.failed_at,r.retry_at,r.attempts
            FROM users u JOIN reminders r ON r.user_id=u.id LIMIT 0
        """)


async def main() -> None:
    conn = await asyncpg.connect(os.environ["DATABASE_URL"], timeout=15)
    try:
        await migrate(conn)
    finally:
        await conn.close()


if __name__ == "__main__":
    asyncio.run(main())
