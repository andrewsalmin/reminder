FROM python:3.12-slim-bookworm
WORKDIR /app
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
COPY requirements.txt .
RUN pip install --timeout 120 --no-cache-dir --only-binary=:all: -r requirements.txt
COPY . .
RUN chmod -R a+rX /app
USER 10001:10001
RUN python -c "import receiver, sender, migrate; from timezonefinder import TimezoneFinder; assert TimezoneFinder().timezone_at(lat=56.84,lng=60.61)=='Asia/Yekaterinburg'"
CMD ["python","receiver.py"]
