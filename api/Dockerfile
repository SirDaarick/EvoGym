FROM python:3.14-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app

COPY pyproject.toml ./
COPY app ./app
# tzdata: branch timezones (America/Mexico_City) need the IANA database in a slim image.
RUN pip install --no-cache-dir . tzdata

COPY alembic.ini ./
COPY migrations ./migrations

# Shown in the developer profile. Last, so a new commit does not rebuild the layers above.
ARG EVOGYM_VERSION=""
ENV EVOGYM_VERSION=$EVOGYM_VERSION

RUN useradd --system --no-create-home evogym
USER evogym

EXPOSE 8000

# Only Caddy reaches this port (internal Docker network), so its forwarded client IP is trusted.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log", "--proxy-headers", "--forwarded-allow-ips", "*"]
