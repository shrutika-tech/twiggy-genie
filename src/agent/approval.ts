// Pure server-side check for explicit confirmation in English or Hinglish.
// The LLM's claim never counts: place_order only runs when this returns true
// for the user's message immediately following a preview_order slip.

const NEGATION_OR_CONDITION =
  /\b(no|not|nope|nah|nahi|nahin|mat|dont|don't|wait|ruk|ruko|hold|stop|cancel|maybe|later|but|par|lekin|change|swap|instead|add|remove|less|more|without|except)\b|\?/i;

const EXPLICIT_YES_PATTERNS = [
  /^(yes|yeah|yep|yup|sure|ok|okay|confirm|confirmed|absolutely|definitely|done)$/,
  /^(go ahead|sounds good|looks good|all good|do it|order it|place it|place order|place the order|book it|send it|lock it)$/,
  /^(haan|ha|haa|haanji|hanji|han|bilkul|pakka|theek hai|thik hai|sahi hai|chalega|done hai)$/,
  /^(kar do|kardo|karo|order kar do|order kardo|place kar do|confirm kar do|laga do|lagado|bhej do|mangwa do)$/,
  /^(yes|haan|haanji|ha|ok|okay|sure|theek hai|thik hai)\s+(go ahead|please|pls|plz|bhai|yaar|ji|confirm|place it|place order|place the order|order it|kar do|kardo|order kar do|order kardo)$/,
  /^(please\s+)?(place|confirm|order)\s+(it|the order|this order|now)(\s+please)?$/,
  /^(haan|ha|yes)\s+(bhai|yaar|ji)\s+(kar do|kardo|place kar do|order kar do)$/,
];

function normalizeReply(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[.!,]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function isExplicitYes(message: string): boolean {
  if (!message || typeof message !== "string") return false;
  if (NEGATION_OR_CONDITION.test(message)) return false;

  const cleaned = normalizeReply(message);
  if (!cleaned || cleaned.length > 60) return false;

  return EXPLICIT_YES_PATTERNS.some((pattern) => pattern.test(cleaned));
}
