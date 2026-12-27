import { google } from "@ai-sdk/google";
import { groq } from "@ai-sdk/groq";
import type { LanguageModel } from "ai";
import { ERROR_CODES } from "../services/constants.js";
import { AppError } from "../services/errors.js";

const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";
const DEFAULT_GROQ_MODEL = "llama-3.3-70b-versatile";

export function resolveLanguageModel(): { model: LanguageModel; modelName: string } {
  const configured = process.env.LLM_MODEL?.trim();
  const hasGoogleKey = Boolean(process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim());
  const hasGroqKey = Boolean(process.env.GROQ_API_KEY?.trim());

  if (configured?.startsWith("google:")) {
    if (!hasGoogleKey) {
      throw new AppError(
        503,
        ERROR_CODES.LLM_NOT_CONFIGURED,
        "GOOGLE_GENERATIVE_AI_API_KEY is missing for the configured Google model.",
      );
    }
    const name = configured.slice("google:".length);
    return { model: google(name), modelName: `google:${name}` };
  }

  if (configured?.startsWith("groq:")) {
    if (!hasGroqKey) {
      throw new AppError(
        503,
        ERROR_CODES.LLM_NOT_CONFIGURED,
        "GROQ_API_KEY is missing for the configured Groq model.",
      );
    }
    const name = configured.slice("groq:".length);
    return { model: groq(name), modelName: `groq:${name}` };
  }

  if (configured) {
    if (configured.includes("gemini")) {
      if (!hasGoogleKey) {
        throw new AppError(
          503,
          ERROR_CODES.LLM_NOT_CONFIGURED,
          "GOOGLE_GENERATIVE_AI_API_KEY is missing for Gemini.",
        );
      }
      return { model: google(configured), modelName: `google:${configured}` };
    }
    if (hasGroqKey) {
      return { model: groq(configured), modelName: `groq:${configured}` };
    }
    if (hasGoogleKey) {
      return { model: google(configured), modelName: `google:${configured}` };
    }
    throw new AppError(
      503,
      ERROR_CODES.LLM_NOT_CONFIGURED,
      "Set GOOGLE_GENERATIVE_AI_API_KEY or GROQ_API_KEY to enable Genie chat.",
    );
  }

  if (hasGoogleKey) {
    return { model: google(DEFAULT_GEMINI_MODEL), modelName: `google:${DEFAULT_GEMINI_MODEL}` };
  }
  if (hasGroqKey) {
    return { model: groq(DEFAULT_GROQ_MODEL), modelName: `groq:${DEFAULT_GROQ_MODEL}` };
  }

  throw new AppError(
    503,
    ERROR_CODES.LLM_NOT_CONFIGURED,
    "Set GOOGLE_GENERATIVE_AI_API_KEY or GROQ_API_KEY to enable Genie chat.",
  );
}
