import { useRef, useState } from "react";
import { api } from "../api/client";
import { waitForJob, type Accepted, type JobStatus } from "../api/jobs";
import type { ResumeResult } from "../api/types";
import { AgentProgress } from "../components/AgentProgress";
import { Card } from "../components/Card";

const SEVERITY_STYLE: Record<string, string> = {
  major: "border-red-500/40 bg-red-500/10 text-red-300",
  minor: "border-amber-500/40 bg-amber-500/10 text-amber-300",
  info: "border-sky-500/40 bg-sky-500/10 text-sky-300",
};

export function Resume() {
  const [company, setCompany] = useState("");
  const [jobDescription, setJobDescription] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [resumePdf, setResumePdf] = useState<string | null>(null);
  const [pasteText, setPasteText] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<JobStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ResumeResult | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  async function pickFile(file: File | undefined) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".pdf")) {
      setError("Please upload a PDF. Scanned images need OCR first.");
      return;
    }
    setError(null);
    setFileName(file.name);
    // Read as base64 in the browser; the backend stores the original and the
    // agent service does the actual text extraction.
    const bytes = await file.arrayBuffer();
    let binary = "";
    const view = new Uint8Array(bytes);
    for (let i = 0; i < view.length; i += 0x8000) {
      binary += String.fromCharCode(...view.subarray(i, i + 0x8000));
    }
    setResumePdf(btoa(binary));
  }

  async function submit() {
    setError(null);
    setBusy(true);
    setStatus("queued");
    setResult(null);
    try {
      const accepted = await api<Accepted>("/api/v1/resume/review", {
        method: "POST",
        body: JSON.stringify({
          targetCompany: company.trim(),
          jobDescription: jobDescription.trim(),
          ...(resumePdf ? { resumePdf, filename: fileName } : { resumeText: pasteText }),
        }),
      });
      setResult(await waitForJob<ResumeResult>(accepted, { onProgress: setStatus }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "The review failed");
    } finally {
      setBusy(false);
    }
  }

  const canSubmit = company.trim().length > 0 && (resumePdf !== null || pasteText.trim().length >= 120) && !busy;

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold">Resume review</h1>
        <p className="mt-1 text-sm text-gray-500">
          Parsed with a real PDF reader and scored against a weighted rubric. Every comment
          quotes a line from your document.
        </p>
      </header>

      <Card>
        <div className="space-y-4">
          <div>
            <label htmlFor="company" className="block text-sm font-medium text-gray-300">Target company</label>
            <input
              id="company"
              value={company}
              onChange={(event) => setCompany(event.target.value)}
              placeholder="e.g. Microsoft"
              className="mt-1.5 w-full rounded-lg border border-white/10 bg-gray-900 px-3 py-2 text-sm outline-none focus:border-indigo-400"
            />
          </div>

          <div>
            <label htmlFor="jd" className="block text-sm font-medium text-gray-300">
              Job description <span className="text-gray-500">(optional, improves keyword scoring)</span>
            </label>
            <textarea
              id="jd"
              rows={3}
              value={jobDescription}
              onChange={(event) => setJobDescription(event.target.value)}
              className="mt-1.5 w-full resize-y rounded-lg border border-white/10 bg-gray-900 px-3 py-2 text-sm outline-none focus:border-indigo-400"
            />
          </div>

          <div>
            <label htmlFor="file" className="block text-sm font-medium text-gray-300">Resume PDF</label>
            <input
              id="file"
              ref={fileRef}
              type="file"
              accept="application/pdf"
              onChange={(event) => void pickFile(event.target.files?.[0])}
              className="mt-1.5 block w-full text-sm text-gray-400 file:mr-3 file:rounded-lg file:border-0 file:bg-white/10 file:px-4 file:py-2 file:text-sm file:text-gray-200 hover:file:bg-white/15"
            />
            {fileName && <p className="mt-1 text-xs text-emerald-400">{fileName} selected</p>}
          </div>

          {!resumePdf && (
            <div>
              <label htmlFor="paste" className="block text-sm font-medium text-gray-300">
                …or paste the text
              </label>
              <textarea
                id="paste"
                rows={6}
                value={pasteText}
                onChange={(event) => setPasteText(event.target.value)}
                className="mt-1.5 w-full resize-y rounded-lg border border-white/10 bg-gray-900 px-3 py-2 font-mono text-xs outline-none focus:border-indigo-400"
              />
            </div>
          )}

          <button
            type="button"
            onClick={() => void submit()}
            disabled={!canSubmit}
            className="rounded-lg bg-indigo-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-400 disabled:opacity-60"
          >
            Review resume
          </button>

          {busy && <AgentProgress status={status} agent="Resume Reviewer" />}
          {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
        </div>
      </Card>

      {result && (
        <>
          <Card title={`ATS score: ${Math.round(result.atsScore * 100)}%`} subtitle={result.review.overallAssessment}>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {Object.entries(result.rubric.components).map(([name, value]) => (
                <div key={name} className="rounded-lg border border-white/10 p-3">
                  <p className="text-xs capitalize text-gray-500">{name}</p>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/10">
                    <div className="h-full rounded-full bg-indigo-400" style={{ width: `${Math.round(value.score * 100)}%` }} />
                  </div>
                  <p className="mt-1 text-xs text-gray-400">
                    {Math.round(value.score * 100)}% · weight {Math.round(value.weight * 100)}%
                  </p>
                </div>
              ))}
            </div>
            {result.rubric.keywordTotal > 0 && (
              <p className="mt-4 text-sm text-gray-400">
                Matched {result.rubric.keywordMatches} of {result.rubric.keywordTotal} keywords from the job description.
                {result.rubric.missingKeywords.length > 0 && (
                  <> Missing: <span className="text-amber-300">{result.rubric.missingKeywords.slice(0, 8).join(", ")}</span></>
                )}
              </p>
            )}
          </Card>

          <Card title="Suggested edits" subtitle="Each quote is a line that appears in your document.">
            <ul className="space-y-3">
              {result.review.comments.map((comment, index) => (
                <li key={index} className={`rounded-lg border p-4 ${SEVERITY_STYLE[comment.severity] ?? SEVERITY_STYLE.info}`}>
                  <p className="text-xs font-semibold uppercase tracking-wide">{comment.section} · {comment.severity}</p>
                  <blockquote className="mt-2 border-l-2 border-current/40 pl-3 font-mono text-xs text-gray-300">
                    “{comment.quote}”
                  </blockquote>
                  <p className="mt-2 text-sm text-gray-200">{comment.issue}</p>
                  <p className="mt-1 text-sm text-gray-400">{comment.suggestion}</p>
                </li>
              ))}
            </ul>
            {result.review.strengths.length > 0 && (
              <div className="mt-4 border-t border-white/10 pt-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-emerald-400">Working well</p>
                <p className="mt-1 text-sm text-gray-400">{result.review.strengths.join(" · ")}</p>
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
