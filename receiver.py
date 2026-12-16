import asyncio
from os import getenv

from aiogram import Bot, Dispatcher, F
from aiogram.filters import MagicData, StateFilter
from aiogram.fsm.storage.memory import MemoryStorage
from dotenv import load_dotenv

from handlers import register_handlers
from handlers.set_timezone_handlers import TimezoneSetupStates, start
from middlewares.db import DbConnectionMiddleware
from utils.db import create_db_pool
from utils.logger import setup_logger

logger = setup_logger()

def build_dispatcher(pool) -> Dispatcher:
    dp = Dispatcher(storage=MemoryStorage())
    # Registration must run before any command filter, including /cancel.
    dp.message.outer_middleware(DbConnectionMiddleware(pool))
    dp.message.register(start, MagicData(F.needs_timezone), ~StateFilter(TimezoneSetupStates))
    register_handlers(dp)
    return dp


async def main() -> None:
    load_dotenv()
    token = getenv('TELEGRAM_BOT_TOKEN')
    db_dsn = getenv('DATABASE_URL')

    if not all([token, db_dsn]):
        logger.error('Отсутствуют необходимые переменные окружения ⚠️')
        raise SystemExit(1)

    bot = Bot(token=token)
    async with create_db_pool(db_dsn) as pool:
        dp = build_dispatcher(pool)
        await dp.start_polling(bot)

if __name__ == '__main__':
    asyncio.run(main())