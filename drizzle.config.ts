import "dotenv/config";
import { defineConfig } from "drizzle-kit";

/**
 * drizzle-kit reads neither Next's env loading nor the shell in a predictable
 * order, so `.env` is loaded explicitly here.
 */
const fallbackUrl = "postgresql://postgres:postgres@127.0.0.1:5432/prepcrew";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dbCredentials: {
    url: process.env.DATABASE_URL?.trim() || fallbackUrl,
  },
  strict: true,
  verbose: true,
});
