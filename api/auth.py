import hashlib
import hmac
import json
import secrets
import time
from urllib.parse import parse_qsl

from fastapi import HTTPException


def verify_launch(raw: str, token: str) -> dict:
    try:
        pairs = parse_qsl(raw, keep_blank_values=True, strict_parsing=True, max_num_fields=40)
        fields = dict(pairs)
        if len(fields) != len(pairs):
            raise ValueError
        signature = fields.pop("hash")
        check = "\n".join(f"{k}={v}" for k, v in sorted(fields.items()))
        key = hmac.digest(b"WebAppData", token.encode(), "sha256")
        expected = hmac.digest(key, check.encode(), "sha256").hex()
        if not hmac.compare_digest(signature, expected):
            raise ValueError
        if not -30 <= time.time() - int(fields["auth_date"]) <= 300:
            raise ValueError
        user = json.loads(fields["user"])
        if type(user["id"]) is not int or user["id"] <= 0:
            raise ValueError
        return user
    except (ValueError, KeyError, TypeError):
        raise HTTPException(401, "Откройте приложение заново в Telegram") from None


def digest(token: str) -> bytes:
    return hashlib.sha256(token.encode()).digest()


async def login(pool, user, timezone):
    token = secrets.token_urlsafe(32)
    async with pool.acquire() as conn, conn.transaction():
        profile = await conn.fetchrow("""
            INSERT INTO users(telegram_id, username, timezone) VALUES($1,$2,$3)
            ON CONFLICT (telegram_id) DO UPDATE SET username=EXCLUDED.username
            RETURNING id, timezone
        """, user["id"], user.get("username"), timezone)
        await conn.execute("DELETE FROM web_sessions WHERE expires_at <= now()")
        await conn.execute("""
            INSERT INTO web_sessions VALUES($1,$2,now()+interval '12 hours')
        """, digest(token), profile["id"])
    return {"token": token, "timezone": profile["timezone"],
            "can_write": user.get("allows_write_to_pm", False)}
