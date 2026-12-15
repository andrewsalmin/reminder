FROM node:24-alpine AS frontend
WORKDIR /ui
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm test && npm run build

FROM python:3.12-slim-bookworm AS backend
WORKDIR /app
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
COPY requirements.txt .
RUN pip install --timeout 120 --no-cache-dir --only-binary=:all: -r requirements.txt
COPY receiver.py sender.py migrate.py ./
COPY migrations/ migrations/
COPY api/ api/
COPY handlers/ handlers/
COPY keyboards/ keyboards/
COPY middlewares/ middlewares/
COPY utils/ utils/
RUN chmod -R a+rX /app
USER 10001:10001
RUN python -c "import receiver, sender, migrate, api.main; from timezonefinder import TimezoneFinder; assert TimezoneFinder().timezone_at(lat=56.84,lng=60.61)=='Asia/Yekaterinburg'"
CMD ["python","receiver.py"]

FROM backend AS web
COPY --from=frontend /ui/dist /app/static
CMD ["python", "-m", "uvicorn", "api.web:app", "--host", "0.0.0.0", "--port", "8000"]

FROM backend AS bot
