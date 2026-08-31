import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatDate(date: Date | string) {
  return new Date(date).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function formatTime(date: Date | string) {
  return new Date(date).toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function scoreToColor(score: number): string {
  if (score >= 0.8) return "text-emerald-500";
  if (score >= 0.6) return "text-yellow-500";
  if (score >= 0.4) return "text-orange-500";
  return "text-red-500";
}

export function weaknessToLabel(score: number): string {
  if (score >= 0.8) return "Very Weak";
  if (score >= 0.6) return "Weak";
  if (score >= 0.4) return "Needs Practice";
  if (score >= 0.2) return "Getting Better";
  return "Strong";
}

export function weaknessToColor(score: number): string {
  if (score >= 0.8) return "bg-red-500";
  if (score >= 0.6) return "bg-orange-500";
  if (score >= 0.4) return "bg-yellow-500";
  if (score >= 0.2) return "bg-blue-500";
  return "bg-emerald-500";
}

export const TOPICS = [
  "Data Structures & Algorithms",
  "Dynamic Programming",
  "SQL & Databases",
  "Operating Systems",
  "Computer Networks",
  "OOPS Concepts",
  "System Design",
  "Aptitude & Reasoning",
  "JavaScript / Web",
  "Python Programming",
] as const;

export const COMPANIES = [
  "Cognizant GenC Next",
  "Zoho",
  "Virtusa",
  "TCS",
  "Infosys",
  "Wipro",
  "Accenture",
  "Capgemini",
  "HCL Technologies",
  "Tech Mahindra",
] as const;

export type Topic = (typeof TOPICS)[number];
export type Company = (typeof COMPANIES)[number];
