"""Serve the built Mini App after all API routes, behind the host's Nginx."""
from pathlib import Path

from fastapi.staticfiles import StaticFiles

from api.main import app

root = Path(__file__).resolve().parents[1]
static = root / "static"
if not static.is_dir():
    static = root / "frontend" / "dist"
app.mount("/", StaticFiles(directory=static, html=True), name="frontend")
