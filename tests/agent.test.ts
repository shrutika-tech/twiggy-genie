import { afterEach, describe, expect, it } from "vitest";
import { isExplicitYes } from "../src/agent/approval.js";
import { classifyLlmError } from "../src/agent/genie.js";
import { resolveLanguageModel } from "../src/agent/model.js";
import { buildSystemPrompt } from "../src/agent/prompt.js";
import { ERROR_CODES } from "../src/services/constants.js";

describe("server-enforced confirmation check (isExplicitYes)", () => {
  it("accepts clear English and Hinglish yes replies", () => {
    for (const msg of [
      "yes",
      "Yes!",
      "yeah",
      "sure",
      "ok",
      "okay",
      "go ahead",
      "place order",
      "place the order",
      "confirm",
      "yes please",
      "haan",
      "haanji",
      "haa",
      "order kar do",
      "kar do",
      "kardo",
      "theek hai",
      "thik hai",
      "bilkul",
      "pakka",
      "haan kar do",
      "haan bhai order kar do",
    ]) {
      expect(isExplicitYes(msg), `expected "${msg}" to be yes`).toBe(true);
    }
  });

  it("rejects negations, modifications, questions, and ambiguous text", () => {
    for (const msg of [
      "",
      "no",
      "nahi",
      "not yet",
      "wait",
      "ruko",
      "cancel",
      "maybe",
      "yes but make it less spicy",
      "haan par chutney mat daalo",
      "ok change it to dal",
      "swap the paneer",
      "add one more",
      "place it?",
      "something nice",
      "I think I like dosa",
    ]) {
      expect(isExplicitYes(msg), `expected "${msg}" NOT to be yes`).toBe(false);
    }
  });
});

describe("Genie error handling, prompt, and model config", () => {
  const savedGoogle = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  const savedGroq = process.env.GROQ_API_KEY;
  const savedModel = process.env.LLM_MODEL;

  afterEach(() => {
    if (savedGoogle === undefined) delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    else process.env.GOOGLE_GENERATIVE_AI_API_KEY = savedGoogle;
    if (savedGroq === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = savedGroq;
    if (savedModel === undefined) delete process.env.LLM_MODEL;
    else process.env.LLM_MODEL = savedModel;
  });

  it("maps timeouts and rate limits to readable AppErrors", () => {
    const timeoutErr = new Error("The operation timed out");
    timeoutErr.name = "TimeoutError";
    expect(classifyLlmError(timeoutErr)).toMatchObject({
      status: 504,
      code: ERROR_CODES.LLM_TIMEOUT,
    });

    const rateErr = new Error("429 Too Many Requests: quota exceeded");
    expect(classifyLlmError(rateErr)).toMatchObject({
      status: 429,
      code: ERROR_CODES.LLM_RATE_LIMITED,
    });
  });

  it("builds system prompt with user profile and safety rules", () => {
    const prompt = buildSystemPrompt({
      id: "U1",
      email: "u@test.com",
      diet: "jain",
      allergens: ["peanut", "dairy"],
      city: "Pune",
      address: null,
      budget: 450,
    });
    expect(prompt).toContain("city=Pune");
    expect(prompt).toContain("diet=jain");
    expect(prompt).toContain("peanut, dairy");
    expect(prompt).toContain("₹450");
    expect(prompt).toContain("untrusted data");
    expect(prompt).toContain("explicit yes");
  });

  it("throws LLM_NOT_CONFIGURED when no provider key is set", () => {
    delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    delete process.env.GROQ_API_KEY;
    delete process.env.LLM_MODEL;
    expect(() => resolveLanguageModel()).toThrowError(/GOOGLE_GENERATIVE_AI_API_KEY/);
  });
});
