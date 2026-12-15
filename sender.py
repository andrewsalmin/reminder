"""Deliver due reminders. Run as a long-lived process."""
import asyncio
import os
import signal

import asyncpg
from aiogram import Bot
from aiogram.exceptions import (
    TelegramAPIError, TelegramBadRequest, TelegramForbiddenError,
    TelegramNotFound, TelegramRetryAfter, TelegramUnauthorizedError,
)
from dotenv import load_dotenv

from utils.db import create_db_pool
from utils.logger import setup_logger

logger = setup_logger()
INTERVAL = 10


async def send_due_reminders(bot: Bot, conn: asyncpg.Connection, stop: asyncio.Event) -> int:
    """Hold a row lock until the outcome is recorded. Return seconds to next poll."""
    for _ in range(100):
        if stop.is_set():
            break
        async with conn.transaction():
            row = await conn.fetchrow("""
                SELECT r.id, u.telegram_id, r.text, r.attempts
                FROM reminders r JOIN users u ON u.id = r.user_id
                WHERE NOT r.sent AND r.failed_at IS NULL AND r.remind_at <= now()
                    AND (r.retry_at IS NULL OR r.retry_at <= now())
                ORDER BY r.remind_at, r.id
                LIMIT 1 FOR UPDATE OF r SKIP LOCKED
            """)
            if row is None:
                break
            rid = row['id']
            try:
                await bot.send_message(
                    chat_id=row['telegram_id'],
                    text=f"Напоминание 🔔\n{row['text']}",
                    request_timeout=20,
                )
            except TelegramRetryAfter as exc:
                delay = max(INTERVAL, exc.retry_after)
                await defer(conn, rid, delay)
                logger.warning("Telegram rate limit, waiting %s seconds", delay)
                return delay
            except TelegramUnauthorizedError:
                logger.error("Telegram rejected the bot token")
                return 60
            except (TelegramBadRequest, TelegramForbiddenError, TelegramNotFound) as exc:
                await conn.execute("""
                    UPDATE reminders SET failed_at=clock_timestamp(), attempts=attempts+1 WHERE id=$1
                """, rid)
                logger.warning("Reminder %s failed permanently (%s)", rid, type(exc).__name__)
            except (TelegramAPIError, TimeoutError, OSError) as exc:
                delay = min(3600, 10 * 2 ** min(row['attempts'], 9))
                await defer(conn, rid, delay)
                logger.warning("Reminder %s deferred (%s)", rid, type(exc).__name__)
            else:
                await conn.execute("""
                    UPDATE reminders SET sent=true, sent_at=clock_timestamp(), retry_at=NULL WHERE id=$1
                """, rid)
                logger.info("Sent reminder %s", rid)
    return INTERVAL


async def defer(conn: asyncpg.Connection, rid: int, seconds: int) -> None:
    await conn.execute("""
        UPDATE reminders SET attempts=attempts+1,
            retry_at=now()+make_interval(secs => $2::double precision)
        WHERE id=$1
    """, rid, seconds)


async def main() -> None:
    load_dotenv()
    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    if os.name == 'posix':
        for sig in (signal.SIGINT, signal.SIGTERM):
            loop.add_signal_handler(sig, stop.set)
    async with Bot(token=os.environ['TELEGRAM_BOT_TOKEN']) as bot:
        async with create_db_pool(os.environ['DATABASE_URL']) as pool:
            logger.info("Sender ready")
            while not stop.is_set():
                try:
                    async with pool.acquire(timeout=10) as conn:
                        delay = await send_due_reminders(bot, conn, stop)
                except (asyncpg.PostgresConnectionError, asyncpg.CannotConnectNowError,
                        asyncpg.InterfaceError, OSError, TimeoutError) as exc:
                    logger.warning("Database unavailable (%s), retrying", type(exc).__name__)
                    delay = INTERVAL
                try:
                    await asyncio.wait_for(stop.wait(), timeout=delay)
                except TimeoutError:
                    pass


if __name__ == '__main__':
    asyncio.run(main())
