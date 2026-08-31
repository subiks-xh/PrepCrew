"""The Resume Reviewer.

Calls two real tools and one model:

1. `extract_pdf_text` — parses the uploaded PDF with pypdf. It raises on a scan
   or a non-PDF rather than scoring an empty document as "poor".
2. `score_resume` — computes the ATS score from a weighted rubric. Deterministic,
   with every component returned, so the score can be explained and audited.
3. the model — writes qualitative comments about the score the rubric produced.

The split is deliberate. A model asked to "rate this résumé out of 100" returns
a different number every time and cannot justify it. A rubric returns the same
number for the same document and can show its working; the model then does the
part it is actually good at, which is writing specific, actionable prose.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from ..llm.base import LLMProvider, Message
from ..logging import get_logger
from .schemas import ResumeReviewOutput
from .tools import ParsedResume, RubricResult, ResumeParseError, extract_pdf_text, score_resume

logger = get_logger(__name__)

SYSTEM_PROMPT = """\
You are the Resume Reviewer in PrepCrew, a multi-agent placement-preparation crew.

You are given a résumé, the job description it targets, and a rubric score that
has ALREADY been computed by a scoring tool. Your job is not to score it — that
is done. Your job is to explain the score and say precisely what to change.

Rules:
- Every comment must quote text that actually appears in the résumé, so the user
  can find it. Never invent a line that is not there.
- Say what is wrong and what to write instead. "Add metrics" is weak;
  "replace 'worked on the API' with 'cut p99 latency 420ms -> 90ms'" is not.
- Use the rubric's missing keywords when they are genuinely absent.
- Do not pad. Three sharp comments beat ten vague ones.
- Be direct but not discouraging: the reader is a student.

Return JSON only:
{"overall_assessment": "string",
 "comments": [{"section": "...", "quote": "...", "issue": "...",
               "suggestion": "...", "severity": "info"|"minor"|"major"}],
 "strengths": ["..."]}
"""


@dataclass(frozen=True, slots=True)
class ResumeReviewResult:
    ats_score: float
    rubric: RubricResult
    review: ResumeReviewOutput
    #: How the text was obtained, so the UI can flag a thin extraction.
    source: str
    pages: int | None


class ResumeReviewer:
    """Agent 4 of 4."""

    def __init__(self, *, llm: LLMProvider) -> None:
        self._llm = llm

    async def review(
        self,
        *,
        target_company: str,
        job_description: str = "",
        resume_text: str | None = None,
        resume_pdf: bytes | None = None,
    ) -> ResumeReviewResult:
        """Review from either a PDF upload or already-extracted text."""
        parsed: ParsedResume | None = None

        if resume_pdf is not None:
            # Real tool call — this is what "parses the PDF" means.
            parsed = extract_pdf_text(resume_pdf)
            text = parsed.text
        elif resume_text:
            text = resume_text.strip()
        else:
            raise ResumeParseError("Provide either a PDF upload or résumé text")

        if len(text) < 120:
            raise ResumeParseError(
                "That résumé is too short to review meaningfully. Paste the full document."
            )

        # Real tool call — the score comes from here, not from the model.
        rubric = score_resume(text, job_description)

        review = await self._ask_llm(
            resume_text=text,
            target_company=target_company,
            job_description=job_description,
            rubric=rubric,
        )

        # Every quote the model produced is checked against the document. A
        # comment that quotes something absent is dropped rather than shown to
        # the user as if it were real.
        verified = [c for c in review.comments if _is_grounded(c.quote, text)]
        dropped = len(review.comments) - len(verified)
        if dropped:
            logger.warning("resume.ungrounded_comments_dropped", dropped=dropped)
        if not verified:
            raise ResumeParseError(
                "The reviewer could not ground any comment in the document text. "
                "This usually means the PDF extraction produced garbled text."
            )

        logger.info(
            "resume.reviewed",
            ats_score=round(rubric.total_score, 4),
            comments=len(verified),
            keywords=f"{rubric.keyword_matches}/{rubric.keyword_total}",
            source=parsed.extraction if parsed else "text",
        )

        return ResumeReviewResult(
            ats_score=rubric.total_score,
            rubric=rubric,
            review=ResumeReviewOutput(
                overall_assessment=review.overall_assessment,
                comments=verified,
                strengths=review.strengths,
            ),
            source=parsed.extraction if parsed else "text",
            pages=parsed.pages if parsed else None,
        )

    async def _ask_llm(
        self,
        *,
        resume_text: str,
        target_company: str,
        job_description: str,
        rubric: RubricResult,
    ) -> ResumeReviewOutput:
        import json

        context: dict[str, Any] = {
            "targetCompany": target_company,
            "jobDescription": job_description,
            "resumeText": resume_text,
            "rubric": rubric.to_dict(),
        }

        return await self._llm.complete_json(
            [
                Message(role="system", content=SYSTEM_PROMPT),
                Message(role="user", content=json.dumps(context, indent=2)),
            ],
            ResumeReviewOutput,
            temperature=0.3,
            max_tokens=2048,
        )


def _is_grounded(quote: str, text: str) -> bool:
    """Check a quoted fragment really is in the document.

    Whitespace in extracted PDF text is unreliable, so compare on normalised
    token sequences rather than raw substrings.
    """
    import re

    def normalise(value: str) -> str:
        return " ".join(re.findall(r"[a-z0-9]+", value.lower()))

    needle = normalise(quote).strip()
    if not needle:
        return False
    # Allow a truncated quote (the reviewer clips long lines) to still match.
    return needle in normalise(text) or normalise(text).find(needle[:60]) != -1
