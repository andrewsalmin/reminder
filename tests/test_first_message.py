"""Exercise the real dispatcher and PostgreSQL with Telegram requests mocked."""
import os
import secrets
import unittest
from pathlib import Path
from unittest.mock import AsyncMock

import asyncpg
from aiogram import Bot
from aiogram.fsm.storage.memory import MemoryStorage
from aiogram.types import Update

from keyboards.keyboards import set_timezone_kb
from migrate import migrate
from receiver import build_dispatcher
from utils.misc import cities, commands


@unittest.skipUnless(os.getenv('TEST_DATABASE_URL'), 'Set TEST_DATABASE_URL for PostgreSQL tests')
class FirstMessageTest(unittest.IsolatedAsyncioTestCase):
    async def test_first_message_and_returning_users(self):
        dsn = os.environ['TEST_DATABASE_URL']
        schema = 'test_' + secrets.token_hex(8)
        conn = await asyncpg.connect(dsn)
        self.addAsyncCleanup(conn.close)
        await conn.execute(f'CREATE SCHEMA {schema}')
        self.addAsyncCleanup(conn.execute, f'DROP SCHEMA {schema} CASCADE')
        await conn.execute(f'SET search_path TO {schema}')
        initial = Path(__file__).resolve().parents[1] / 'migrations' / '001_initial.sql'
        await conn.execute(initial.read_text(encoding='utf8'))
        await conn.execute("""
            INSERT INTO users(telegram_id, timezone) VALUES (100, 'Europe/Moscow'), (101, 'UTC')
        """)
        await migrate(conn)
        pool = await asyncpg.create_pool(
            dsn, min_size=1, max_size=2, server_settings={'search_path': schema},
        )
        self.addAsyncCleanup(pool.close)
        dp = build_dispatcher(pool)
        self.addAsyncCleanup(dp.fsm.close)
        session = AsyncMock()
        bot = Bot('123:offline', session=session)
        sequence = 0

        async def send(uid, text, replies=1):
            nonlocal sequence
            sequence += 1
            session.reset_mock()
            update = Update.model_validate({
                'update_id': sequence,
                'message': {
                    'message_id': sequence, 'date': 1700000000, 'text': text,
                    'from': {'id': uid, 'is_bot': False, 'first_name': 'Test'},
                    'chat': {'id': uid, 'type': 'private'},
                },
            }, context={'bot': bot})
            await dp.feed_update(bot, update)
            self.assertEqual(session.await_count, replies)
            return session.await_args.args[1]

        inputs = ['/start', '/help', '/cancel', '/show_timezone', '/show_all_reminders',
                  '/set_timezone', '/delete_all_reminders', '/unknown', 'Завтра 12:00 встреча']
        for uid, text in enumerate(inputs, 1):
            with self.subTest(text=text):
                reply = await send(uid, text)
                self.assertEqual(reply.reply_markup, set_timezone_kb)
                self.assertIn('часовой пояс', reply.text)
        self.assertEqual(await conn.fetchval('SELECT count(*) FROM users'), len(inputs) + 2)
        self.assertEqual(await conn.fetchval('SELECT count(*) FROM reminders'), 0)

        await send(1, commands['choose_city'])
        await send(1, '/cancel')
        self.assertEqual((await send(1, '/help')).reply_markup, set_timezone_kb)

        # A restart loses all FSM data while keeping PostgreSQL intact.
        await send(4, commands['choose_city'])
        await dp.fsm.storage.close()
        dp.fsm.storage = MemoryStorage()
        reply = await send(4, 'Завтра 12:00 встреча')
        self.assertEqual(reply.reply_markup, set_timezone_kb)
        self.assertEqual(await conn.fetchval('SELECT count(*) FROM reminders'), 0)
        await send(2, '/help')
        await send(3, '/help')

        await send(2, commands['choose_city'])
        await send(2, cities['Yekaterinburg'])
        self.assertIn('Asia/Yekaterinburg', (await send(2, '/show_timezone')).text)
        self.assertIn('Чтобы создать напоминание', (await send(2, '/help')).text)
        await send(3, commands['use_utc'])
        await dp.fsm.storage.close()
        dp.fsm.storage = MemoryStorage()
        self.assertIn('Asia/Yekaterinburg', (await send(2, '/show_timezone')).text)
        self.assertIn('UTC', (await send(3, '/show_timezone')).text)
        self.assertIn('UTC', (await send(101, '/show_timezone')).text)
        self.assertIn('Europe/Moscow', (await send(100, '/show_timezone')).text)
        self.assertEqual((await send(100, '/start')).reply_markup, set_timezone_kb)

        await conn.execute("""
            INSERT INTO reminders(user_id, text, remind_at)
            SELECT id, 'first', now()+interval '1 day' FROM users WHERE telegram_id=2
        """)
        await send(2, '/delete_nearest_reminder', replies=2)
        await conn.execute("UPDATE reminders SET version=version+1, text='changed'")
        self.assertIn('Список изменился', (await send(2, commands['delete'])).text)
        self.assertEqual(await conn.fetchval('SELECT text FROM reminders'), 'changed')
        await send(2, '/delete_all_reminders', replies=2)
        await send(2, commands['delete'])
        self.assertEqual(await conn.fetchval('SELECT count(*) FROM reminders'), 0)
