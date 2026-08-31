import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { interviewSessions, weakAreas, activityLog } from "@/db/schema";
import { eq, desc } from "drizzle-orm";
import { getOpenAIClient, MODEL } from "@/lib/openai";

interface Message {
  role: "system" | "user" | "assistant";
  content: string;
}

// Start a new interview session
export async function POST(req: NextRequest) {
  const { userId, targetCompany, interviewType = "mixed" } = await req.json();

  if (!userId || !targetCompany) {
    return NextResponse.json({ error: "userId and targetCompany required" }, { status: 400 });
  }

  // Fetch user's weak areas to prime the interviewer
  const topWeak = await db
    .select()
    .from(weakAreas)
    .where(eq(weakAreas.userId, userId))
    .orderBy(desc(weakAreas.weaknessScore))
    .limit(3);

  const weakContext = topWeak.length > 0
    ? `The student has shown weakness in: ${topWeak.map((w) => w.subtopic).join(", ")}. Subtly probe these areas.`
    : "";

  const systemPrompt = `You are an experienced technical interviewer at ${targetCompany}. 
You're conducting a ${interviewType} interview (${
    interviewType === "technical"
      ? "focus on DSA, coding, CS fundamentals"
      : interviewType === "hr"
      ? "focus on behavioral, situational, cultural fit"
      : "mix of technical and HR questions"
  }).

RULES:
- Ask ONE question at a time. Wait for the answer before asking the next.
- Ask intelligent follow-ups based on their answer — don't just move to a generic next question.
- Be professional but friendly. Simulate a real interview experience.
- After each answer, give brief verbal feedback (1 line) before asking the next question.
- After 6-8 exchanges, wrap up naturally.
${weakContext}

Start the interview now with a warm greeting and your FIRST question.`;

  const openai = getOpenAIClient();
  const greeting = await openai.chat.completions.create({
    model: MODEL,
    messages: [{ role: "system", content: systemPrompt }, { role: "user", content: "START" }],
    temperature: 0.8,
    max_tokens: 300,
  });

  const firstMessage = greeting.choices[0]?.message?.content ?? "Hello! Let's begin the interview.";
  const messages: Message[] = [
    { role: "system", content: systemPrompt },
    { role: "assistant", content: firstMessage },
  ];

  const [session] = await db
    .insert(interviewSessions)
    .values({
      userId,
      targetCompany,
      interviewType,
      messages,
      completed: false,
    })
    .returning();

  await db.insert(activityLog).values({
    userId,
    activityType: "interview_started",
    description: `Started ${interviewType} interview for ${targetCompany}`,
    metadata: { targetCompany, interviewType },
  });

  return NextResponse.json({ sessionId: session.id, message: firstMessage });
}

// Continue an interview session
export async function PUT(req: NextRequest) {
  const { sessionId, userMessage, endInterview = false } = await req.json();

  if (!sessionId || !userMessage) {
    return NextResponse.json({ error: "sessionId and userMessage required" }, { status: 400 });
  }

  const sessions = await db
    .select()
    .from(interviewSessions)
    .where(eq(interviewSessions.id, sessionId))
    .limit(1);

  if (!sessions.length) {
    return NextResponse.json({ error: "Session not found" }, { status: 404 });
  }

  const session = sessions[0];
  const messages = (session.messages as Message[]) ?? [];

  // Add user message
  messages.push({ role: "user", content: userMessage });

  const openai = getOpenAIClient();

  if (endInterview) {
    // Generate final feedback
    const feedbackCompletion = await openai.chat.completions.create({
      model: MODEL,
      messages: [
        ...messages,
        {
          role: "user",
          content:
            "The interview is now complete. Please provide structured feedback in JSON format: {overallScore: 0-10, communication: 0-10, technical: 0-10, confidence: 0-10, strengths: [...], improvements: [...], summary: '...', recommendation: 'hire'|'maybe'|'no'}",
        },
      ],
      temperature: 0.6,
      max_tokens: 600,
      response_format: { type: "json_object" },
    });

    let feedback = null;
    let overallScore = 0;
    try {
      feedback = JSON.parse(feedbackCompletion.choices[0]?.message?.content ?? "{}");
      overallScore = feedback.overallScore ?? 0;
    } catch {}

    // Generate a nice summary message
    const summaryCompletion = await openai.chat.completions.create({
      model: MODEL,
      messages: [
        ...messages,
        {
          role: "system",
          content:
            "The interview is complete. Give a warm, encouraging closing message summarizing the interview (2-3 sentences). Be constructive.",
        },
      ],
      temperature: 0.7,
      max_tokens: 150,
    });

    const closingMessage = summaryCompletion.choices[0]?.message?.content ?? "Great interview! Review your feedback below.";
    messages.push({ role: "assistant", content: closingMessage });

    await db
      .update(interviewSessions)
      .set({ messages, feedback, overallScore, completed: true, completedAt: new Date() })
      .where(eq(interviewSessions.id, sessionId));

    return NextResponse.json({ message: closingMessage, feedback, completed: true });
  }

  // Regular continuation
  const completion = await openai.chat.completions.create({
    model: MODEL,
    messages,
    temperature: 0.8,
    max_tokens: 400,
  });

  const aiReply = completion.choices[0]?.message?.content ?? "Interesting. Tell me more about that.";
  messages.push({ role: "assistant", content: aiReply });

  await db
    .update(interviewSessions)
    .set({ messages })
    .where(eq(interviewSessions.id, sessionId));

  return NextResponse.json({ message: aiReply, completed: false });
}
