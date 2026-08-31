import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "../src/App";

/**
 * Render smoke tests.
 *
 * These prove the app actually mounts and that the screens a user hits first
 * are reachable — not just that the bundle compiles. fetch is stubbed so the
 * assertions are about rendering and wiring, never about the network.
 */

function stubFetch(handler: (url: string, init?: RequestInit) => unknown) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const result = handler(url, init);
    return {
      ok: true,
      status: 200,
      json: async () => result,
    } as unknown as Response;
  });
}

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("app shell", () => {
  it("renders the login screen when signed out", async () => {
    globalThis.fetch = stubFetch(() => ({ user: null }));
    render(<App />);
    expect(await screen.findByRole("heading", { name: /prepcrew/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/email/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /sign in/i })).toBeInTheDocument();
  });

  it("shows register fields when the tab is switched", async () => {
    globalThis.fetch = stubFetch(() => ({ user: null }));
    render(<App />);
    await userEvent.click(await screen.findByRole("tab", { name: /register/i }));
    expect(screen.getByLabelText(/^name$/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/target companies/i)).toBeInTheDocument();
  });

  it("loads the dashboard for an authenticated user", async () => {
    localStorage.setItem("prepcrew.access", "token");
    globalThis.fetch = stubFetch((url) => {
      if (url.includes("/auth/me")) {
        return { user: { id: "u1", email: "a@b.dev", name: "Ana", targetCompanies: [] } };
      }
      if (url.includes("/dashboard")) {
        return {
          stats: { completedQuizzes: 3, avgQuizScore: 62, completedInterviews: 1, bestAtsScore: 71 },
          scoreTrend: [{ date: "2026-01-01", score: 60, topic: "Graphs" }],
          radarData: [],
          topWeakAreas: [
            {
              id: "w1", topic: "Graphs", subtopic: "cycle detection",
              mastery: 0.2, confidence: 0.5, samples: 2, prevMastery: 0.1, lastSeen: "",
            },
          ],
          recentActivity: [],
          recentInterviews: [],
        };
      }
      return {};
    });

    render(<App />);
    expect(await screen.findByText("Ana")).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: /dashboard/i })).toBeInTheDocument();
    // The weak area came from the stubbed API, so this proves the data path renders.
    await waitFor(() =>
      expect(screen.getByText(/cycle detection/i)).toBeInTheDocument()
    );
  });

  it("renders the navigation with a skip link for keyboard users", async () => {
    localStorage.setItem("prepcrew.access", "token");
    globalThis.fetch = stubFetch((url) =>
      url.includes("/auth/me")
        ? { user: { id: "u1", email: "a@b.dev", name: "Ana", targetCompanies: [] } }
        : { stats: {}, scoreTrend: [], radarData: [], topWeakAreas: [], recentActivity: [], recentInterviews: [] }
    );
    render(<App />);
    expect(await screen.findByRole("link", { name: /skip to content/i })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: /main/i })).toBeInTheDocument();
  });
});
