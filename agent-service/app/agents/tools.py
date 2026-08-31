"""Real tools the agents call.

These are functions, not prompt instructions. A résumé review claims to "parse
the PDF" and "score against a rubric" — so there is an actual PDF parser and an
actual scoring function here, both exercised by tests with real files. If the
score were produced by asking a model to output a number, it would be
unreproducible and unauditable; instead the model only writes prose about a
score the rubric already computed.
"""

from __future__ import annotations

import io
import re
from dataclasses import dataclass, field

from ..logging import get_logger

logger = get_logger(__name__)

# Common ATS section headings.
_SECTIONS = {
    "summary": ("summary", "objective", "profile", "about"),
    "experience": ("experience", "employment", "work history", "internship"),
    "education": ("education", "academic", "degree", "bachelor", "master"),
    "skills": ("skills", "technologies", "tech stack", "competencies"),
    "projects": ("projects", "project work"),
}

_ACTION_VERBS = (
    "built", "designed", "implemented", "led", "optimised", "optimized", "shipped",
    "migrated", "automated", "reduced", "increased", "scaled", "refactored",
    "architected", "delivered", "launched", "introduced", "cut", "improved",
)

_STOPWORDS = frozenset(
    """a an and are as at be by for from has have in is it its of on or that the
    to was were will with you your their our they we this these those can should
    would could about into over under after before between during while than then
    such more most other some any all each few both own same too very just also
    able must may might need work working role team strong good experience years
    including using use used ability knowledge understanding excellent proven""".split()
)


class ResumeParseError(Exception):
    """Raised when a file cannot be read as a PDF, or yields no text."""


@dataclass(frozen=True, slots=True)
class ParsedResume:
    """Output of the file-reader tool."""

    text: str
    pages: int
    characters: int
    #: How the text was obtained — reported so a thin extraction is visible
    #: rather than silently scoring badly.
    extraction: str


def extract_pdf_text(data: bytes) -> ParsedResume:
    """Extract text from PDF bytes using pypdf.

    Raises rather than returning empty text: a résumé that extracts to nothing
    is usually a scanned image, and scoring it as "bad" would be a lie.
    """
    if not data:
        raise ResumeParseError("The uploaded file is empty")
    if not data.startswith(b"%PDF"):
        raise ResumeParseError(
            "The file is not a PDF. Upload a text-based PDF (scanned images need OCR first)."
        )

    try:
        from pypdf import PdfReader
    except ImportError as exc:  # pragma: no cover - dependency is pinned
        raise ResumeParseError("PDF support is not installed") from exc

    try:
        reader = PdfReader(io.BytesIO(data))
        pages = [page.extract_text() or "" for page in reader.pages]
    except Exception as exc:
        raise ResumeParseError(f"Could not read the PDF: {exc}") from exc

    text = "\n".join(pages).strip()
    if len(text) < 40:
        raise ResumeParseError(
            "The PDF contained almost no extractable text. If it is a scan or an "
            "image-based export, upload a text-based PDF instead."
        )

    logger.info("resume.parsed", pages=len(pages), characters=len(text))
    return ParsedResume(
        text=text,
        pages=len(pages),
        characters=len(text),
        extraction="pypdf",
    )


@dataclass(slots=True)
class RubricResult:
    """Output of the scoring tool. Every component is inspectable."""

    total_score: float
    components: dict[str, dict[str, float]]
    keyword_matches: int = 0
    keyword_total: int = 0
    missing_keywords: list[str] = field(default_factory=list)
    quantified_bullets: int = 0
    action_verbs: int = 0
    sections_found: list[str] = field(default_factory=list)

    def to_dict(self) -> dict:
        return {
            "totalScore": round(self.total_score, 4),
            "components": {
                name: {k: round(v, 4) for k, v in values.items()}
                for name, values in self.components.items()
            },
            "keywordMatches": self.keyword_matches,
            "keywordTotal": self.keyword_total,
            "missingKeywords": self.missing_keywords,
            "quantifiedBullets": self.quantified_bullets,
            "actionVerbs": self.action_verbs,
            "sectionsFound": self.sections_found,
        }


#: Weights sum to 1.0. Tuned so that tailoring to the job description and
#: measurable impact dominate, which is what actually separates résumés that
#: get read from ones that do not.
_RUBRIC_WEIGHTS = {
    "keywords": 0.30,
    "impact": 0.30,
    "structure": 0.20,
    "length": 0.10,
    "clarity": 0.10,
}


def job_keywords(job_description: str, limit: int = 25) -> list[str]:
    """Terms from the job description worth matching, most salient first."""
    counts: dict[str, int] = {}
    for word in re.findall(r"[A-Za-z][A-Za-z+#.]{1,}", job_description.lower()):
        cleaned = word.strip(".")
        if cleaned in _STOPWORDS or len(cleaned) < 3:
            continue
        counts[cleaned] = counts.get(cleaned, 0) + 1

    ranked = sorted(counts.items(), key=lambda item: (-item[1], item[0]))
    return [word for word, _ in ranked[:limit]]


def score_resume(resume_text: str, job_description: str = "") -> RubricResult:
    """Score a résumé against a weighted rubric. Deterministic and explainable.

    Same input always yields the same score, and every component is returned so
    a user can see *why* they got 62% rather than being handed a number.
    """
    components: dict[str, dict[str, float]] = {}
    lowered = resume_text.lower()

    # --- keywords ---------------------------------------------------------
    keywords = job_keywords(job_description) if job_description else []
    matched = [word for word in keywords if word in lowered]
    missing = [word for word in keywords if word not in lowered]
    if keywords:
        keyword_score = len(matched) / len(keywords)
    else:
        # No job description supplied: assume reasonable tailoring rather than
        # punishing the user for an input they did not provide.
        keyword_score = 0.7
    components["keywords"] = {"score": keyword_score, "weight": _RUBRIC_WEIGHTS["keywords"]}

    # --- measurable impact ------------------------------------------------
    lines = [line.strip() for line in resume_text.splitlines() if line.strip()]
    bullets = [line for line in lines if re.match(r"^([-•*]|\d+[.)])\s*", line)] or lines
    quantified = [b for b in bullets if re.search(r"\d", b)]
    verb_count = sum(1 for verb in _ACTION_VERBS if verb in lowered)

    quantified_ratio = len(quantified) / len(bullets) if bullets else 0.0
    impact_score = min(1.0, quantified_ratio * 0.7 + min(verb_count / 10.0, 1.0) * 0.3)
    components["impact"] = {"score": impact_score, "weight": _RUBRIC_WEIGHTS["impact"]}

    # --- structure --------------------------------------------------------
    found = [
        section
        for section, aliases in _SECTIONS.items()
        if any(alias in lowered for alias in aliases)
    ]
    structure_score = len(found) / len(_SECTIONS)
    components["structure"] = {"score": structure_score, "weight": _RUBRIC_WEIGHTS["structure"]}

    # --- length -----------------------------------------------------------
    words = len(re.findall(r"\S+", resume_text))
    if words < 150:
        length_score = words / 150.0 * 0.5
    elif words <= 900:
        length_score = 1.0
    else:
        # Long is not fatal, but a two-plus page résumé for an early-career role
        # costs attention.
        length_score = max(0.6, 1.0 - (words - 900) / 2000.0)
    components["length"] = {"score": length_score, "weight": _RUBRIC_WEIGHTS["length"]}

    # --- clarity ----------------------------------------------------------
    long_lines = [line for line in lines if len(line) > 220]
    all_caps = [line for line in lines if len(line) > 20 and line.isupper()]
    clarity_score = 1.0
    clarity_score -= min(0.4, len(long_lines) * 0.1)
    clarity_score -= min(0.3, len(all_caps) * 0.1)
    components["clarity"] = {
        "score": max(0.0, clarity_score),
        "weight": _RUBRIC_WEIGHTS["clarity"],
    }

    total = sum(values["score"] * values["weight"] for values in components.values())

    return RubricResult(
        total_score=max(0.0, min(1.0, total)),
        components=components,
        keyword_matches=len(matched),
        keyword_total=len(keywords),
        missing_keywords=missing,
        quantified_bullets=len(quantified),
        action_verbs=verb_count,
        sections_found=found,
    )
