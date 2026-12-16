import os
from contextlib import asynccontextmanager
from datetime import datetime
from functools import lru_cache
from typing import Annotated, Literal
from uuid import UUID
from zoneinfo import ZoneInfo, available_timezones

from fastapi import Depends, FastAPI, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field, PositiveInt, StringConstraints

from api.auth import digest, login, verify_launch
from utils.db import add_user_reminder, create_db_pool, delete_user_reminder
from utils.scheduling import resolve_time, suggest


@asynccontextmanager
async def lifespan(app):
    app.state.token = os.environ["TELEGRAM_BOT_TOKEN"]
    async with create_db_pool(os.environ["DATABASE_URL"]) as pool:
        app.state.pool = pool
        yield


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
ZONES = available_timezones()
Zone = Annotated[str, StringConstraints(max_length=100)]
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]


class Launch(BaseModel):
    init_data: str = Field(max_length=16384)
    timezone: Zone = "UTC"


class Input(BaseModel):
    text: Text


class Reminder(Input):
    local: datetime
    timezone: Zone


class Create(Reminder):
    request_id: UUID


class Change(Reminder):
    version: PositiveInt


class Selection(BaseModel):
    id: PositiveInt
    version: PositiveInt


class Coordinates(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)


@app.post("/api/v1/auth/telegram")
async def authorize(body: Launch):
    user = verify_launch(body.init_data, app.state.token)
    return await login(app.state.pool, user, body.timezone if body.timezone in ZONES else "UTC")


async def current_user(credentials: Annotated[HTTPAuthorizationCredentials, Depends(HTTPBearer())]):
    user = await app.state.pool.fetchrow("""
        SELECT u.id, u.timezone FROM users u JOIN web_sessions s ON s.user_id=u.id
        WHERE s.token_hash=$1 AND s.expires_at > now()
    """, digest(credentials.credentials))
    if not user:
        raise HTTPException(401, "Откройте приложение заново в Telegram")
    return user


User = Annotated[dict, Depends(current_user)]


@app.get("/api/v1/reminders")
async def reminders(user: User):
    rows = await app.state.pool.fetch("""
        SELECT id, text, remind_at, version, retry_at FROM reminders
        WHERE user_id=$1 AND NOT sent AND failed_at IS NULL ORDER BY remind_at, id
    """, user["id"])
    return {"timezone": user["timezone"], "items": [dict(row) for row in rows]}


@app.get("/api/v1/history")
async def history(user: User):
    rows = await app.state.pool.fetch("""
        SELECT id, text, remind_at, sent_at, failed_at FROM reminders
        WHERE user_id=$1 AND (sent OR failed_at IS NOT NULL)
        ORDER BY COALESCE(sent_at, failed_at, remind_at) DESC, id DESC
    """, user["id"])
    return [dict(row) for row in rows]


@app.post("/api/v1/history/delete")
async def delete_history(ids: Annotated[list[PositiveInt], Field(min_length=1)], user: User):
    # Delete only the entries shown when the user confirmed, even during delivery.
    rows = await app.state.pool.fetch("""
        DELETE FROM reminders WHERE user_id=$1 AND id=ANY($2::int[])
        AND (sent OR failed_at IS NOT NULL) RETURNING id
    """, user["id"], ids)
    return {"deleted": len(rows)}


def scheduled(body, user):
    if body.timezone != user["timezone"]:
        raise HTTPException(409, "Часовой пояс изменился. Откройте форму заново")
    try:
        return resolve_time(body.local, body.timezone)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@app.post("/api/v1/reminders", status_code=201)
async def create(body: Create, user: User):
    instant = scheduled(body, user)
    result = await add_user_reminder(user["id"], body.text, instant, app.state.pool, body.request_id)
    if result is None:
        result = await app.state.pool.fetchval(
            "SELECT id FROM reminders WHERE user_id=$1 AND request_id=$2 AND text=$3 AND remind_at=$4",
            user["id"], body.request_id, body.text, instant)
        if result is None:
            raise HTTPException(409, "Запрос уже обработан")
    return {"id": result}


@app.patch("/api/v1/reminders/{rid}")
async def edit(rid: int, body: Change, user: User):
    result = await app.state.pool.fetchval("""
        UPDATE reminders SET text=$1, remind_at=$2, version=version+1, attempts=0, retry_at=NULL
        WHERE id=$3 AND user_id=$4 AND version=$5 AND NOT sent AND failed_at IS NULL
        RETURNING id
    """, body.text, scheduled(body, user), rid, user["id"], body.version)
    if not result:
        raise HTTPException(409, "Напоминание изменено или уже отправлено")
    return {"id": result}


@app.post("/api/v1/reminders/delete")
async def remove(body: Annotated[list[Selection], Field(min_length=1)], user: User):
    async with app.state.pool.acquire() as conn, conn.transaction():
        rows = await delete_user_reminder({s.id: s.version for s in body}, user["id"], conn)
        if len(rows) != len(body):
            raise HTTPException(409, "Список изменился. Проверьте напоминания ещё раз")
    return {"deleted": len(rows)}


@app.post("/api/v1/suggest")
def preview(body: Input, user: User):
    return suggest(" ".join(body.text.split()), user["timezone"])


@app.get("/api/v1/zones")
def zones(user: User):
    return sorted(ZONES)


@lru_cache(maxsize=1)
def finder():
    from timezonefinder import TimezoneFinder

    return TimezoneFinder()


@app.post("/api/v1/locate")
def locate(body: Coordinates, user: User):
    return finder().timezone_at(**body.model_dump())


@app.put("/api/v1/timezone")
async def timezone(zone: Zone, user: User, mode: Literal["instant", "local", "empty"] = "instant",
                   source: Zone | None = None):
    if zone not in ZONES:
        raise HTTPException(422, "Неизвестный часовой пояс")
    async with app.state.pool.acquire() as conn, conn.transaction():
        old = await conn.fetchval("SELECT timezone FROM users WHERE id=$1 FOR UPDATE", user["id"])
        if old == zone:
            await conn.execute("UPDATE users SET timezone_configured=TRUE WHERE id=$1", user["id"])
            return zone
        if old != (source or user["timezone"]):
            raise HTTPException(409, "Часовой пояс изменился. Обновите список и повторите выбор")
        if mode != "instant":
            rows = await conn.fetch("""
                SELECT id, remind_at FROM reminders
                WHERE user_id=$1 AND NOT sent AND failed_at IS NULL AND retry_at IS NULL
                  AND remind_at > statement_timestamp()
                ORDER BY remind_at, id FOR UPDATE
            """, user["id"])
            if mode == "empty" and rows:
                raise HTTPException(409, "Появились напоминания. Обновите список и повторите выбор")
            changes = []
            for row in rows:
                wall = row["remind_at"].astimezone(ZoneInfo(old)).replace(tzinfo=None)
                try:
                    target = resolve_time(wall, zone)
                except ValueError as exc:
                    raise HTTPException(422, f"Не удалось перенести {wall:%d.%m.%Y %H:%M}. {exc}") from exc
                if target != row["remind_at"]:
                    changes.append((target, row["id"]))
            if changes:
                await conn.executemany(
                    "UPDATE reminders SET remind_at=$1, version=version+1 WHERE id=$2", changes)
        await conn.execute("UPDATE users SET timezone=$1, timezone_configured=TRUE WHERE id=$2", zone, user["id"])
    return zone
