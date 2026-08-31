import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { UserProvider } from "@/context/UserContext";
import "./globals.css";

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: "PrepCrew — Multi-Agent Placement Coach",
    template: "%s · PrepCrew",
  },
  description:
    "An AI crew that prepares you for campus placements — a Diagnostician, Drill Sergeant, Interviewer and Resume Reviewer sharing one memory of your weak areas.",
  keywords: [
    "placement preparation",
    "mock interview",
    "campus placement",
    "AI coach",
    "multi-agent",
    "resume review",
    "Cognizant",
    "Zoho",
    "TCS",
  ],
  applicationName: "PrepCrew",
  openGraph: {
    title: "PrepCrew — Multi-Agent Placement Coach",
    description:
      "Four specialised AI agents that share a memory of your weak areas and prep you for campus placements together.",
    type: "website",
    url: siteUrl,
    siteName: "PrepCrew",
  },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  themeColor: "#030712",
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="bg-gray-950 text-gray-100 antialiased">
        <UserProvider>{children}</UserProvider>
      </body>
    </html>
  );
}
