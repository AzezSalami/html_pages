FROM python:3.13-alpine

RUN pip install --no-cache-dir --root-user-action=ignore aiohttp==3.14.5

COPY app /app
WORKDIR /app
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1

LABEL \
  io.hass.version="1.0.2" \
  io.hass.type="app" \
  io.hass.arch="aarch64|amd64"

CMD ["python3", "server.py"]
