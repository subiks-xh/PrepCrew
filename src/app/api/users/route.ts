import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const email = searchParams.get("email");

  if (email) {
    const user = await db.select().from(users).where(eq(users.email, email)).limit(1);
    return NextResponse.json(user[0] ?? null);
  }

  const all = await db.select().from(users).orderBy(users.createdAt);
  return NextResponse.json(all);
}

export async function POST(req: NextRequest) {
  const body = await req.json();
  const { name, email, targetCompanies } = body;

  if (!name || !email) {
    return NextResponse.json({ error: "Name and email are required" }, { status: 400 });
  }

  try {
    const [user] = await db
      .insert(users)
      .values({ name, email, targetCompanies: targetCompanies ?? [] })
      .onConflictDoUpdate({
        target: users.email,
        set: { name, targetCompanies: targetCompanies ?? [] },
      })
      .returning();
    return NextResponse.json(user);
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Failed to create user" }, { status: 500 });
  }
}
