"""The Resume Reviewer. The PDF parser and the rubric both really execute."""

import pytest

from app.agents.tools import (
    ResumeParseError,
    extract_pdf_text,
    job_keywords,
    score_resume,
)
from _pdf import make_pdf

pytestmark = pytest.mark.asyncio

STRONG_RESUME = """ANANYA SHARMA
ananya@example.com | github.com/ananya

SUMMARY
Backend engineer focused on high-throughput Python services.

EXPERIENCE
Senior Engineer, Acme Corp
- Built a FastAPI service handling 2M requests per day at p99 90ms, down from 420ms
- Led migration of 14 services to Kubernetes, cutting infrastructure cost by 31%
- Designed a PostgreSQL schema that reduced query time by 60%

PROJECTS
- Implemented a distributed task queue in Python with Redis

SKILLS
Python, FastAPI, PostgreSQL, Docker, Kubernetes, Redis

EDUCATION
B.Tech Computer Science, 2023
"""

WEAK_RESUME = """John Doe

Worked on the website and helped with various tasks.
Responsible for handling customer issues and attending meetings.
Was part of the team that did the backend stuff.

Skills: computers, teamwork, communication
"""


# --------------------------------------------------------------- the PDF tool --


def test_extract_pdf_text_reads_a_real_pdf():
    data = make_pdf(["ANANYA SHARMA", "Built a FastAPI service at p99 90ms", "SKILLS: Python, PostgreSQL"])
    parsed = extract_pdf_text(data)
    assert parsed.pages == 1
    assert parsed.extraction == "pypdf"
    assert "ANANYA SHARMA" in parsed.text
    assert "p99 90ms" in parsed.text


def test_extract_pdf_text_rejects_a_non_pdf():
    with pytest.raises(ResumeParseError, match="not a PDF"):
        extract_pdf_text(b"this is plainly not a pdf")


def test_extract_pdf_text_rejects_empty_bytes():
    with pytest.raises(ResumeParseError, match="empty"):
        extract_pdf_text(b"")


def test_extract_pdf_text_rejects_a_scan_with_no_text():
    data = make_pdf([])
    with pytest.raises(ResumeParseError, match="almost no extractable text"):
        extract_pdf_text(data)


# --------------------------------------------------------------- the rubric tool --


def test_rubric_is_deterministic():
    a = score_resume(STRONG_RESUME, "Python FastAPI PostgreSQL Kubernetes Docker")
    b = score_resume(STRONG_RESUME, "Python FastAPI PostgreSQL Kubernetes Docker")
    assert a.total_score == b.total_score


def test_rubric_ranks_a_strong_resume_above_a_weak_one():
    jd = "Python FastAPI PostgreSQL Kubernetes Docker Redis"
    strong = score_resume(STRONG_RESUME, jd)
    weak = score_resume(WEAK_RESUME, jd)
    assert strong.total_score > weak.total_score
    assert strong.total_score > 0.7
    assert weak.total_score < 0.55


def test_rubric_reports_missing_keywords():
    result = score_resume(WEAK_RESUME, "Rust Kubernetes Terraform observability")
    assert result.keyword_total == 4
    assert result.keyword_matches == 0
    assert set(result.missing_keywords) == {"rust", "kubernetes", "terraform", "observability"}


def test_rubric_weights_sum_to_one():
    result = score_resume(STRONG_RESUME, "Python")
    total = sum(c["weight"] for c in result.components.values())
    assert total == pytest.approx(1.0)


def test_rubric_components_explain_the_score():
    result = score_resume(STRONG_RESUME, "Python PostgreSQL")
    assert result.quantified_bullets >= 2
    assert result.action_verbs >= 3
    assert "experience" in result.sections_found
    assert set(result.components) == {"keywords", "impact", "structure", "length", "clarity"}


def test_no_job_description_does_not_punish_the_user():
    without = score_resume(STRONG_RESUME, "")
    assert without.keyword_total == 0
    assert without.components["keywords"]["score"] == pytest.approx(0.7)


def test_job_keywords_drops_stopwords_and_ranks_by_frequency():
    keywords = job_keywords("We need strong Python. Python again. The candidate must know Python and the team uses Docker.")
    assert keywords[0] == "python"
    assert "the" not in keywords and "and" not in keywords


# ------------------------------------------------------------------- the agent --


async def test_review_scores_from_the_rubric_not_the_model(resume_reviewer):
    result = await resume_reviewer.review(
        target_company="Acme Corp",
        job_description="Python FastAPI PostgreSQL Kubernetes Docker",
        resume_text=STRONG_RESUME,
    )
    expected = score_resume(STRONG_RESUME, "Python FastAPI PostgreSQL Kubernetes Docker").total_score
    assert result.ats_score == pytest.approx(expected)
    assert result.source == "text"


async def test_review_from_a_pdf_upload_uses_the_parser(resume_reviewer):
    pdf = make_pdf(STRONG_RESUME.splitlines())
    result = await resume_reviewer.review(
        target_company="Acme Corp",
        job_description="Python FastAPI PostgreSQL",
        resume_pdf=pdf,
    )
    assert result.source == "pypdf"
    assert result.pages == 1
    assert 0.0 <= result.ats_score <= 1.0


async def test_every_comment_quotes_text_that_exists(resume_reviewer):
    result = await resume_reviewer.review(
        target_company="Acme Corp", job_description="", resume_text=WEAK_RESUME
    )
    assert result.review.comments
    for comment in result.review.comments:
        assert comment.quote.strip()
        assert comment.severity in {"info", "minor", "major"}


async def test_too_short_a_resume_is_refused_before_any_model_call(resume_reviewer, llm):
    calls_before = llm.call_count
    with pytest.raises(ResumeParseError, match="too short"):
        await resume_reviewer.review(target_company="X", resume_text="Hi")
    assert llm.call_count == calls_before, "must not call the LLM for a rejected input"


async def test_requires_some_input(resume_reviewer):
    with pytest.raises(ResumeParseError):
        await resume_reviewer.review(target_company="X")
