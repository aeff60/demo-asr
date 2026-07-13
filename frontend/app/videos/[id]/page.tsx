"use client";

import { useEffect, useState, use } from "react";
import axios from "axios";
import Link from "next/link";
import { ArrowLeft, Video, FileText, Activity, MessageSquare, Send, Loader2, AlertCircle, CheckCircle, Camera, ChevronLeft, ChevronRight, Download, X } from "lucide-react";

interface Comment {
  id: number;
  text: string;
}

interface VideoData {
  id: number;
  filename: string;
  original_name: string;
  has_transcript: boolean;
  transcript_text: string | null;
  has_srt: boolean;
  analysis_text: string | null;
}

interface FrameItem {
  filename: string;
  url: string;
}

interface ChunkItem {
  id: number;
  video_id: number;
  chunk_index: number;
  start_seconds: number;
  end_seconds: number;
  chunk_filename: string;
  transcript_text: string | null;
}

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
const API_BASE = API_URL.endsWith("/api") ? API_URL : `${API_URL}/api`;

export default function VideoPage({ params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = use(params);
  const videoId = resolvedParams.id;

  const [video, setVideo] = useState<VideoData | null>(null);
  const [comments, setComments] = useState<Comment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [frameCount, setFrameCount] = useState("6");
  const [isExtractingFrames, setIsExtractingFrames] = useState(false);
  const [frames, setFrames] = useState<FrameItem[]>([]);
  const [activeFrameIndex, setActiveFrameIndex] = useState<number | null>(null);
  const [chunks, setChunks] = useState<ChunkItem[]>([]);
  const [transcribingIds, setTranscribingIds] = useState<Set<number>>(new Set());
  const [isTranscribingAll, setIsTranscribingAll] = useState(false);
  const [isMergingChunks, setIsMergingChunks] = useState(false);
  
  const [newComment, setNewComment] = useState("");
  const [isSubmittingComment, setIsSubmittingComment] = useState(false);

  useEffect(() => {
    fetchVideoData();
    fetchFrames();
    fetchChunks();
  }, [videoId]);

  useEffect(() => {
    if (activeFrameIndex === null) {
      document.body.style.overflow = "";
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        setActiveFrameIndex((currentIndex) => {
          if (currentIndex === null || frames.length === 0) {
            return currentIndex;
          }

          return (currentIndex - 1 + frames.length) % frames.length;
        });
      }

      if (event.key === "ArrowRight") {
        event.preventDefault();
        setActiveFrameIndex((currentIndex) => {
          if (currentIndex === null || frames.length === 0) {
            return currentIndex;
          }

          return (currentIndex + 1) % frames.length;
        });
      }

      if (event.key === "Escape") {
        event.preventDefault();
        setActiveFrameIndex(null);
      }
    };

    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [activeFrameIndex, frames.length]);

  const showPreviousFrame = () => {
    setActiveFrameIndex((currentIndex) => {
      if (currentIndex === null || frames.length === 0) {
        return currentIndex;
      }

      return (currentIndex - 1 + frames.length) % frames.length;
    });
  };

  const showNextFrame = () => {
    setActiveFrameIndex((currentIndex) => {
      if (currentIndex === null || frames.length === 0) {
        return currentIndex;
      }

      return (currentIndex + 1) % frames.length;
    });
  };

  const activeFrame = activeFrameIndex === null ? null : frames[activeFrameIndex];

  const fetchVideoData = async () => {
    try {
      const res = await axios.get(`${API_BASE}/videos/${videoId}`);
      setVideo(res.data.video);
      setComments(res.data.comments);
    } catch (err) {
      console.error(err);
      setError("Failed to load video data.");
    } finally {
      setLoading(false);
    }
  };

  const fetchFrames = async () => {
    try {
      const res = await axios.get(`${API_BASE}/videos/${videoId}/frames`);
      if (res.data.frames.length > 0) {
        setFrames(res.data.frames);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const fetchChunks = async () => {
    try {
      const res = await axios.get(`${API_BASE}/videos/${videoId}/chunks`);
      if (res.data.length > 0) setChunks(res.data);
    } catch (err) {
      console.error(err);
    }
  };

  const formatTime = (seconds: number): string => {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    return `${m}:${String(s).padStart(2, "0")}`;
  };

  const handleTranscribe = async () => {
    setIsTranscribing(true);
    setError(null);
    try {
      const res = await axios.post(`${API_BASE}/videos/${videoId}/transcribe`);
      if (res.data.chunked) {
        // Video is long — backend split it into chunks (and reset any old transcript)
        setChunks(res.data.chunks);
        setVideo(prev => prev ? { ...prev, has_transcript: false, transcript_text: null, has_srt: false } : null);
      } else {
        setVideo(prev => prev ? { ...prev, has_transcript: true, transcript_text: res.data.transcript, has_srt: !!res.data.has_srt } : null);
      }
    } catch (err: any) {
      console.error(err);
      setError(err.response?.data?.detail || "Failed to transcribe video");
    } finally {
      setIsTranscribing(false);
    }
  };

  // Concurrency cap for "Transcribe all" to avoid hammering the API / rate limits
  const TRANSCRIBE_CONCURRENCY = 4;

  const transcribeChunkRequest = async (chunkId: number): Promise<boolean> => {
    setTranscribingIds(prev => new Set(prev).add(chunkId));
    try {
      const res = await axios.post(`${API_BASE}/videos/${videoId}/chunks/${chunkId}/transcribe`);
      setChunks(prev =>
        prev.map(c => c.id === chunkId ? { ...c, transcript_text: res.data.transcript } : c)
      );
      return true;
    } catch (err: any) {
      console.error(err);
      setError(err.response?.data?.detail || `Failed to transcribe chunk ${chunkId}`);
      return false;
    } finally {
      setTranscribingIds(prev => {
        const next = new Set(prev);
        next.delete(chunkId);
        return next;
      });
    }
  };

  const handleTranscribeChunk = (chunkId: number) => {
    setError(null);
    void transcribeChunkRequest(chunkId);
  };

  const handleTranscribeAll = async () => {
    const targetIds = chunks.filter(c => c.transcript_text === null).map(c => c.id);
    if (targetIds.length === 0) return;

    setIsTranscribingAll(true);
    setError(null);

    let failed = 0;
    let cursor = 0;
    const worker = async () => {
      while (cursor < targetIds.length) {
        const id = targetIds[cursor++];
        const ok = await transcribeChunkRequest(id);
        if (!ok) failed++;
      }
    };

    const poolSize = Math.min(TRANSCRIBE_CONCURRENCY, targetIds.length);
    await Promise.all(Array.from({ length: poolSize }, () => worker()));

    setIsTranscribingAll(false);
    if (failed > 0) {
      setError(`${failed} chunk(s) ถอดไม่สำเร็จ — กดถอดซ้ำเฉพาะก้อนที่ยังค้างได้`);
    }
  };

  const handleMergeChunks = async () => {
    setIsMergingChunks(true);
    setError(null);
    try {
      const res = await axios.post(`${API_BASE}/videos/${videoId}/chunks/merge`);
      setVideo(prev => prev ? { ...prev, has_transcript: true, transcript_text: res.data.transcript, has_srt: !!res.data.has_srt } : null);
      setChunks([]);
    } catch (err: any) {
      console.error(err);
      setError(err.response?.data?.detail || "Failed to merge chunks");
    } finally {
      setIsMergingChunks(false);
    }
  };

  const handleAnalyze = async () => {
    setIsAnalyzing(true);
    setError(null);
    try {
      const res = await axios.post(`${API_BASE}/videos/${videoId}/analyze`);
      setVideo(prev => prev ? { ...prev, analysis_text: res.data.analysis } : null);
    } catch (err: any) {
      console.error(err);
      setError(err.response?.data?.detail || "Failed to analyze transcript");
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleExtractFrames = async () => {
    const parsedCount = Number.parseInt(frameCount, 10);
    if (!Number.isInteger(parsedCount) || parsedCount < 1) {
      setError("Please enter a frame count of at least 1.");
      return;
    }

    setIsExtractingFrames(true);
    setError(null);

    try {
      const res = await axios.post(`${API_BASE}/videos/${videoId}/frames`, {
        count: parsedCount,
      });
      setFrames(res.data.frames);
    } catch (err: any) {
      console.error(err);
      setError(err.response?.data?.detail || "Failed to extract frames");
    } finally {
      setIsExtractingFrames(false);
    }
  };

  const handlePostComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newComment.trim()) return;
    setIsSubmittingComment(true);
    try {
      const res = await axios.post(`${API_BASE}/videos/${videoId}/comments`, {
        text: newComment
      });
      setComments([res.data, ...comments]); // Prepend new comment
      setNewComment("");
    } catch (err: any) {
      console.error(err);
      setError("Failed to post comment");
    } finally {
      setIsSubmittingComment(false);
    }
  };

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-indigo-600" />
      </div>
    );
  }

  if (!video) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-gray-500">
        <AlertCircle className="w-12 h-12 mb-4 text-gray-300" />
        <h2 className="text-xl font-semibold text-gray-700">Video Not Found</h2>
        <Link href="/" className="mt-4 text-indigo-600 hover:underline flex items-center gap-1">
          <ArrowLeft className="w-4 h-4" /> Back to Courses
        </Link>
      </div>
    );
  }

  return (
    <main className="flex-1 max-w-7xl w-full mx-auto p-8 flex flex-col gap-8">
      <div className="flex items-center gap-4">
        <button
          onClick={() => window.history.back()}
          aria-label="Go back"
          title="Go back"
          className="p-2 bg-white rounded-full border shadow-sm hover:bg-gray-50 transition-colors text-gray-600"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="text-3xl font-bold text-gray-900 truncate" title={video.original_name}>
          {video.original_name}
        </h1>
      </div>

      {error && (
        <div className="bg-red-50 text-red-600 p-4 rounded-xl flex items-start gap-3 shadow-sm border border-red-100">
          <AlertCircle className="w-5 h-5 mt-0.5" />
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        
        {/* Main Content: Player, Transcript, Analysis */}
        <div className="lg:col-span-2 flex flex-col gap-8">
          
          {/* Player */}
          <div className="bg-white rounded-xl shadow-sm border overflow-hidden">
            <div className="aspect-video bg-black relative">
              <video
                src={`${API_BASE}/videos/stream/${video.filename}`}
                controls
                className="w-full h-full object-contain"
              />
            </div>
            <div className="p-4 border-t bg-gray-50 flex justify-between items-center">
               <div className="flex items-center gap-2">
                 {video.has_transcript ? (
                   <span className="flex items-center gap-1 text-emerald-600 text-sm font-medium">
                     <CheckCircle className="w-4 h-4" /> Transcript Available
                   </span>
                 ) : chunks.length > 0 ? (
                   <span className="flex items-center gap-1 text-indigo-600 text-sm font-medium">
                     <FileText className="w-4 h-4" /> {chunks.filter(c => c.transcript_text).length}/{chunks.length} chunks transcribed
                   </span>
                 ) : (
                   <span className="flex items-center gap-1 text-amber-600 text-sm font-medium">
                     <AlertCircle className="w-4 h-4" /> No Transcript
                   </span>
                 )}
               </div>
               {!video.has_transcript && chunks.length === 0 && (
                 <button
                   onClick={handleTranscribe}
                   disabled={isTranscribing}
                   className="bg-indigo-600 text-white px-4 py-2 rounded-lg text-sm font-medium shadow-sm hover:bg-indigo-700 disabled:opacity-50 flex items-center gap-2 transition-colors"
                 >
                   {isTranscribing ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
                   {isTranscribing ? "Preparing..." : "Transcribe Now"}
                 </button>
               )}
            </div>
          </div>

          {/* Audio Chunks — shown when video > 15 min */}
          {chunks.length > 0 && !video.has_transcript && (
            <div className="bg-white rounded-xl shadow-sm border p-6 flex flex-col gap-4">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex flex-col">
                  <h2 className="text-xl font-semibold flex items-center gap-2 text-gray-800">
                    <FileText className="w-5 h-5 text-gray-500" />
                    Audio Chunks
                  </h2>
                  <span className="text-sm text-gray-500">
                    วิดีโอยาว — แบ่งเป็นช่วงละ 5 นาที ถอดทีละก้อนหรือกดถอดทั้งหมดพร้อมกันได้
                  </span>
                </div>
                {chunks.some(c => c.transcript_text === null) && (
                  <button
                    onClick={handleTranscribeAll}
                    disabled={isTranscribingAll || transcribingIds.size > 0}
                    className="bg-indigo-600 text-white px-4 py-2 rounded-lg text-sm font-medium shadow-sm hover:bg-indigo-700 disabled:opacity-50 flex items-center gap-2 transition-colors"
                  >
                    {isTranscribingAll ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
                    {isTranscribingAll
                      ? `Transcribing... (${chunks.filter(c => c.transcript_text).length}/${chunks.length})`
                      : "Transcribe all"}
                  </button>
                )}
              </div>

              <div className="flex flex-col gap-2">
                {chunks.map((chunk) => {
                  const isThisTranscribing = transcribingIds.has(chunk.id);
                  const isDone = chunk.transcript_text !== null;
                  return (
                    <div
                      key={chunk.id}
                      className={`flex items-center justify-between px-4 py-3 rounded-lg border ${isDone ? "bg-emerald-50 border-emerald-200" : "bg-gray-50 border-gray-200"}`}
                    >
                      <div className="flex items-center gap-3">
                        {isDone ? (
                          <CheckCircle className="w-4 h-4 text-emerald-500 shrink-0" />
                        ) : (
                          <div className="w-4 h-4 rounded-full border-2 border-gray-300 shrink-0" />
                        )}
                        <span className="text-sm font-medium text-gray-700">
                          Chunk {chunk.chunk_index + 1}
                        </span>
                        <span className="text-xs text-gray-400">
                          {formatTime(chunk.start_seconds)} – {formatTime(chunk.end_seconds)}
                        </span>
                      </div>
                      {!isDone ? (
                        <button
                          onClick={() => handleTranscribeChunk(chunk.id)}
                          disabled={isThisTranscribing || isTranscribingAll}
                          className="bg-indigo-600 text-white px-3 py-1.5 rounded-lg text-xs font-medium hover:bg-indigo-700 disabled:opacity-50 flex items-center gap-1.5 transition-colors"
                        >
                          {isThisTranscribing ? <Loader2 className="w-3 h-3 animate-spin" /> : <FileText className="w-3 h-3" />}
                          {isThisTranscribing ? "Transcribing..." : "Transcribe"}
                        </button>
                      ) : (
                        <span className="text-xs text-emerald-600 font-medium">Done</span>
                      )}
                    </div>
                  );
                })}
              </div>

              {chunks.every(c => c.transcript_text !== null) && (
                <button
                  onClick={handleMergeChunks}
                  disabled={isMergingChunks}
                  className="self-end bg-emerald-600 text-white px-4 py-2 rounded-lg text-sm font-medium shadow-sm hover:bg-emerald-700 disabled:opacity-50 flex items-center gap-2 transition-colors"
                >
                  {isMergingChunks ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle className="w-4 h-4" />}
                  {isMergingChunks ? "Merging..." : "Merge All into Transcript"}
                </button>
              )}
            </div>
          )}

          <div className="bg-white rounded-xl shadow-sm border p-6 flex flex-col gap-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h2 className="text-xl font-semibold flex items-center gap-2 text-gray-800">
                  <Camera className="w-5 h-5 text-gray-500" />
                  Frame Extraction
                </h2>
                <p className="text-sm text-gray-500 mt-1">
                  Extract evenly spaced frames based on the full video duration.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row gap-3 sm:items-center">
                <label className="flex flex-col gap-1 text-sm text-gray-600">
                  <span className="font-medium text-gray-700">Number of frames</span>
                  <input
                    type="number"
                    min={1}
                    step={1}
                    value={frameCount}
                    onChange={(e) => setFrameCount(e.target.value)}
                    className="w-32 border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-indigo-500 focus:border-indigo-500 shadow-sm"
                  />
                </label>
                <button
                  onClick={handleExtractFrames}
                  disabled={isExtractingFrames}
                  className="bg-slate-900 text-white px-4 py-2 rounded-lg text-sm font-medium shadow-sm hover:bg-slate-800 disabled:opacity-50 flex items-center justify-center gap-2 transition-colors"
                >
                  {isExtractingFrames ? <Loader2 className="w-4 h-4 animate-spin" /> : <Camera className="w-4 h-4" />}
                  {isExtractingFrames ? "Extracting..." : "Extract Frames"}
                </button>
              </div>
            </div>

            {frames.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 pt-2">
                {frames.map((frame, index) => (
                  <figure key={frame.filename} className="rounded-xl overflow-hidden border bg-gray-50 shadow-sm">
                    <button
                      type="button"
                      onClick={() => setActiveFrameIndex(index)}
                      className="block w-full text-left group"
                      aria-label={`Open extracted frame ${index + 1}`}
                    >
                      <img
                        src={`${API_URL}${frame.url}`}
                        alt={`Extracted frame ${index + 1}`}
                        className="w-full h-48 object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                      />
                    </button>
                    <figcaption className="px-3 py-2 text-xs text-gray-500 flex items-center justify-between">
                      <span>Frame {index + 1}</span>
                      <a
                        href={`${API_URL}${frame.url}`}
                        download={frame.filename}
                        className="inline-flex items-center gap-1 text-indigo-600 hover:text-indigo-800 ml-2"
                        onClick={(event) => event.stopPropagation()}
                      >
                        <Download className="w-3 h-3" />
                        Download
                      </a>
                    </figcaption>
                  </figure>
                ))}
              </div>
            )}
          </div>

          {/* Transcript & Analysis */}
          {(video.has_transcript || isTranscribing) && (
            <div className="bg-white rounded-xl shadow-sm border p-6 flex flex-col gap-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
              
              <div>
                <div className="flex justify-between items-center mb-4 gap-3 flex-wrap">
                  <h2 className="text-xl font-semibold flex items-center gap-2 text-gray-800">
                    <FileText className="w-5 h-5 text-gray-500" />
                    Transcript
                  </h2>
                  <div className="flex items-center gap-2 flex-wrap">
                    {video.has_srt && (
                      <a
                        href={`${API_URL}/api/videos/${videoId}/transcript.srt`}
                        download={`video_${videoId}.srt`}
                        className="bg-white border border-gray-300 text-gray-700 px-4 py-2 rounded-lg text-sm font-medium shadow-sm hover:bg-gray-50 flex items-center gap-2 transition-colors"
                      >
                        <Download className="w-4 h-4" />
                        Download SRT
                      </a>
                    )}
                    {video.has_transcript && (
                      <button
                        onClick={handleTranscribe}
                        disabled={isTranscribing}
                        className="bg-white border border-indigo-300 text-indigo-700 px-4 py-2 rounded-lg text-sm font-medium shadow-sm hover:bg-indigo-50 disabled:opacity-50 flex items-center gap-2 transition-colors"
                      >
                        {isTranscribing ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
                        {isTranscribing ? "Transcribing..." : "Re-transcribe"}
                      </button>
                    )}
                    {video.has_transcript && !video.analysis_text && (
                      <button
                        onClick={handleAnalyze}
                        disabled={isAnalyzing}
                        className="bg-emerald-600 text-white px-4 py-2 rounded-lg text-sm font-medium shadow-sm hover:bg-emerald-700 disabled:opacity-50 flex items-center gap-2 transition-colors"
                      >
                        {isAnalyzing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Activity className="w-4 h-4" />}
                        {isAnalyzing ? "Analyzing..." : "Analyze with AI"}
                      </button>
                    )}
                  </div>
                </div>
                <div className="bg-gray-50 p-4 rounded-lg max-h-60 overflow-y-auto border border-gray-100 text-sm text-gray-700 whitespace-pre-wrap leading-relaxed shadow-inner">
                  {video.transcript_text || "Transcription in progress. Please wait..."}
                </div>
              </div>

              {video.analysis_text && (
                <div className="bg-blue-50 border border-blue-200 p-6 rounded-xl relative shadow-sm">
                  <div className="flex justify-between items-center mb-4">
                    <h3 className="text-lg font-semibold text-blue-900 flex items-center gap-2">
                      <Activity className="w-5 h-5" />
                      AI Content Analysis
                    </h3>
                    <button
                      onClick={handleAnalyze}
                      disabled={isAnalyzing}
                      className="text-blue-600 hover:text-blue-800 text-sm font-medium flex items-center gap-1"
                    >
                      {isAnalyzing ? <Loader2 className="w-4 h-4 animate-spin" /> : "Re-Analyze"}
                    </button>
                  </div>
                  <div className="text-blue-800 whitespace-pre-wrap leading-relaxed text-sm">
                    {video.analysis_text}
                  </div>
                </div>
              )}

            </div>
          )}
        </div>

        {/* Sidebar: Comments */}
        <div className="bg-white rounded-xl shadow-sm border p-6 flex flex-col h-[calc(100vh-8rem)] sticky top-24">
          <h2 className="text-xl font-semibold flex items-center gap-2 mb-4 text-gray-800">
            <MessageSquare className="w-5 h-5 text-indigo-600" />
            Comments
          </h2>
          
          <div className="flex-1 overflow-y-auto mb-4 flex flex-col gap-3 pr-2">
            {comments.length === 0 ? (
              <div className="text-center text-gray-500 py-8 text-sm">
                No comments yet. Add context for the AI analysis!
              </div>
            ) : (
              comments.map(comment => (
                <div key={comment.id} className="bg-gray-50 border p-3 rounded-lg text-sm text-gray-700 shadow-sm">
                  {comment.text}
                </div>
              ))
            )}
          </div>

          <form onSubmit={handlePostComment} className="border-t pt-4">
            <label className="block text-xs font-medium text-gray-500 mb-2">
              Comments provide context to the AI during analysis.
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={newComment}
                onChange={(e) => setNewComment(e.target.value)}
                placeholder="Add a comment..."
                className="flex-1 border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-indigo-500 focus:border-indigo-500 shadow-sm"
              />
              <button
                type="submit"
                disabled={!newComment.trim() || isSubmittingComment}
                className="bg-indigo-600 text-white p-2 rounded-lg hover:bg-indigo-700 disabled:opacity-50 transition-colors shadow-sm flex items-center justify-center"
              >
                {isSubmittingComment ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              </button>
            </div>
          </form>
        </div>

      </div>

      {activeFrame && (
        <div
          className="fixed inset-0 z-50 bg-black/90 p-4 sm:p-8 flex items-center justify-center"
          role="dialog"
          aria-modal="true"
          aria-label={`Extracted frame ${activeFrameIndex! + 1}`}
          onClick={() => setActiveFrameIndex(null)}
        >
          <button
            type="button"
            onClick={() => setActiveFrameIndex(null)}
            className="absolute top-4 right-4 sm:top-6 sm:right-6 p-2 rounded-full bg-white/10 text-white hover:bg-white/20 transition-colors"
            aria-label="Close image viewer"
          >
            <X className="w-5 h-5" />
          </button>

          {frames.length > 1 && (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                showPreviousFrame();
              }}
              className="absolute left-3 sm:left-6 p-3 rounded-full bg-white/10 text-white hover:bg-white/20 transition-colors"
              aria-label="View previous image"
            >
              <ChevronLeft className="w-6 h-6" />
            </button>
          )}

          <div
            className="relative w-full max-w-6xl max-h-full flex flex-col gap-4 items-center"
            onClick={(event) => event.stopPropagation()}
          >
            <img
              src={`${API_URL}${activeFrame.url}`}
              alt={`Extracted frame ${activeFrameIndex! + 1}`}
              className="max-w-full max-h-[75vh] object-contain rounded-xl shadow-2xl"
            />

            <div className="w-full max-w-4xl rounded-xl bg-white/10 backdrop-blur px-4 py-3 text-white flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-semibold">Frame {activeFrameIndex! + 1} of {frames.length}</p>
                <p className="text-sm text-white/75 break-all">{activeFrame.filename}</p>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={`${API_URL}${activeFrame.url}`}
                  download={activeFrame.filename}
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-white text-gray-900 px-4 py-2 text-sm font-medium hover:bg-gray-100 transition-colors"
                >
                  <Download className="w-4 h-4" />
                  Download image
                </a>
              </div>
            </div>
          </div>

          {frames.length > 1 && (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                showNextFrame();
              }}
              className="absolute right-3 sm:right-6 p-3 rounded-full bg-white/10 text-white hover:bg-white/20 transition-colors"
              aria-label="View next image"
            >
              <ChevronRight className="w-6 h-6" />
            </button>
          )}
        </div>
      )}
    </main>
  );
}
