import { config } from "../config.js";

type Level = "info" | "warn" | "error";
// Structured JSON logs. Never log tokens, passwords or raw GPS history payloads.
export function log(level: Level, msg: string, fields: Record<string, unknown> = {}) {
  if (config.isTest && level === "info") return;
  const line = JSON.stringify({ ts: new Date().toISOString(), level, msg, ...fields });
  (level === "error" ? console.error : console.log)(line);
}
