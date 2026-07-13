# Video ASR Pipeline

Full-stack project for uploading course videos, generating Thai transcripts with OpenAI, and analyzing transcript quality/relevance.

## Tech Stack

- Frontend: Next.js 16 + React 19
- Backend: FastAPI + SQLAlchemy
- Database: PostgreSQL 15
- Media processing: FFmpeg, with frame extraction offloaded to a Rust service in Docker
- AI: OpenAI (`gpt-4o-transcribe`, `gpt-4o`)

## Project Structure

```text
.
|-- api.py                  # FastAPI application and endpoints
|-- database.py             # SQLAlchemy engine/session setup
|-- models.py               # Database models: Course, Video, Comment
|-- pipeline.py             # Audio extraction, transcription, analysis, frame extraction adapter
|-- docker-compose.yml      # Multi-service local stack
|-- Dockerfile              # Backend image
|-- frame-extractor-rs/     # Rust microservice for frame extraction
|-- frontend/               # Next.js app
|-- videos/                 # Uploaded video files
`-- texts/                  # Generated transcript files
```

## Features

- Create and browse courses
- Upload videos under each course
- Stream uploaded videos
- Extract evenly spaced frames from videos
- Add comments per video
- Transcribe video audio to Thai text
- Analyze transcript content and return summary

## Prerequisites

- Docker Desktop (recommended)
- Or local tools:
  - Python 3.11+
  - Node.js 22+
  - PostgreSQL 15+
  - FFmpeg

## Environment Variables

Create `.env` in the project root:

```env
OPENAI_API_KEY=your_openai_api_key
# Optional when running backend outside docker:
# DATABASE_URL=postgresql://user:password@localhost:5433/borntodev_db
```

## Run with Docker (Recommended)

1. Build and start all services:

```bash
docker compose up --build
```

2. Open apps:

- Frontend: http://localhost:3000
- Backend API docs: http://localhost:8000/docs
- PostgreSQL host port: `5433`

The backend keeps the same frame extraction API, but delegates the heavy frame extraction step to the internal Rust service over HTTP.

3. Stop services:

```bash
docker compose down
```

4. Stop and remove DB volume (reset data):

```bash
docker compose down -v
```

## Run Locally Without Docker

### 1) Database

Start PostgreSQL and create a database named `borntodev_db`.

### 2) Backend

```bash
python -m venv .venv
# Windows PowerShell
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn api:app --reload --host 0.0.0.0 --port 8000
```

### 3) Frontend

```bash
cd frontend
npm install
npm run dev
```

## API Overview

Base URL: `http://localhost:8000`

- `POST /api/courses` - create course
- `GET /api/courses` - list courses
- `GET /api/courses/{course_id}` - get course detail
- `POST /api/courses/{course_id}/videos` - upload video file
- `GET /api/videos/stream/{filename}` - stream video
- `POST /api/videos/{video_id}/frames` - extract frames for a video
- `GET /api/videos/{video_id}/frames/{frame_filename}` - fetch an extracted frame
- `GET /api/videos/{video_id}` - get video + comments
- `POST /api/videos/{video_id}/comments` - add comment
- `POST /api/videos/{video_id}/transcribe` - generate transcript
- `POST /api/videos/{video_id}/analyze` - analyze transcript

Interactive docs:

- Swagger UI: `/docs`
- ReDoc: `/redoc`

## Typical Workflow

1. Create a course.
2. Upload one or more videos to that course.
3. Open a video page and add comments.
4. Trigger transcription.
5. Trigger analysis to check relevance/outdated topics.

## Troubleshooting

- Frontend container exits with `exec format error`:
  - Rebuild images with no cache:
    ```bash
    docker compose build --no-cache
    docker compose up
    ```

- Backend cannot connect to DB:
  - Confirm DB container is healthy:
    ```bash
    docker compose ps
    ```
  - Check backend logs:
    ```bash
    docker compose logs backend
    ```

- OpenAI key error (`OPENAI_API_KEY is not set`):
  - Ensure `.env` exists in root and contains a valid key.

## Notes

- Uploaded videos are stored in `videos/`.
- Extracted frames are stored in `frames/`.
- Generated transcripts are stored in `texts/`.
- Database schema is created automatically by backend startup.
- If `FRAME_EXTRACTOR_URL` is unset, the backend falls back to the original in-process Python frame extraction path.
