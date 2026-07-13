import json
import os
import shutil
import tempfile
import time
from pathlib import Path
from fastapi import FastAPI, HTTPException, Depends, UploadFile, File, Form
from fastapi.responses import FileResponse, Response
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from sqlalchemy.orm import Session
from dotenv import load_dotenv
from typing import List, Optional
from pydantic import BaseModel

import pipeline
import models
import outline_template
from database import engine, get_db

app = FastAPI()


@app.on_event("startup")
def init_database():
    max_attempts = 20
    for attempt in range(1, max_attempts + 1):
        try:
            with engine.connect() as conn:
                conn.execute(text("SELECT 1"))
            models.Base.metadata.create_all(bind=engine)
            _run_lightweight_migrations()
            return
        except Exception as exc:
            if attempt == max_attempts:
                raise RuntimeError("Database is not ready after multiple retries") from exc
            time.sleep(2)

def _run_lightweight_migrations():
    """Add columns introduced after the initial schema. create_all() never
    alters existing tables, so we add the new SRT columns here idempotently.
    """
    statements = [
        "ALTER TABLE videos ADD COLUMN IF NOT EXISTS srt_text TEXT",
        "ALTER TABLE audio_chunks ADD COLUMN IF NOT EXISTS srt_segments TEXT",
    ]
    with engine.begin() as conn:
        for stmt in statements:
            conn.execute(text(stmt))

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

VIDEOS_DIR = Path("videos")
TEXTS_DIR = Path("texts")
FRAMES_DIR = Path("frames")
CHUNKS_DIR = Path("chunks")
DOCUMENTS_DIR = Path("documents")
SLIDES_DIR = Path("slides")
VIDEOS_DIR.mkdir(exist_ok=True)
TEXTS_DIR.mkdir(exist_ok=True)
FRAMES_DIR.mkdir(exist_ok=True)
CHUNKS_DIR.mkdir(exist_ok=True)
DOCUMENTS_DIR.mkdir(exist_ok=True)
SLIDES_DIR.mkdir(exist_ok=True)

# Long videos are split into chunks of this length (seconds) for transcription
CHUNK_SECONDS = 300

load_dotenv()
api_key = os.getenv("OPENAI_API_KEY")

# Pydantic models for request/response
class CourseCreate(BaseModel):
    title: str
    description: Optional[str] = None

class CommentCreate(BaseModel):
    text: str

class VideoResponse(BaseModel):
    id: int
    filename: str
    original_name: str
    has_transcript: bool
    transcript_text: Optional[str] = None
    has_srt: bool = False
    analysis_text: Optional[str] = None

    class Config:
        from_attributes = True

class CourseResponse(BaseModel):
    id: int
    title: str
    description: Optional[str] = None
    videos: List[VideoResponse] = []

    class Config:
        from_attributes = True

class CommentResponse(BaseModel):
    id: int
    text: str

    class Config:
        from_attributes = True

class FrameExtractionRequest(BaseModel):
    count: int

class FrameResponse(BaseModel):
    filename: str
    url: str

class FrameExtractionResponse(BaseModel):
    video_id: int
    count: int
    frames: List[FrameResponse]

class OutlineCreate(BaseModel):
    title: str
    days: int = 1

class OutlineSummary(BaseModel):
    id: int
    title: str

    class Config:
        from_attributes = True

class OutlineDetail(BaseModel):
    id: int
    title: str
    content: dict

class OutlineUpdate(BaseModel):
    title: Optional[str] = None
    content: dict

class OutlineAIFillRequest(BaseModel):
    topic: str
    days: int = 1
    instructions: Optional[str] = None

class ChunkResponse(BaseModel):
    id: int
    video_id: int
    chunk_index: int
    start_seconds: float
    end_seconds: float
    chunk_filename: str
    transcript_text: Optional[str] = None

    class Config:
        from_attributes = True

class DocumentResponse(BaseModel):
    id: int
    original_name: str
    page_count: int

    class Config:
        from_attributes = True

class SlideResponse(BaseModel):
    id: int
    document_id: int
    page_index: int
    image_url: str
    explanation: Optional[str] = None

class DocumentDetailResponse(BaseModel):
    id: int
    original_name: str
    page_count: int
    slides: List[SlideResponse]

@app.post("/api/courses", response_model=CourseResponse)
def create_course(course: CourseCreate, db: Session = Depends(get_db)):
    db_course = models.Course(title=course.title, description=course.description)
    db.add(db_course)
    db.commit()
    db.refresh(db_course)
    return db_course

@app.get("/api/courses", response_model=List[CourseResponse])
def get_courses(db: Session = Depends(get_db)):
    courses = db.query(models.Course).order_by(models.Course.created_at.desc()).all()
    return courses

@app.get("/api/courses/{course_id}", response_model=CourseResponse)
def get_course(course_id: int, db: Session = Depends(get_db)):
    course = db.query(models.Course).filter(models.Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=404, detail="Course not found")
    return course

@app.post("/api/courses/{course_id}/videos")
async def upload_video(course_id: int, file: UploadFile = File(...), db: Session = Depends(get_db)):
    course = db.query(models.Course).filter(models.Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=404, detail="Course not found")
    
    # Save file
    safe_filename = file.filename.replace(" ", "_")
    file_path = VIDEOS_DIR / safe_filename
    
    # Ensure unique filename
    counter = 1
    stem = file_path.stem
    suffix = file_path.suffix
    while file_path.exists():
        safe_filename = f"{stem}_{counter}{suffix}"
        file_path = VIDEOS_DIR / safe_filename
        counter += 1

    with open(file_path, "wb") as buffer:
        shutil.copyfileobj(file.file, buffer)

    db_video = models.Video(
        course_id=course_id,
        filename=safe_filename,
        original_name=file.filename
    )
    db.add(db_video)
    db.commit()
    db.refresh(db_video)
    
    return {"message": "Video uploaded successfully", "video_id": db_video.id}

@app.get("/api/videos/stream/{filename}")
def stream_video(filename: str):
    file_path = VIDEOS_DIR / filename
    if not file_path.exists() or not file_path.is_file():
        raise HTTPException(status_code=404, detail="Video not found")
    return FileResponse(file_path)

@app.post("/api/videos/{video_id}/frames", response_model=FrameExtractionResponse)
def extract_video_frames(video_id: int, payload: FrameExtractionRequest, db: Session = Depends(get_db)):
    if payload.count < 1:
        raise HTTPException(status_code=400, detail="Frame count must be at least 1")

    video = db.query(models.Video).filter(models.Video.id == video_id).first()
    if not video:
        raise HTTPException(status_code=404, detail="Video not found")

    file_path = VIDEOS_DIR / video.filename
    if not file_path.exists():
        raise HTTPException(status_code=404, detail="Video file not found on disk")

    frame_dir = FRAMES_DIR / f"video_{video_id}"
    if frame_dir.exists():
        shutil.rmtree(frame_dir)
    frame_dir.mkdir(parents=True, exist_ok=True)

    try:
        frame_paths = pipeline.extract_evenly_spaced_frames(str(file_path), payload.count, str(frame_dir))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))

    return FrameExtractionResponse(
        video_id=video_id,
        count=payload.count,
        frames=[
            FrameResponse(
                filename=frame_path.name,
                url=f"/api/videos/{video_id}/frames/{frame_path.name}",
            )
            for frame_path in frame_paths
        ],
    )

@app.get("/api/videos/{video_id}/frames", response_model=FrameExtractionResponse)
def list_video_frames(video_id: int, db: Session = Depends(get_db)):
    video = db.query(models.Video).filter(models.Video.id == video_id).first()
    if not video:
        raise HTTPException(status_code=404, detail="Video not found")

    frame_dir = FRAMES_DIR / f"video_{video_id}"
    if not frame_dir.exists():
        return FrameExtractionResponse(video_id=video_id, count=0, frames=[])

    frame_paths = sorted(frame_dir.glob("*.jpg")) + sorted(frame_dir.glob("*.png"))
    frames = [
        FrameResponse(
            filename=p.name,
            url=f"/api/videos/{video_id}/frames/{p.name}",
        )
        for p in frame_paths
    ]
    return FrameExtractionResponse(video_id=video_id, count=len(frames), frames=frames)

@app.get("/api/videos/{video_id}/frames/{frame_filename}")
def get_video_frame(video_id: int, frame_filename: str):
    if Path(frame_filename).name != frame_filename:
        raise HTTPException(status_code=400, detail="Invalid frame filename")

    frame_path = FRAMES_DIR / f"video_{video_id}" / frame_filename
    if not frame_path.exists() or not frame_path.is_file():
        raise HTTPException(status_code=404, detail="Frame not found")
    return FileResponse(frame_path)

@app.get("/api/videos/{video_id}")
def get_video(video_id: int, db: Session = Depends(get_db)):
    video = db.query(models.Video).filter(models.Video.id == video_id).first()
    if not video:
        raise HTTPException(status_code=404, detail="Video not found")
    
    comments = db.query(models.Comment).filter(models.Comment.video_id == video_id).order_by(models.Comment.created_at.desc()).all()
    
    return {
        "video": VideoResponse.model_validate(video),
        "comments": [CommentResponse.model_validate(c) for c in comments]
    }

@app.post("/api/videos/{video_id}/comments")
def add_comment(video_id: int, comment: CommentCreate, db: Session = Depends(get_db)):
    video = db.query(models.Video).filter(models.Video.id == video_id).first()
    if not video:
        raise HTTPException(status_code=404, detail="Video not found")
        
    db_comment = models.Comment(video_id=video_id, text=comment.text)
    db.add(db_comment)
    db.commit()
    db.refresh(db_comment)
    return CommentResponse.model_validate(db_comment)

@app.post("/api/videos/{video_id}/transcribe")
def transcribe_video(video_id: int, db: Session = Depends(get_db)):
    if not api_key:
        raise HTTPException(status_code=500, detail="OPENAI_API_KEY is not set")
        
    video = db.query(models.Video).filter(models.Video.id == video_id).first()
    if not video:
        raise HTTPException(status_code=404, detail="Video not found")
        
    file_path = VIDEOS_DIR / video.filename
    if not file_path.exists():
        raise HTTPException(status_code=404, detail="Video file not found on disk")

    # Check duration — videos longer than one chunk (5 min) are split into chunks
    MAX_DIRECT_SECONDS = CHUNK_SECONDS
    try:
        duration = pipeline.get_video_duration_seconds(str(file_path))
    except Exception:
        duration = 0

    if duration > MAX_DIRECT_SECONDS:
        # Re-prepare: drop any previous transcript/SRT and existing chunks
        video.has_transcript = False
        video.transcript_text = None
        video.srt_text = None
        db.query(models.AudioChunk).filter(models.AudioChunk.video_id == video_id).delete()
        db.commit()

        chunk_dir = CHUNKS_DIR / f"video_{video_id}"
        if chunk_dir.exists():
            shutil.rmtree(chunk_dir)
        chunk_dir.mkdir(parents=True, exist_ok=True)

        try:
            with tempfile.TemporaryDirectory() as tmp:
                audio_path = Path(tmp) / "full_audio.mp3"
                pipeline.extract_audio_to_mp3(str(file_path), str(audio_path))
                chunks_info = pipeline.split_audio_into_chunks(
                    str(audio_path), str(chunk_dir), max_duration_seconds=CHUNK_SECONDS
                )
        except Exception as exc:
            raise HTTPException(status_code=500, detail=str(exc))

        db_chunks = []
        for chunk in chunks_info:
            db_chunk = models.AudioChunk(
                video_id=video_id,
                chunk_index=chunk["index"],
                start_seconds=chunk["start"],
                end_seconds=chunk["end"],
                chunk_filename=chunk["filename"],
            )
            db.add(db_chunk)
            db_chunks.append(db_chunk)
        db.commit()
        for c in db_chunks:
            db.refresh(c)

        return {
            "chunked": True,
            "chunks": [ChunkResponse.model_validate(c) for c in db_chunks],
        }
        
    # Direct transcription for short videos — single whisper-1 pass yields both
    # the transcript text and the timed segments, so the SRT matches it exactly.
    try:
        TEXTS_DIR.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory() as tmp:
            audio_path = Path(tmp) / "audio.mp3"
            pipeline.extract_audio_to_mp3(str(file_path), str(audio_path))
            transcript_text, segments = pipeline.transcribe_audio_segments(str(audio_path), api_key)

        srt_text = pipeline.build_srt(segments)

        (TEXTS_DIR / f"{Path(video.filename).stem}.txt").write_text(transcript_text, encoding="utf-8")

        video.has_transcript = True
        video.transcript_text = transcript_text
        video.srt_text = srt_text
        db.commit()

        return {
            "chunked": False,
            "message": "Transcription successful",
            "transcript": transcript_text,
            "has_srt": bool(srt_text),
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/api/videos/{video_id}/analyze")
def analyze_video(video_id: int, db: Session = Depends(get_db)):
    if not api_key:
        raise HTTPException(status_code=500, detail="OPENAI_API_KEY is not set")
        
    video = db.query(models.Video).filter(models.Video.id == video_id).first()
    if not video:
        raise HTTPException(status_code=404, detail="Video not found")
        
    if not video.transcript_text:
        raise HTTPException(status_code=400, detail="Video must be transcribed first")
        
    comments = db.query(models.Comment).filter(models.Comment.video_id == video_id).all()
    comment_texts = [c.text for c in comments]
        
    try:
        analysis = pipeline.analyze_transcript(video.transcript_text, api_key, comments=comment_texts)
        video.analysis_text = analysis
        db.commit()
        
        return {"analysis": analysis}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ── Audio chunk endpoints ─────────────────────────────────────────────────────

@app.get("/api/videos/{video_id}/chunks", response_model=List[ChunkResponse])
def get_chunks(video_id: int, db: Session = Depends(get_db)):
    video = db.query(models.Video).filter(models.Video.id == video_id).first()
    if not video:
        raise HTTPException(status_code=404, detail="Video not found")
    chunks = (
        db.query(models.AudioChunk)
        .filter(models.AudioChunk.video_id == video_id)
        .order_by(models.AudioChunk.chunk_index)
        .all()
    )
    return [ChunkResponse.model_validate(c) for c in chunks]


@app.post("/api/videos/{video_id}/chunks/{chunk_id}/transcribe")
def transcribe_chunk(video_id: int, chunk_id: int, db: Session = Depends(get_db)):
    if not api_key:
        raise HTTPException(status_code=500, detail="OPENAI_API_KEY is not set")

    chunk = (
        db.query(models.AudioChunk)
        .filter(models.AudioChunk.id == chunk_id, models.AudioChunk.video_id == video_id)
        .first()
    )
    if not chunk:
        raise HTTPException(status_code=404, detail="Chunk not found")

    chunk_path = CHUNKS_DIR / f"video_{video_id}" / chunk.chunk_filename
    if not chunk_path.exists():
        raise HTTPException(status_code=404, detail="Chunk audio file not found on disk")

    try:
        transcript, segments = pipeline.transcribe_audio_segments(str(chunk_path), api_key)
        # Shift the chunk's local times into absolute (whole-video) times
        offset = chunk.start_seconds or 0.0
        abs_segments = [
            {"start": s["start"] + offset, "end": s["end"] + offset, "text": s["text"]}
            for s in segments
        ]
        chunk.transcript_text = transcript
        chunk.srt_segments = json.dumps(abs_segments, ensure_ascii=False)
        db.commit()
        return {"chunk_id": chunk_id, "chunk_index": chunk.chunk_index, "transcript": transcript}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@app.post("/api/videos/{video_id}/chunks/merge")
def merge_chunks(video_id: int, db: Session = Depends(get_db)):
    video = db.query(models.Video).filter(models.Video.id == video_id).first()
    if not video:
        raise HTTPException(status_code=404, detail="Video not found")

    chunks = (
        db.query(models.AudioChunk)
        .filter(models.AudioChunk.video_id == video_id)
        .order_by(models.AudioChunk.chunk_index)
        .all()
    )
    if not chunks:
        raise HTTPException(status_code=404, detail="No chunks found for this video")

    untranscribed = [c for c in chunks if c.transcript_text is None]
    if untranscribed:
        raise HTTPException(
            status_code=400,
            detail=f"{len(untranscribed)} chunk(s) not yet transcribed",
        )

    merged = "\n\n".join(c.transcript_text for c in chunks)

    # Combine every chunk's absolute-timestamp segments into one SRT
    all_segments: List[dict] = []
    for c in chunks:
        if c.srt_segments:
            all_segments.extend(json.loads(c.srt_segments))
    all_segments.sort(key=lambda s: s["start"])
    srt_text = pipeline.build_srt(all_segments) if all_segments else None

    video.has_transcript = True
    video.transcript_text = merged
    video.srt_text = srt_text
    db.commit()

    return {"transcript": merged, "has_srt": bool(srt_text)}


@app.get("/api/videos/{video_id}/transcript.srt")
def download_srt(video_id: int, db: Session = Depends(get_db)):
    video = db.query(models.Video).filter(models.Video.id == video_id).first()
    if not video:
        raise HTTPException(status_code=404, detail="Video not found")
    if not video.srt_text:
        raise HTTPException(status_code=404, detail="No SRT available for this video")

    filename = f"video_{video_id}.srt"
    return Response(
        content=video.srt_text,
        media_type="application/x-subrip",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


# ── Outline endpoints ─────────────────────────────────────────────────────────

def _outline_detail(outline: models.Outline) -> OutlineDetail:
    return OutlineDetail(
        id=outline.id,
        title=outline.title,
        content=json.loads(outline.content),
    )


@app.get("/api/outlines", response_model=List[OutlineSummary])
def list_outlines(db: Session = Depends(get_db)):
    outlines = db.query(models.Outline).order_by(models.Outline.created_at.desc()).all()
    return [OutlineSummary.model_validate(o) for o in outlines]


@app.post("/api/outlines", response_model=OutlineDetail)
def create_outline(payload: OutlineCreate, db: Session = Depends(get_db)):
    if not payload.title.strip():
        raise HTTPException(status_code=400, detail="Title is required")
    content = outline_template.default_outline(payload.title.strip(), payload.days)
    db_outline = models.Outline(
        title=payload.title.strip(),
        content=json.dumps(content, ensure_ascii=False),
    )
    db.add(db_outline)
    db.commit()
    db.refresh(db_outline)
    return _outline_detail(db_outline)


@app.get("/api/outlines/{outline_id}", response_model=OutlineDetail)
def get_outline(outline_id: int, db: Session = Depends(get_db)):
    outline = db.query(models.Outline).filter(models.Outline.id == outline_id).first()
    if not outline:
        raise HTTPException(status_code=404, detail="Outline not found")
    return _outline_detail(outline)


@app.put("/api/outlines/{outline_id}", response_model=OutlineDetail)
def update_outline(outline_id: int, payload: OutlineUpdate, db: Session = Depends(get_db)):
    outline = db.query(models.Outline).filter(models.Outline.id == outline_id).first()
    if not outline:
        raise HTTPException(status_code=404, detail="Outline not found")
    if payload.title is not None and payload.title.strip():
        outline.title = payload.title.strip()
    outline.content = json.dumps(payload.content, ensure_ascii=False)
    db.commit()
    db.refresh(outline)
    return _outline_detail(outline)


@app.delete("/api/outlines/{outline_id}")
def delete_outline(outline_id: int, db: Session = Depends(get_db)):
    outline = db.query(models.Outline).filter(models.Outline.id == outline_id).first()
    if not outline:
        raise HTTPException(status_code=404, detail="Outline not found")
    db.delete(outline)
    db.commit()
    return {"message": "Outline deleted"}


@app.post("/api/outlines/{outline_id}/ai-fill", response_model=OutlineDetail)
def ai_fill_outline(outline_id: int, payload: OutlineAIFillRequest, db: Session = Depends(get_db)):
    if not api_key:
        raise HTTPException(status_code=500, detail="OPENAI_API_KEY is not set")

    outline = db.query(models.Outline).filter(models.Outline.id == outline_id).first()
    if not outline:
        raise HTTPException(status_code=404, detail="Outline not found")

    content = json.loads(outline.content)

    # Ensure the schedule has the requested number of days (seeded with default slots)
    schedule = content.setdefault("schedule", {"days": []})
    days_list = schedule.setdefault("days", [])
    while len(days_list) < payload.days:
        idx = len(days_list)
        label = f"วันที่ {idx + 1} (09.00 - 16.00 น.)"
        days_list.append({"label": label, "rows": outline_template.default_day_rows()})
    days_list = days_list[: payload.days]
    schedule["days"] = days_list

    time_slots = [[row.get("time", "") for row in day.get("rows", [])] for day in days_list]

    try:
        generated = pipeline.generate_outline_content(
            topic=payload.topic,
            days=payload.days,
            api_key=api_key,
            instructions=payload.instructions,
            time_slots=time_slots,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"AI fill failed: {exc}")

    # Merge generated section bodies into the existing sections (keep headings/ids)
    gen_sections = {s.get("id"): s for s in generated.get("sections", []) if s.get("id")}
    for section in content.get("sections", []):
        gen = gen_sections.get(section.get("id"))
        if not gen:
            continue
        if section.get("type") == "paragraphs":
            section["body"] = gen.get("body", section.get("body", []))
        else:
            section["items"] = gen.get("items", section.get("items", []))

    # Merge generated schedule rows into existing days (align by index, keep times)
    gen_days = generated.get("schedule", {}).get("days", [])
    for di, day in enumerate(days_list):
        if di >= len(gen_days):
            continue
        gen_rows = gen_days[di].get("rows", [])
        for ri, row in enumerate(day.get("rows", [])):
            if ri >= len(gen_rows):
                continue
            gen_row = gen_rows[ri]
            # Never overwrite the fixed time slot; fill topic/bullets only
            row["topic"] = gen_row.get("topic", row.get("topic", ""))
            row["bullets"] = gen_row.get("bullets", row.get("bullets", []))
            if "isBreak" in gen_row:
                row["isBreak"] = gen_row["isBreak"]

    outline.content = json.dumps(content, ensure_ascii=False)
    db.commit()
    db.refresh(outline)
    return _outline_detail(outline)


# ── Slide document endpoints ──────────────────────────────────────────────────

def _slide_to_response(slide: models.Slide) -> SlideResponse:
    return SlideResponse(
        id=slide.id,
        document_id=slide.document_id,
        page_index=slide.page_index,
        image_url=f"/api/documents/{slide.document_id}/slides/{slide.image_filename}",
        explanation=slide.explanation,
    )


@app.post("/api/documents", response_model=DocumentResponse)
async def upload_document(file: UploadFile = File(...), db: Session = Depends(get_db)):
    if not file.filename or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only PDF files are supported")

    safe_filename = file.filename.replace(" ", "_")
    file_path = DOCUMENTS_DIR / safe_filename
    counter = 1
    stem, suffix = file_path.stem, file_path.suffix
    while file_path.exists():
        safe_filename = f"{stem}_{counter}{suffix}"
        file_path = DOCUMENTS_DIR / safe_filename
        counter += 1

    with open(file_path, "wb") as buffer:
        shutil.copyfileobj(file.file, buffer)

    db_doc = models.Document(filename=safe_filename, original_name=file.filename, page_count=0)
    db.add(db_doc)
    db.commit()
    db.refresh(db_doc)

    slide_dir = SLIDES_DIR / f"doc_{db_doc.id}"
    if slide_dir.exists():
        shutil.rmtree(slide_dir)

    try:
        image_paths = pipeline.render_pdf_to_images(str(file_path), str(slide_dir))
    except Exception as exc:
        db.delete(db_doc)
        db.commit()
        raise HTTPException(status_code=500, detail=f"Failed to render PDF: {exc}")

    db_doc.page_count = len(image_paths)
    for index, image_path in enumerate(image_paths):
        db.add(models.Slide(
            document_id=db_doc.id,
            page_index=index,
            image_filename=image_path.name,
        ))
    db.commit()
    db.refresh(db_doc)

    return db_doc


@app.get("/api/documents", response_model=List[DocumentResponse])
def list_documents(db: Session = Depends(get_db)):
    return db.query(models.Document).order_by(models.Document.created_at.desc()).all()


@app.get("/api/documents/{document_id}", response_model=DocumentDetailResponse)
def get_document(document_id: int, db: Session = Depends(get_db)):
    document = db.query(models.Document).filter(models.Document.id == document_id).first()
    if not document:
        raise HTTPException(status_code=404, detail="Document not found")

    slides = (
        db.query(models.Slide)
        .filter(models.Slide.document_id == document_id)
        .order_by(models.Slide.page_index)
        .all()
    )
    return DocumentDetailResponse(
        id=document.id,
        original_name=document.original_name,
        page_count=document.page_count,
        slides=[_slide_to_response(s) for s in slides],
    )


@app.get("/api/documents/{document_id}/slides/{slide_filename}")
def get_slide_image(document_id: int, slide_filename: str):
    if Path(slide_filename).name != slide_filename:
        raise HTTPException(status_code=400, detail="Invalid slide filename")

    image_path = SLIDES_DIR / f"doc_{document_id}" / slide_filename
    if not image_path.exists() or not image_path.is_file():
        raise HTTPException(status_code=404, detail="Slide not found")
    return FileResponse(image_path)


@app.post("/api/documents/{document_id}/slides/{slide_id}/explain")
def explain_slide(document_id: int, slide_id: int, db: Session = Depends(get_db)):
    if not api_key:
        raise HTTPException(status_code=500, detail="OPENAI_API_KEY is not set")

    slide = (
        db.query(models.Slide)
        .filter(models.Slide.id == slide_id, models.Slide.document_id == document_id)
        .first()
    )
    if not slide:
        raise HTTPException(status_code=404, detail="Slide not found")

    image_path = SLIDES_DIR / f"doc_{document_id}" / slide.image_filename
    if not image_path.exists():
        raise HTTPException(status_code=404, detail="Slide image not found on disk")

    try:
        explanation = pipeline.explain_slide_image(str(image_path), api_key)
        slide.explanation = explanation
        db.commit()
        return {"slide_id": slide.id, "page_index": slide.page_index, "explanation": explanation}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@app.delete("/api/documents/{document_id}")
def delete_document(document_id: int, db: Session = Depends(get_db)):
    document = db.query(models.Document).filter(models.Document.id == document_id).first()
    if not document:
        raise HTTPException(status_code=404, detail="Document not found")

    slide_dir = SLIDES_DIR / f"doc_{document_id}"
    if slide_dir.exists():
        shutil.rmtree(slide_dir)
    pdf_path = DOCUMENTS_DIR / document.filename
    if pdf_path.exists():
        pdf_path.unlink()

    db.delete(document)
    db.commit()
    return {"deleted": True}


# uvicorn api:app --reload --port 8000