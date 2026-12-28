# Chat (chat_sib)

Monorepo for a real-time web chat: **global room**, **private messaging**, **JWT authentication**, **file uploads**, **WebSockets**, and **moderation** (roles, public bans, pinned messages).

## Layout

| Directory | Role |
|-----------|------|
| [`backend/`](backend/) | FastAPI API, SQLAlchemy models, Alembic migrations, WebSocket hub |
| [`frontend/`](frontend/) | React + TypeScript + Vite + Tailwind SPA |
| [`android/`](android/) | Kotlin + Jetpack Compose client (auth, global/private chat, media, voice, search, moderation) |

See **[`architecture.mdc`](architecture.mdc)** for a full architecture description (stack, data flow, modules, and configuration).

## Documentation

- **Android client (implemented features):** [`docs/android-client.md`](docs/android-client.md)
- **Voice / waveform requirements:** [`docs/voice-messaging-requirements.md`](docs/voice-messaging-requirements.md)

## Quick start

**Backend** (from repo root):

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env          # edit DATABASE_URL* and SECRET_KEY
alembic upgrade head
uvicorn app.main:app --reload
```

API: `http://127.0.0.1:8000` · OpenAPI: `/docs`

**Frontend**:

```bash
cd frontend
npm install
npm run dev -- --host
```

Dev UI: `http://127.0.0.1:5173` — Vite proxies `/api`, `/auth`, `/upload`, `/uploads`, and `/ws` to the backend on port 8000.

**Android** (emulator; API must listen on `0.0.0.0:8000` or host port forwarded):

```bash
cd android
./gradlew :app:assembleDebug
```

Open the project in Android Studio and run on an emulator. Debug builds use `http://10.0.2.2:8000` (emulator → host `localhost:8000`). See [`android/README.md`](android/README.md).

## Docker

PostgreSQL, the API (with migrations on startup), and an **nginx** front serving the built SPA and proxying `/api`, `/auth`, `/upload`, `/uploads`, `/ws`, and `/docs` to the backend.

```bash
cp compose.env.example compose.env
# Edit compose.env: set SECRET_KEY (≥ 32 characters)
docker compose --env-file compose.env up --build
```

Open **`http://localhost:8080`** (override with `HTTP_PORT` in `compose.env`). Uploads and the database persist in Docker volumes (`uploads`, `pgdata`).

## GitHub and Docker Hub

**Push the project to GitHub** (one-time):

```bash
git init   # if this folder is not already a repo
git remote add origin https://github.com/YOUR_ORG/chat_sib.git
git branch -M main
git add -A && git commit -m "Initial commit"
git push -u origin main
```

Use SSH (`git@github.com:YOUR_ORG/chat_sib.git`) if you prefer SSH keys.

**Publish images from GitHub to Docker Hub**: the workflow [`.github/workflows/docker-publish.yml`](.github/workflows/docker-publish.yml) builds `backend/` and `frontend/` and pushes:

- `YOUR_DOCKERHUB_USER/chat_sib-backend`
- `YOUR_DOCKERHUB_USER/chat_sib-frontend`

**Repository secrets** (GitHub → *Settings* → *Secrets and variables* → *Actions*):

| Secret | Value |
|--------|--------|
| `DOCKERHUB_USERNAME` | Your Docker Hub username or organization name |
| `DOCKERHUB_TOKEN` | A [Docker Hub access token](https://docs.docker.com/security/for-developers/access-tokens/) (not your account password) |

Runs on every push to **`main`**, on **`v*`** tags (semver tags on images), and on **workflow dispatch**. Images are tagged with `latest` (main only), short Git SHA, and semver when you push a version tag.

**Pull locally** (after a successful run):

```bash
docker pull YOUR_DOCKERHUB_USER/chat_sib-backend:latest
docker pull YOUR_DOCKERHUB_USER/chat_sib-frontend:latest
```

Use those image names in your own compose or orchestration, or keep building from this repo with `docker compose ... up --build`.

## Configuration note

Environment variables for the API live in **`backend/.env`** (see `backend/.env.example`). If you previously used a `.env` at the repository root, move or copy it into `backend/`.

## Documentation

- Backend setup and API overview: [`backend/README.md`](backend/README.md)
- Frontend scripts and env: [`frontend/README.md`](frontend/README.md)
- Android emulator/device setup: [`android/README.md`](android/README.md)
- Architecture (full): [`architecture.mdc`](architecture.mdc)

## Версионирование и релиз

Версия приложения задана в нескольких местах и используется для тегирования Docker-образов и отображения в API.

### Где задана версия

- **Backend**: [`backend/app/core/config.py`](backend/app/core/config.py) — переменная `app_version: str = "1.0.0"` (читается из переменной окружения `APP_VERSION`).
- **Frontend**: [`frontend/package.json`](frontend/package.json) — поле `version` (экспортируется в приложении через `import.meta.env.VITE_APP_VERSION` с fallback на значение из `package.json`).

### Как выполнить релиз

1.  **Обновить версию** в файлах:
    -   `backend/app/core/config.py` (поправить `app_version`).
    -   `frontend/package.json` (поправить `version`).
2.  **Закоммитить изменения** (опционально, можно использовать только тег).
3.  **Создать git tag** в формате `v*` (например, `v1.1.0`) и запушить его:
    ```bash
    git tag v1.1.0
    git push origin v1.1.0
    ```
4.  **CI/CD**: GitHub Actions workflow [`.github/workflows/docker-publish.yml`](.github/workflows/docker-publish.yml) автоматически соберет Docker-образы с тегами, соответствующими версии (например, `1.1.0`, `1.1`, `latest`), и опубликует их в Docker Hub.

### Как проверить версию

-   **Backend**:
    -   Endpoint `GET /health`: возвращает JSON вида `{"status": "ok", "version": "1.1.0"}`.
    -   OpenAPI документация `/docs`: версия отображается в заголовке.
    -   Docker образ: `docker inspect <image_name> --format '{{.Config.Labels}}'` покажет метку `org.opencontainers.image.version`.
-   **Frontend**:
    -   В собранном приложении версия доступна через `import.meta.env.VITE_APP_VERSION` (можно отобразить в UI или использовать для отладки).

### Фиксация версии при деплое

При использовании Docker Compose укажите версию в файле `compose.env`:

```env
APP_VERSION=1.1.0
```

Эта переменная используется в [`docker-compose.yml`](docker-compose.yml) для тегирования образов и передачи в `build.args`.

### Переменные окружения

-   **Backend**: `APP_VERSION` — задает версию приложения (используется в `/health` и OpenAPI).
-   **Frontend**: `VITE_APP_VERSION` — задает версию приложения для фронтенда (используется для отображения или логирования; если не задана, используется версия из `package.json`).


</diff>
</apply_diff>