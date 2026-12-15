import asyncio
import hmac
import json
import os
import secrets
import time
import unittest
from unittest.mock import AsyncMock
from datetime import UTC, datetime, timedelta
from urllib.parse import urlencode
from uuid import uuid4
from zoneinfo import ZoneInfo

import asyncpg
from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials

from api import main
from api.auth import verify_launch
from migrate import migrate
from sender import send_due_reminders
from utils.scheduling import resolve_time, suggest

TOKEN = '123:offline'


def signed(age=0):
    fields = {'auth_date': str(int(time.time()) - age), 'user': json.dumps({'id': 321})}
    key = hmac.digest(b'WebAppData', TOKEN.encode(), 'sha256')
    content = '\n'.join(f'{k}={v}' for k, v in fields.items())
    fields['hash'] = hmac.digest(key, content.encode(), 'sha256').hex()
    return urlencode(fields)


class InputTests(unittest.TestCase):
    def test_auth(self):
        data = signed()
        self.assertEqual(verify_launch(data, TOKEN)['id'], 321)
        for invalid in [data.replace('321', '123'), signed(400), signed(-80), data+'&user=x', '']:
            with self.assertRaises(HTTPException):
                verify_launch(invalid, TOKEN)

    def test_input(self):
        zone = 'Asia/Yekaterinburg'
        now = datetime(2026, 12, 15, 23, 45, tzinfo=ZoneInfo(zone))
        for text, day, clock in [
            ('Завтра в 18:00 купить хлеб', 16, '18:00'),
            ('В пятницу купить хлеб', 18, None),
            ('через 30 минут купить хлеб', 16, '00:15'),
            ('через час купить хлеб', 16, '00:45'),
            ('послезавтра в 12:00 купить хлеб', 17, '12:00'),
            ('19:00 купить хлеб', 16, '19:00'),
            ('tomorrow at 09:15 купить хлеб', 16, '09:15')
        ]:
            result = suggest(text, zone, now)
            self.assertEqual((result['date'].day, result['time'], result['text']), (day, clock, 'купить хлеб'))
        self.assertIsNone(suggest('купить хлеб', zone, now))

    def test_invalid_local_time(self):
        with self.assertRaisesRegex(ValueError, 'перевода'):
            resolve_time(datetime(2030, 3, 31, 2, 30), 'Europe/Berlin')
        with self.assertRaisesRegex(ValueError, 'дважды'):
            resolve_time(datetime(2030, 10, 27, 2, 30), 'Europe/Berlin')


@unittest.skipUnless(os.getenv('TEST_DATABASE_URL'), 'Set TEST_DATABASE_URL')
class ApiTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        dsn = os.environ['TEST_DATABASE_URL']
        schema = 'test_' + secrets.token_hex(8)
        db = await asyncpg.connect(dsn)
        self.addAsyncCleanup(db.close)
        await db.execute(f'CREATE SCHEMA {schema}')
        self.addAsyncCleanup(db.execute, f'DROP SCHEMA {schema} CASCADE')
        await db.execute(f'SET search_path TO {schema}')
        await migrate(db)
        main.app.state.token = TOKEN
        pool = await asyncpg.create_pool(dsn, min_size=1, max_size=2, server_settings={'search_path': schema})
        self.addAsyncCleanup(pool.close)
        main.app.state.pool = pool
        session = await main.authorize(main.Launch(init_data=signed()))
        self.user = await main.current_user(HTTPAuthorizationCredentials(scheme='Bearer', credentials=session['token']))

    async def test_create_edit_delete(self):
        user = self.user
        other = {'id': user['id'] + 1, 'timezone': 'UTC'}
        fields = dict(local=datetime.now(UTC).replace(tzinfo=None) + timedelta(days=1), timezone='UTC')
        body = main.Create(**fields, text='test', request_id=uuid4())
        result = await main.create(body, user)
        self.assertEqual(await main.create(body, user), result)
        self.assertEqual(len((await main.reminders(user))['items']), 1)
        self.assertFalse((await main.reminders(other))['items'])
        edit = main.Change(**fields, text='changed', version=1)
        with self.assertRaises(HTTPException):
            await main.edit(result['id'], edit, other)
        await main.edit(result['id'], edit, user)
        with self.assertRaises(HTTPException):
            await main.edit(result['id'], edit, user)
        selection = [main.Selection(**result, version=2)]
        with self.assertRaises(HTTPException):
            await main.remove(selection, other)
        self.assertEqual(await main.remove(selection, user), {'deleted': 1})

    async def test_sender_and_stale_selection(self):
        pool = main.app.state.pool
        user = self.user
        fields = dict(local=datetime.now(UTC).replace(tzinfo=None) + timedelta(hours=1), timezone='UTC')
        first = await main.create(main.Create(**fields, text='первое', request_id=uuid4()), user)
        second = await main.create(main.Create(**fields, text='второе', request_id=uuid4()), user)
        selection = [main.Selection(**row, version=1) for row in (first, second)]
        await main.edit(first['id'], main.Change(**fields, version=1, text='изменено'), user)
        with self.assertRaises(HTTPException):
            await main.remove(selection, user)
        self.assertEqual(len((await main.reminders(user))['items']), 2)
        await pool.execute("UPDATE reminders SET remind_at=now() WHERE id=$1", first['id'])
        bot = AsyncMock()
        async with pool.acquire() as conn:
            await send_due_reminders(bot, conn, asyncio.Event())
        bot.send_message.assert_awaited_once()
        self.assertEqual(bot.send_message.call_args.kwargs['chat_id'], 321)
        self.assertIn('изменено', bot.send_message.call_args.kwargs['text'])
        with self.assertRaises(HTTPException):
            await main.remove([main.Selection(**first, version=2)], user)

    async def test_history(self):
        pool = main.app.state.pool
        await pool.execute("""
            INSERT INTO reminders(user_id,text,remind_at,sent,failed_at)
            VALUES ($1,'legacy',now()-interval '2 days',true,NULL),
                   ($1,'failed',now()-interval '1 day',false,now()-interval '1 hour'),
                   ($1,'pending',now()+interval '2 days',false,NULL),
                   ($1,'due',now(),false,NULL)
        """, self.user['id'])
        old = await main.history(self.user)
        self.assertEqual([r['text'] for r in old], ['failed','legacy'])
        self.assertIsNone(old[1]['sent_at'])
        async with pool.acquire() as db:
            await send_due_reminders(AsyncMock(), db, asyncio.Event())
        ids = [r['id'] for r in old]
        other = {'id':self.user['id']+1}
        self.assertEqual(await main.history(other), [])
        self.assertEqual(await main.delete_history(ids, other), {'deleted':0})
        pending = (await main.reminders(self.user))['items'][0]
        self.assertEqual(await main.delete_history(ids+[pending['id']], self.user), {'deleted':2})
        remaining = await main.history(self.user)
        self.assertEqual(len(remaining), 1)
        self.assertIsNotNone(remaining[0]['sent_at'])
        self.assertEqual((await main.reminders(self.user))['items'], [pending])

    async def test_timezone_modes(self):
        pool = main.app.state.pool
        when = datetime.now(UTC) + timedelta(days=2)
        await main.create(main.Create(local=when.replace(tzinfo=None), timezone='UTC',
                                      text='test', request_id=uuid4()), self.user)
        with self.assertRaises(HTTPException):
            await main.timezone('Europe/Moscow', self.user, 'empty')
        await main.timezone('Europe/Moscow', self.user, 'local', 'UTC')
        row = await pool.fetchrow('SELECT remind_at, version FROM reminders')
        self.assertEqual(row['remind_at'], when - timedelta(hours=3))
        self.assertEqual(row['version'], 2)
        with self.assertRaises(HTTPException):
            await main.timezone('Asia/Yekaterinburg', self.user, 'local', 'UTC')
        await main.timezone('Asia/Yekaterinburg', self.user, 'instant', 'Europe/Moscow')
        self.assertEqual(await pool.fetchval('SELECT remind_at FROM reminders'), row['remind_at'])

    async def test_timezone_rejects_past_without_partial_changes(self):
        pool = main.app.state.pool
        await pool.execute("""
            INSERT INTO reminders(user_id, text, remind_at)
            VALUES ($1, 'soon', now()+interval '1 hour'), ($1, 'later', now()+interval '2 days')
        """, self.user['id'])
        with self.assertRaises(HTTPException):
            await main.timezone('Asia/Yekaterinburg', self.user, 'local')
        self.assertEqual(await pool.fetchval('SELECT timezone FROM users'), 'UTC')
        self.assertEqual(await pool.fetchval('SELECT max(version) FROM reminders'), 1)

    async def test_preserve_zone_and_expire_session(self):
        pool = main.app.state.pool
        await main.timezone('Asia/Yekaterinburg', self.user)
        session = await main.authorize(main.Launch(init_data=signed(), timezone='Europe/Moscow'))
        self.assertEqual(session['timezone'], 'Asia/Yekaterinburg')
        await pool.execute("UPDATE web_sessions SET expires_at=now()")
        with self.assertRaises(HTTPException):
            await main.current_user(HTTPAuthorizationCredentials(scheme='Bearer', credentials=session['token']))
