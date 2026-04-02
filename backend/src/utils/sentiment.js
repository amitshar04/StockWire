const POSITIVE_WORDS = [
  "beat",
  "growth",
  "surge",
  "upside",
  "outperform",
  "buy",
  "positive",
  "bullish",
  "gain",
  "strong"
];

const NEGATIVE_WORDS = [
  "miss",
  "decline",
  "drop",
  "downgrade",
  "sell",
  "negative",
  "bearish",
  "loss",
  "risk",
  "weak"
];

export function getSentimentScore(text = "") {
  const normalized = text.toLowerCase();
  let score = 0;

  for (const token of POSITIVE_WORDS) {
    if (normalized.includes(token)) score += 1;
  }

  for (const token of NEGATIVE_WORDS) {
    if (normalized.includes(token)) score -= 1;
  }

  return score;
}

export function getSentimentLabel(score) {
  if (score >= 1) return "positive";
  if (score <= -1) return "negative";
  return "neutral";
}
