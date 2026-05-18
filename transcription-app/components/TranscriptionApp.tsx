"use client";

import { useCallback, useRef, useState } from "react";

type Status = "idle" | "loading" | "done" | "error";

interface TranscriptionResult {
  text: string;
  language?: string;
  duration?: number;
}

const ACCEPTED = ".mp3,.mp4,.m4a,.wav,.webm,.ogg,.flac,.mpeg";

export default function TranscriptionApp() {
  const [file, setFile] = useState<File | null>(null);
  const [status, setStatus] = useState<Status>("idle");
  const [result, setResult] = useState<TranscriptionResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [copied, setCopied] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFile = useCallback((f: File) => {
    setFile(f);
    setStatus("idle");
    setResult(null);
    setError(null);
  }, []);

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragging(false);
      const f = e.dataTransfer.files[0];
      if (f) handleFile(f);
    },
    [handleFile]
  );

  const onInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) handleFile(f);
  };

  const transcribe = async () => {
    if (!file) return;
    setStatus("loading");
    setError(null);
    setResult(null);

    const body = new FormData();
    body.append("file", file);

    try {
      const res = await fetch("/api/transcribe", { method: "POST", body });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Transcription failed");
      setResult(data);
      setStatus("done");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Transcription failed");
      setStatus("error");
    }
  };

  const copy = async () => {
    if (!result) return;
    await navigator.clipboard.writeText(result.text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const reset = () => {
    setFile(null);
    setStatus("idle");
    setResult(null);
    setError(null);
    if (inputRef.current) inputRef.current.value = "";
  };

  const formatDuration = (s: number) => {
    const m = Math.floor(s / 60);
    const sec = Math.round(s % 60);
    return m > 0 ? `${m}m ${sec}s` : `${sec}s`;
  };

  return (
    <div style={styles.container}>
      <div style={styles.card}>
        <h1 style={styles.title}>Transcription</h1>
        <p style={styles.subtitle}>Upload an audio or video file to transcribe with Whisper</p>

        {/* Drop zone */}
        <div
          style={{
            ...styles.dropzone,
            ...(dragging ? styles.dropzoneDragging : {}),
            ...(file ? styles.dropzoneActive : {}),
          }}
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
        >
          <input
            ref={inputRef}
            type="file"
            accept={ACCEPTED}
            style={{ display: "none" }}
            onChange={onInputChange}
          />
          {file ? (
            <div style={styles.fileInfo}>
              <span style={styles.fileIcon}>🎵</span>
              <div>
                <div style={styles.fileName}>{file.name}</div>
                <div style={styles.fileMeta}>{(file.size / 1024 / 1024).toFixed(2)} MB</div>
              </div>
            </div>
          ) : (
            <div style={styles.dropPrompt}>
              <div style={styles.uploadIcon}>↑</div>
              <div style={styles.dropText}>Drop a file here or <u>click to browse</u></div>
              <div style={styles.dropHint}>MP3, MP4, M4A, WAV, WEBM, OGG, FLAC · max 25 MB</div>
            </div>
          )}
        </div>

        {/* Actions */}
        <div style={styles.actions}>
          <button
            style={{
              ...styles.btn,
              ...styles.btnPrimary,
              ...(!file || status === "loading" ? styles.btnDisabled : {}),
            }}
            onClick={transcribe}
            disabled={!file || status === "loading"}
          >
            {status === "loading" ? "Transcribing…" : "Transcribe"}
          </button>
          {file && (
            <button style={{ ...styles.btn, ...styles.btnSecondary }} onClick={reset}>
              Clear
            </button>
          )}
        </div>

        {/* Error */}
        {status === "error" && error && (
          <div style={styles.errorBox}>{error}</div>
        )}

        {/* Result */}
        {status === "done" && result && (
          <div style={styles.resultSection}>
            <div style={styles.resultMeta}>
              {result.language && <span style={styles.tag}>{result.language.toUpperCase()}</span>}
              {result.duration != null && (
                <span style={styles.tag}>{formatDuration(result.duration)}</span>
              )}
              <button style={styles.copyBtn} onClick={copy}>
                {copied ? "Copied!" : "Copy"}
              </button>
            </div>
            <div style={styles.transcript}>{result.text}</div>
          </div>
        )}
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  container: {
    minHeight: "100vh",
    background: "#f5f5f5",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: "24px",
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  },
  card: {
    background: "#fff",
    borderRadius: "16px",
    padding: "40px",
    width: "100%",
    maxWidth: "600px",
    boxShadow: "0 4px 24px rgba(0,0,0,0.08)",
  },
  title: { margin: "0 0 6px", fontSize: "24px", fontWeight: 700, color: "#111" },
  subtitle: { margin: "0 0 28px", color: "#666", fontSize: "14px" },
  dropzone: {
    border: "2px dashed #d1d5db",
    borderRadius: "12px",
    padding: "36px",
    textAlign: "center",
    cursor: "pointer",
    transition: "border-color 0.15s, background 0.15s",
    background: "#fafafa",
  },
  dropzoneDragging: { borderColor: "#6366f1", background: "#eef2ff" },
  dropzoneActive: { borderColor: "#6366f1", background: "#f5f3ff" },
  dropPrompt: { color: "#555" },
  uploadIcon: {
    fontSize: "28px",
    marginBottom: "10px",
    color: "#9ca3af",
    fontWeight: 300,
  },
  dropText: { fontSize: "15px", color: "#374151", marginBottom: "6px" },
  dropHint: { fontSize: "12px", color: "#9ca3af" },
  fileInfo: {
    display: "flex",
    alignItems: "center",
    gap: "14px",
    justifyContent: "center",
  },
  fileIcon: { fontSize: "32px" },
  fileName: { fontWeight: 600, fontSize: "15px", color: "#111", textAlign: "left" },
  fileMeta: { fontSize: "12px", color: "#9ca3af", textAlign: "left" },
  actions: { display: "flex", gap: "10px", marginTop: "20px" },
  btn: {
    padding: "10px 22px",
    borderRadius: "8px",
    fontSize: "15px",
    fontWeight: 600,
    cursor: "pointer",
    border: "none",
    transition: "opacity 0.15s",
  },
  btnPrimary: { background: "#6366f1", color: "#fff" },
  btnSecondary: { background: "#f3f4f6", color: "#374151" },
  btnDisabled: { opacity: 0.5, cursor: "not-allowed" },
  errorBox: {
    marginTop: "18px",
    padding: "14px 16px",
    background: "#fef2f2",
    border: "1px solid #fecaca",
    borderRadius: "8px",
    color: "#dc2626",
    fontSize: "14px",
  },
  resultSection: { marginTop: "24px" },
  resultMeta: {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    marginBottom: "12px",
  },
  tag: {
    background: "#f3f4f6",
    color: "#374151",
    fontSize: "12px",
    fontWeight: 600,
    padding: "3px 8px",
    borderRadius: "4px",
  },
  copyBtn: {
    marginLeft: "auto",
    padding: "4px 12px",
    borderRadius: "6px",
    border: "1px solid #d1d5db",
    background: "#fff",
    color: "#374151",
    fontSize: "13px",
    cursor: "pointer",
    fontWeight: 500,
  },
  transcript: {
    background: "#f9fafb",
    border: "1px solid #e5e7eb",
    borderRadius: "10px",
    padding: "18px",
    fontSize: "15px",
    lineHeight: "1.7",
    color: "#111",
    whiteSpace: "pre-wrap",
    maxHeight: "400px",
    overflowY: "auto",
  },
};
