import argparse
import json
import math
import os
import re
import shutil
import subprocess
import tempfile
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import imageio_ffmpeg
from openai import OpenAI
from dotenv import load_dotenv


def _get_ffmpeg_exe() -> str:
	"""Return the system ffmpeg if available (full codec support), else fall back to imageio_ffmpeg bundled binary."""
	system_ffmpeg = shutil.which("ffmpeg")
	if system_ffmpeg:
		return system_ffmpeg
	return imageio_ffmpeg.get_ffmpeg_exe()


def extract_audio_to_mp3(input_video: str, output_mp3: str | None = None) -> str:
	input_path = Path(input_video)
	if not input_path.exists():
		raise FileNotFoundError(f"Input file not found: {input_path}")

	out_path = Path(output_mp3) if output_mp3 else input_path.with_suffix(".mp3")

	# Use ffmpeg to extract audio
	ffmpeg_exe = _get_ffmpeg_exe()
	cmd = [
		ffmpeg_exe,
		"-i", str(input_path),
		"-vn",
		"-c:a", "libmp3lame",
		"-ar", "16000",
		"-ac", "1",
		"-b:a", "64k",
		"-y",
		str(out_path)
	]

	result = subprocess.run(cmd, check=False, capture_output=True, text=True)
	if result.returncode != 0:
		raise RuntimeError(f"ffmpeg failed (exit {result.returncode}):\n{result.stderr}")

	if not out_path.exists() or out_path.stat().st_size == 0:
		raise RuntimeError(f"ffmpeg produced no output for: {input_path}")

	return str(out_path)


def get_video_duration_seconds(video_path: str) -> float:
	input_path = Path(video_path)
	if not input_path.exists():
		raise FileNotFoundError(f"Input file not found: {input_path}")

	ffmpeg_exe = _get_ffmpeg_exe()
	result = subprocess.run(
		[
			ffmpeg_exe,
			"-i",
			str(input_path),
		],
		check=False,
		capture_output=True,
		text=True,
	)
	match = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", result.stderr or "")
	if not match:
		raise RuntimeError(f"Could not determine duration for {input_path}")

	hours, minutes, seconds = match.groups()
	duration = (int(hours) * 3600) + (int(minutes) * 60) + float(seconds)
	if duration <= 0:
		raise RuntimeError(f"Video duration must be greater than zero: {input_path}")

	return duration


def extract_evenly_spaced_frames(video_path: str, frame_count: int, output_dir: str) -> list[Path]:
	if frame_count < 1:
		raise ValueError("frame_count must be at least 1")

	video_file = Path(video_path).resolve()
	if not video_file.exists():
		raise FileNotFoundError(f"Input file not found: {video_file}")

	output_base = Path(output_dir).resolve()
	output_base.mkdir(parents=True, exist_ok=True)

	service_url = os.getenv("FRAME_EXTRACTOR_URL")
	if service_url:
		return extract_evenly_spaced_frames_via_service(
			service_url=service_url,
			video_path=video_file,
			frame_count=frame_count,
			output_dir=output_base,
		)

	duration = get_video_duration_seconds(str(video_file))
	ffmpeg_exe = _get_ffmpeg_exe()

	def _extract_one(index: int) -> tuple[int, Path]:
		timestamp = duration * (index + 0.5) / frame_count
		frame_path = output_base / f"frame_{index + 1:03d}.png"
		cmd = [
			ffmpeg_exe,
			"-ss",
			f"{timestamp:.3f}",
			"-i",
			str(video_file),
			"-frames:v",
			"1",
			"-q:v",
			"2",
			"-y",
			str(frame_path),
		]
		subprocess.run(cmd, check=True, capture_output=True, text=True)
		return index, frame_path

	results: dict[int, Path] = {}
	with ThreadPoolExecutor() as executor:
		futures = {executor.submit(_extract_one, i): i for i in range(frame_count)}
		for future in as_completed(futures):
			index, path = future.result()
			results[index] = path

	return [results[i] for i in range(frame_count)]


def extract_evenly_spaced_frames_via_service(
	service_url: str,
	video_path: Path,
	frame_count: int,
	output_dir: Path,
) -> list[Path]:
	endpoint = service_url.rstrip("/") + "/extract-frames"
	payload = json.dumps(
		{
			"video_path": str(video_path),
			"frame_count": frame_count,
			"output_dir": str(output_dir),
		}
	).encode("utf-8")
	request = urllib.request.Request(
		endpoint,
		data=payload,
		headers={"Content-Type": "application/json"},
		method="POST",
	)

	try:
		with urllib.request.urlopen(request, timeout=120) as response:
			body = response.read().decode("utf-8")
	except urllib.error.HTTPError as exc:
		error_body = exc.read().decode("utf-8", errors="replace")
		raise RuntimeError(f"Frame extractor service error ({exc.code}): {error_body}") from exc
	except urllib.error.URLError as exc:
		raise RuntimeError(f"Could not reach frame extractor service: {exc.reason}") from exc

	data = json.loads(body)
	frame_paths = [Path(frame_path) for frame_path in data.get("frame_paths", [])]
	if len(frame_paths) != frame_count:
		raise RuntimeError(
			f"Frame extractor service returned {len(frame_paths)} frames, expected {frame_count}"
		)

	return frame_paths


_AUDIO_MIME_TYPES = {
	".mp3": "audio/mpeg",
	".mp4": "audio/mp4",
	".m4a": "audio/mp4",
	".wav": "audio/wav",
	".webm": "audio/webm",
	".ogg": "audio/ogg",
}


def transcribe_audio_file(audio_path: str, api_key: str) -> str:
	client = OpenAI(api_key=api_key)

	audio_path_obj = Path(audio_path)
	mime_type = _AUDIO_MIME_TYPES.get(audio_path_obj.suffix.lower(), "audio/mpeg")

	with open(audio_path_obj, "rb") as audio_file:
		transcription = client.audio.transcriptions.create(
			model="gpt-4o-transcribe",
			language="th",
			file=(audio_path_obj.name, audio_file, mime_type),
		)

	return transcription.text


def transcribe_audio_segments(audio_path: str, api_key: str) -> tuple[str, list[dict]]:
	"""Transcribe with whisper-1 (verbose_json) so the full transcript text and
	the timed segments come from a SINGLE pass. This guarantees the SRT wording
	matches the transcript exactly — they are the same transcription.

	Returns (full_text, segments) where each segment is {start, end, text} with
	times in seconds relative to the start of the given audio file.
	"""
	client = OpenAI(api_key=api_key)

	audio_path_obj = Path(audio_path)
	mime_type = _AUDIO_MIME_TYPES.get(audio_path_obj.suffix.lower(), "audio/mpeg")

	with open(audio_path_obj, "rb") as audio_file:
		transcription = client.audio.transcriptions.create(
			model="whisper-1",
			language="th",
			file=(audio_path_obj.name, audio_file, mime_type),
			response_format="verbose_json",
		)

	raw_segments = getattr(transcription, "segments", None) or []
	segments: list[dict] = []
	for seg in raw_segments:
		if isinstance(seg, dict):
			start, end, text = seg.get("start"), seg.get("end"), seg.get("text")
		else:
			start = getattr(seg, "start", None)
			end = getattr(seg, "end", None)
			text = getattr(seg, "text", None)
		if start is None or end is None:
			continue
		segments.append({
			"start": float(start),
			"end": float(end),
			"text": (text or "").strip(),
		})

	full_text = getattr(transcription, "text", None)
	if not full_text:
		full_text = " ".join(s["text"] for s in segments).strip()

	return full_text, segments


def _format_srt_timestamp(seconds: float) -> str:
	if seconds < 0:
		seconds = 0.0
	total_ms = int(round(seconds * 1000))
	hours, total_ms = divmod(total_ms, 3_600_000)
	minutes, total_ms = divmod(total_ms, 60_000)
	secs, millis = divmod(total_ms, 1000)
	return f"{hours:02d}:{minutes:02d}:{secs:02d},{millis:03d}"


def build_srt(segments: list[dict], time_offset: float = 0.0, start_index: int = 1) -> str:
	"""Build an SRT document from segments. time_offset (seconds) is added to
	every timestamp — used to shift a chunk's local times into absolute times.
	"""
	blocks: list[str] = []
	index = start_index
	for seg in segments:
		text = (seg.get("text") or "").strip()
		if not text:
			continue
		start = float(seg["start"]) + time_offset
		end = float(seg["end"]) + time_offset
		blocks.append(
			f"{index}\n{_format_srt_timestamp(start)} --> {_format_srt_timestamp(end)}\n{text}"
		)
		index += 1

	return "\n\n".join(blocks) + ("\n" if blocks else "")


def split_audio_into_chunks(
	audio_path: str,
	output_dir: str,
	max_duration_seconds: float = 300,
) -> list[dict]:
	"""Split an audio file into chunks of at most max_duration_seconds each.

	Returns a list of dicts: {index, start, end, path, filename}
	"""
	duration = get_video_duration_seconds(audio_path)
	chunk_count = max(1, math.ceil(duration / max_duration_seconds))

	ffmpeg_exe = _get_ffmpeg_exe()
	output_base = Path(output_dir)
	output_base.mkdir(parents=True, exist_ok=True)

	chunks: list[dict] = []
	for i in range(chunk_count):
		start = i * max_duration_seconds
		segment_duration = min(max_duration_seconds, duration - start)
		chunk_path = output_base / f"chunk_{i + 1:03d}.mp3"

		cmd = [
			ffmpeg_exe,
			"-ss", f"{start:.3f}",
			"-i", str(audio_path),
			"-t", f"{segment_duration:.3f}",
			"-c:a", "copy",
			"-y",
			str(chunk_path),
		]
		result = subprocess.run(cmd, check=False, capture_output=True, text=True)
		if result.returncode != 0:
			raise RuntimeError(f"ffmpeg chunk {i + 1} failed:\n{result.stderr}")
		if not chunk_path.exists() or chunk_path.stat().st_size == 0:
			raise RuntimeError(f"ffmpeg produced empty chunk {i + 1}")

		chunks.append({
			"index": i,
			"start": start,
			"end": start + segment_duration,
			"path": str(chunk_path),
			"filename": chunk_path.name,
		})

	return chunks


def analyze_transcript(transcript_text: str, api_key: str, comments: list[str] | None = None) -> str:
	client = OpenAI(api_key=api_key)
	
	prompt = """
	You are an expert technical reviewer. Your job is to read the following transcript of a video 
	and determine if any of the information is outdated, especially regarding programming languages like Java.
	Please provide a concise summary indicating if the content is still relevant, or if it requires an update.
	"""
	
	if comments:
		prompt += "\n\nAdditionally, consider the following comments from users as context to evaluate if any part of the video is confusing or outdated:\n"
		for c in comments:
			prompt += f"- {c}\n"

	response = client.chat.completions.create(
		model="gpt-4o",
		messages=[
			{"role": "system", "content": prompt},
			{"role": "user", "content": transcript_text}
		]
	)
	
	return response.choices[0].message.content


def generate_outline_content(
	topic: str,
	days: int,
	api_key: str,
	instructions: str | None = None,
	time_slots: list[list[str]] | None = None,
) -> dict:
	"""Use the LLM to draft the body of a BorntoDev course outline for `topic`.

	Returns a dict with only the editable body — `sections` and `schedule` —
	matching the outline schema. The fixed header/footer boilerplate is NOT
	generated here; the caller merges this into the existing document.

	`time_slots` is the list of per-day time strings (e.g. [["09:00 - 09:45", ...], ...])
	so the AI aligns each schedule topic to an existing slot instead of inventing times.
	"""
	client = OpenAI(api_key=api_key)

	slots_hint = ""
	if time_slots:
		lines = []
		for i, day in enumerate(time_slots, start=1):
			lines.append(f"วันที่ {i}: " + ", ".join(day))
		slots_hint = "\n\nช่วงเวลาของแต่ละวัน (ต้องใช้เวลาเหล่านี้เท่านั้น ห้ามเปลี่ยนเวลา):\n" + "\n".join(lines)

	system_prompt = f"""
คุณคือผู้เชี่ยวชาญด้านการออกแบบหลักสูตรอบรมของ BorntoDev
หน้าที่ของคุณคือร่างเนื้อหา outline หลักสูตรเป็นภาษาไทยจากหัวข้อที่ผู้ใช้กำหนด

ให้ตอบกลับเป็น JSON object เท่านั้น โดยมีโครงสร้างดังนี้ (ห้ามมี key อื่นนอกเหนือจากนี้):
{{
  "sections": [
    {{"id": "details", "type": "paragraphs", "body": ["ย่อหน้าที่ 1", "ย่อหน้าที่ 2"]}},
    {{"id": "outcomes", "type": "bullets", "items": ["..."]}},
    {{"id": "audience", "type": "bullets", "items": ["..."]}},
    {{"id": "prereq", "type": "bullets", "items": ["..."]}},
    {{"id": "equipment", "type": "bullets", "items": ["..."]}},
    {{"id": "assessment", "type": "bullets", "items": ["..."]}}
  ],
  "schedule": {{
    "days": [
      {{"rows": [{{"time": "09:00 - 09:45", "topic": "หัวข้อ", "bullets": ["รายละเอียด"], "isBreak": false}}]}}
    ]
  }}
}}

ข้อกำหนด:
- เนื้อหาทั้งหมดเป็นภาษาไทย กระชับ ใช้ได้จริงสำหรับเอกสารหลักสูตร
- ใช้ id ของ section ตามที่กำหนดไว้ข้างต้นเท่านั้น
- สร้าง schedule ให้ครบ {days} วัน
- สำหรับแต่ละวัน ให้ใส่ row ตามจำนวนช่วงเวลาที่กำหนด และคงค่า time ตามที่ให้มาเป๊ะ ๆ
- แถวที่เป็นพักเบรค/พักกลางวัน/สรุป ให้ใส่ isBreak=true และไม่ต้องมี bullets
- แถวเนื้อหาให้ใส่ topic เป็นหัวข้อหลัก และ bullets เป็นหัวข้อย่อย 2-5 ข้อ{slots_hint}
""".strip()

	user_prompt = f"หัวข้อหลักสูตร: {topic}\nจำนวนวันอบรม: {days} วัน"
	if instructions:
		user_prompt += f"\nคำแนะนำเพิ่มเติม: {instructions}"

	response = client.chat.completions.create(
		model="gpt-4o",
		response_format={"type": "json_object"},
		messages=[
			{"role": "system", "content": system_prompt},
			{"role": "user", "content": user_prompt},
		],
	)

	return json.loads(response.choices[0].message.content)


def render_pdf_to_images(pdf_path: str, output_dir: str, dpi: int = 150) -> list[Path]:
	"""Render every page of a PDF to a PNG image. Returns the image paths in
	page order. Uses PyMuPDF (no external poppler dependency).
	"""
	import fitz  # PyMuPDF

	pdf_file = Path(pdf_path)
	if not pdf_file.exists():
		raise FileNotFoundError(f"Input file not found: {pdf_file}")

	output_base = Path(output_dir)
	output_base.mkdir(parents=True, exist_ok=True)

	zoom = dpi / 72.0
	matrix = fitz.Matrix(zoom, zoom)

	image_paths: list[Path] = []
	doc = fitz.open(str(pdf_file))
	try:
		for index in range(doc.page_count):
			page = doc.load_page(index)
			pixmap = page.get_pixmap(matrix=matrix)
			image_path = output_base / f"slide_{index + 1:03d}.png"
			pixmap.save(str(image_path))
			image_paths.append(image_path)
	finally:
		doc.close()

	return image_paths


def explain_slide_image(image_path: str, api_key: str, extra_context: str | None = None) -> str:
	"""Ask gpt-4o (vision) to explain a single slide image, in Thai."""
	import base64

	client = OpenAI(api_key=api_key)

	image_file = Path(image_path)
	if not image_file.exists():
		raise FileNotFoundError(f"Slide image not found: {image_file}")

	encoded = base64.b64encode(image_file.read_bytes()).decode("ascii")

	prompt = (
		"คุณเป็นผู้ช่วยสอนที่อธิบายสไลด์ประกอบการเรียนการสอน "
		"อธิบายเนื้อหาของสไลด์นี้ให้เข้าใจง่ายเป็นภาษาไทย ครอบคลุมหัวข้อหลักและประเด็นสำคัญ "
		"ถ้ามีโค้ด ไดอะแกรม กราฟ หรือรูปภาพ ให้อธิบายความหมายและสิ่งที่ต้องการสื่อด้วย "
		"ตอบเป็นภาษาไทย กระชับแต่ครบถ้วน"
	)
	if extra_context:
		prompt += f"\n\nบริบทเพิ่มเติม: {extra_context}"

	response = client.chat.completions.create(
		model="gpt-4o",
		messages=[
			{
				"role": "user",
				"content": [
					{"type": "text", "text": prompt},
					{
						"type": "image_url",
						"image_url": {"url": f"data:image/png;base64,{encoded}"},
					},
				],
			}
		],
	)

	return response.choices[0].message.content


def load_video_paths(video_paths: list[str] | None, video_list_file: str | None) -> list[str]:
	paths: list[str] = []

	if video_list_file:
		with open(video_list_file, "r", encoding="utf-8") as handle:
			for line in handle:
				item = line.strip()
				if item and not item.startswith("#"):
					paths.append(item)

	if video_paths:
		paths.extend(video_paths)

	if not paths:
		raise ValueError("Provide at least one video path or a video list file")

	return paths


def process_video(video_path: str, api_key: str, output_dir: str | None = None) -> Path:
	video_file = Path(video_path)
	if not video_file.exists():
		raise FileNotFoundError(f"Input file not found: {video_file}")

	output_base = Path(output_dir) if output_dir else video_file.parent
	output_base.mkdir(parents=True, exist_ok=True)

	transcript_path = output_base / f"{video_file.stem}.txt"

	with tempfile.TemporaryDirectory() as temp_dir:
		audio_path = Path(temp_dir) / f"{video_file.stem}.mp3"
		extract_audio_to_mp3(str(video_file), str(audio_path))
		transcript_text = transcribe_audio_file(str(audio_path), api_key)

	transcript_path.write_text(transcript_text, encoding="utf-8")
	return transcript_path


def main() -> None:
	parser = argparse.ArgumentParser(description="Extract audio from video files and transcribe them with OpenAI")
	parser.add_argument("video_paths", nargs="*", help="Paths to input video files")
	parser.add_argument("-l", "--video-list", dest="video_list_file", help="Text file containing one video path per line")
	parser.add_argument("-o", "--output-dir", dest="output_dir", help="Directory where transcripts are saved")
	args = parser.parse_args()

	load_dotenv()
	api_key = os.getenv("OPENAI_API_KEY")
	if not api_key:
		raise ValueError("Set OPENAI_API_KEY in your .env file")

	video_paths = load_video_paths(args.video_paths, args.video_list_file)

	for video_path in video_paths:
		transcript_path = process_video(video_path, api_key, args.output_dir)
		print(f"Saved transcript: {transcript_path}")


if __name__ == "__main__":
	main()
