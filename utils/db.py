from contextlib import asynccontextmanager
from datetime import datetime
from typing import Optional, AsyncIterator
from uuid import UUID

import asyncpg
from aiogram.types import Message

@asynccontextmanager
async def create_db_pool(dsn: str) -> AsyncIterator[asyncpg.Pool]:
    pool = await asyncpg.create_pool(
        dsn=dsn, min_size=1, max_size=5, timeout=10, command_timeout=30,
        server_settings={'timezone': 'UTC'},
    )
    try:
        yield pool
    finally:
        await pool.close()

async def create_or_update_user(message: Message, conn: asyncpg.Connection) -> bool:
    """Return whether the user still needs to choose a timezone."""
    return await conn.fetchval(
        '''
        INSERT INTO users (telegram_id, username, timezone_configured)
        VALUES ($1, $2, FALSE)
        ON CONFLICT (telegram_id) DO UPDATE
            SET username = EXCLUDED.username
        RETURNING NOT timezone_configured
        ''',
        message.from_user.id,
        message.from_user.username,
    )

async def get_user(telegram_id: int, conn: asyncpg.Connection) -> Optional[asyncpg.Record]:
    return await conn.fetchrow(
        '''
        SELECT * FROM users
        WHERE telegram_id = $1
        ''',
        telegram_id,
    )

async def get_user_reminders(user_id: int, conn: asyncpg.Connection) -> list[asyncpg.Record]:
    return await conn.fetch(
        '''
        SELECT * FROM reminders
        WHERE user_id = $1 AND remind_at > NOW()
        ORDER BY remind_at, created_at
        ''',
        user_id,
    )

async def add_user_reminder(
    user_id: int, remind_text: str, remind_at: datetime,
    conn: asyncpg.Connection | asyncpg.Pool, request_id: UUID | None = None,
) -> int | None:
    return await conn.fetchval(
        """INSERT INTO reminders (user_id, text, remind_at, request_id)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (user_id, request_id) DO NOTHING RETURNING id""",
        user_id, remind_text, remind_at, request_id,
    )

async def get_user_reminder(reminder_id: int, user_id: int, conn: asyncpg.Connection) -> Optional[asyncpg.Record]:
    return await conn.fetchrow(
        '''
        SELECT * FROM reminders
        WHERE id = $1 AND user_id = $2 AND remind_at > NOW()
        ''',
        reminder_id,
        user_id,
    )

async def get_nearest_user_reminder(user_id: int, conn: asyncpg.Connection) -> Optional[asyncpg.Record]:
    return await conn.fetchrow(
        '''
        SELECT * FROM reminders
        WHERE user_id = $1 AND remind_at > NOW()
        ORDER BY remind_at, created_at
        LIMIT 1
        ''',
        user_id,
    )

async def delete_user_reminder(
    versions: dict[int, int], user_id: int, conn: asyncpg.Connection,
) -> list[int]:
    rows = await conn.fetch(
        """DELETE FROM reminders r USING unnest($2::int[], $3::int[]) AS chosen(id,version)
           WHERE r.user_id=$1 AND r.id=chosen.id AND r.version=chosen.version
               AND NOT r.sent AND r.failed_at IS NULL RETURNING r.id""",
        user_id, list(versions), list(versions.values()),
    )
    return [row['id'] for row in rows]

async def update_timezone(telegram_id: int, timezone: str, conn: asyncpg.Connection) -> None:
    await conn.execute(
        '''
        UPDATE users
        SET timezone = $1, timezone_configured = TRUE
        WHERE telegram_id = $2
        ''',
        timezone,
        telegram_id,
    )
