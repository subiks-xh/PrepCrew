import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "PrepCrew — Multi-Agent Placement Coach",
  description: "An AI crew that prepares you for campus placements — Diagnostician, Drill Sergeant, Interviewer & Resume Reviewer working together.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="bg-gray-950 text-gray-100 antialiased">{children}</body>
    </html>
  );
}
