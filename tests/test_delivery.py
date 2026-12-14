"""Run with TEST_DATABASE_URL pointing at PostgreSQL. Each test uses an isolated schema."""
import asyncio
import os
import secrets
import unittest
from unittest.mock import AsyncMock

import asyncpg
from aiogram.exceptions import TelegramForbiddenError, TelegramRetryAfter, TelegramNetworkError
from aiogram.methods import SendMessage
from timezonefinder import TimezoneFinder

from migrate import migrate
from sender import send_due_reminders
from utils.db import update_timezone


class TimezoneTest(unittest.TestCase):
    def test_city(self):
        self.assertEqual(TimezoneFinder().timezone_at(lat=56.84, lng=60.61), 'Asia/Yekaterinburg')


@unittest.skipUnless(os.getenv('TEST_DATABASE_URL'), 'Set TEST_DATABASE_URL for PostgreSQL tests')
class DeliveryTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.dsn = os.environ['TEST_DATABASE_URL']
        self.schema = 'test_' + secrets.token_hex(8)
        self.db = await asyncpg.connect(self.dsn)
        self.addAsyncCleanup(self.db.close)
        await self.db.execute(f'CREATE SCHEMA {self.schema}')
        self.addAsyncCleanup(self.db.execute, f'DROP SCHEMA {self.schema} CASCADE')
        await self.db.execute(f'SET search_path TO {self.schema}')
        await migrate(self.db)
        await self.db.execute('INSERT INTO users(telegram_id) VALUES(123)')
        self.bot = AsyncMock()
        self.stop = asyncio.Event()

    async def add(self, count=1):
        await self.db.execute("""
            INSERT INTO reminders(user_id,text,remind_at)
            SELECT 1, 'test', now() - interval '2 days' FROM generate_series(1,$1::int)
        """, count)

    async def poll(self):
        return await send_due_reminders(self.bot, self.db, self.stop)

    async def test_repeated_migrations_and_poll(self):
        await update_timezone(123, 'Asia/Yekaterinburg', self.db)
        await migrate(self.db)
        self.assertEqual(await self.db.fetchval('SELECT timezone FROM users'), 'Asia/Yekaterinburg')
        await self.add()
        await self.db.execute("""
            INSERT INTO reminders(user_id,text,remind_at) VALUES(1,'later',now()+interval '1 day')
        """)
        self.assertEqual(await self.poll(), 10)
        await self.poll()
        self.bot.send_message.assert_awaited_once()
        self.assertEqual(await self.db.fetchval('SELECT count(*) FROM reminders WHERE sent'), 1)

    async def test_parallel_sender(self):
        await self.add()
        other = await asyncpg.connect(self.dsn)
        self.addAsyncCleanup(other.close)
        await other.execute(f'SET search_path TO {self.schema}')
        async def compete(**kwargs):
            second = AsyncMock()
            await send_due_reminders(second, other, self.stop)
            second.send_message.assert_not_awaited()
        self.bot.send_message.side_effect = compete
        await self.poll()
        self.bot.send_message.assert_awaited_once()

    async def test_failure_does_not_block_queue(self):
        await self.add(3)
        msg = SendMessage(chat_id=123, text='test')
        self.bot.send_message.side_effect = [
            TelegramForbiddenError(method=msg, message='blocked'),
            TelegramNetworkError(method=msg, message='offline'), None,
        ]
        await self.poll()
        await self.poll()
        self.assertEqual(self.bot.send_message.await_count, 3)
        self.assertEqual(await self.db.fetchval("SELECT count(*) FROM reminders WHERE failed_at IS NOT NULL"), 1)
        self.assertEqual(await self.db.fetchval("SELECT count(*) FROM reminders WHERE retry_at>now()"), 1)
        self.assertEqual(await self.db.fetchval("SELECT count(*) FROM reminders WHERE sent"), 1)

    async def test_telegram_limit(self):
        await self.add(2)
        self.bot.send_message.side_effect = TelegramRetryAfter(
            method=SendMessage(chat_id=123, text='test'), message='slow down', retry_after=45)
        self.assertEqual(await self.poll(), 45)
        self.bot.send_message.assert_awaited_once()

    async def test_stop(self):
        await self.add()
        self.stop.set()
        await self.poll()
        self.bot.send_message.assert_not_awaited()
