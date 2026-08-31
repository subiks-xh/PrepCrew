import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { resumeReviews, activityLog } from "@/db/schema";
import { eq } from "drizzle-orm";
import { getOpenAIClient, MODEL } from "@/lib/openai";

export async function POST(req: NextRequest) {
  const { userId, targetCompany, jobDescription, resumeText } = await req.json();

  if (!userId || !targetCompany || !resumeText) {
    return NextResponse.json({ error: "userId, targetCompany, and resumeText required" }, { status: 400 });
  }

  const openai = getOpenAIClient();

  const jdContext = jobDescription
    ? `Job Description:\n${jobDescription}`
    : `Target: ${targetCompany} (standard placement requirements)`;

  const completion = await openai.chat.completions.create({
    model: MODEL,
    messages: [
      {
        role: "system",
        content: `You are the Resume Reviewer agent in PrepCrew — an expert ATS and placement cell consultant.
Your job: score a student's resume against a company JD and give actionable improvement advice.

Return a JSON object with:
{
  "atsScore": 0-100,
  "impactScore": 0-100,
  "clarityScore": 0-100,
  "keywordsFound": ["keyword1", "keyword2"],
  "keywordsMissing": ["keyword3", "keyword4"],
  "strengths": ["strength1", "strength2", "strength3"],
  "improvements": [
    {"section": "Experience", "issue": "...", "suggestion": "..."},
    {"section": "Skills", "issue": "...", "suggestion": "..."}
  ],
  "rewriteSuggestions": [
    {"original": "...", "improved": "...", "reason": "..."}
  ],
  "summary": "2-3 sentence overall assessment",
  "passATS": true|false
}`,
      },
      {
        role: "user",
        content: `${jdContext}

Resume:
${resumeText}

Analyze this resume for ${targetCompany} placement. Be specific and actionable.`,
      },
    ],
    temperature: 0.5,
    max_tokens: 1500,
    response_format: { type: "json_object" },
  });

  let feedback = null;
  let atsScore = 0;
  try {
    feedback = JSON.parse(completion.choices[0]?.message?.content ?? "{}");
    atsScore = feedback.atsScore ?? 0;
  } catch {
    return NextResponse.json({ error: "Failed to parse AI response" }, { status: 500 });
  }

  const [review] = await db
    .insert(resumeReviews)
    .values({
      userId,
      targetCompany,
      jobDescription: jobDescription ?? "",
      resumeText,
      atsScore,
      feedback,
    })
    .returning();

  await db.insert(activityLog).values({
    userId,
    activityType: "resume_reviewed",
    description: `Resume reviewed for ${targetCompany}`,
    metadata: { atsScore, targetCompany },
  });

  return NextResponse.json({ reviewId: review.id, atsScore, feedback });
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const userId = searchParams.get("userId");

  if (!userId) {
    return NextResponse.json({ error: "userId required" }, { status: 400 });
  }

  const reviews = await db
    .select()
    .from(resumeReviews)
    .where(eq(resumeReviews.userId, parseInt(userId)))
    .orderBy(resumeReviews.createdAt);

  return NextResponse.json(reviews);
}
