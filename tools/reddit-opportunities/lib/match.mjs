function normalize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function includesPhrase(haystack, phrase) {
  return haystack.includes(normalize(phrase));
}

function hasQuestionSignal(text, signals) {
  const n = normalize(text);
  return signals.some((s) => {
    if (s === "?") return n.includes("?");
    return n.includes(normalize(s));
  });
}

function isExcludedTitle(title, patterns) {
  const n = normalize(title);
  return patterns.some((p) => n.includes(normalize(p)));
}

function topicMatches(text, topic) {
  const n = normalize(text);
  let hit = false;
  const reasons = [];
  let longestPhrase = 0;

  if (Array.isArray(topic.requireAny) && topic.requireAny.length) {
    if (!topic.requireAny.some((p) => includesPhrase(n, p))) return null;
  }

  if (Array.isArray(topic.any)) {
    for (const phrase of topic.any) {
      if (includesPhrase(n, phrase)) {
        hit = true;
        reasons.push(`phrase:${phrase}`);
        longestPhrase = Math.max(longestPhrase, normalize(phrase).length);
      }
    }
  }

  if (Array.isArray(topic.allOfAny) && topic.allOfAny.length) {
    const groupsOk = topic.allOfAny.every((group) =>
      group.some((p) => includesPhrase(n, p))
    );
    if (groupsOk) {
      hit = true;
      reasons.push("allOfAny");
    }
  }

  if (!hit) return null;

  // Prefer multi-word / longer phrases over short ticker-style hits.
  const phraseHits = reasons.filter((r) => r.startsWith("phrase:")).length;
  const lengthBonus = Math.min(6, Math.floor(longestPhrase / 4));
  const score =
    6 +
    phraseHits * 3 +
    lengthBonus +
    (reasons.includes("allOfAny") ? 2 : 0);
  return { score, reasons, longestPhrase };
}

function tokenize(text) {
  return normalize(text)
    .split(/[^a-z0-9+$%]+/)
    .filter((t) => t.length >= 3);
}

/**
 * Lightweight secondary ranking against the live search index.
 * Kept stricter so it rarely invents weak matches.
 */
function catalogFallbackScore(text, resource) {
  const n = normalize(text);
  const tokens = new Set(tokenize(text));
  let score = 0;
  const reasons = [];

  const title = normalize(resource.title);
  if (title && n.includes(title) && title.length >= 8) {
    score += 8;
    reasons.push("title-in-post");
  }

  const keywords = Array.isArray(resource.keywords) ? resource.keywords : [];
  let kwHits = 0;
  for (const kw of keywords) {
    const k = normalize(kw);
    if (!k || k.length < 4) continue;
    if (k.includes(" ") && n.includes(k)) {
      kwHits += 2;
      reasons.push(`kw:${k}`);
    } else if (!k.includes(" ") && tokens.has(k)) {
      kwHits += 1;
    }
  }
  score += Math.min(kwHits, 8);

  // Prefer specific Canadian account / fee terms if present in both.
  const boostTerms = [
    "tfsa",
    "rrsp",
    "fhsa",
    "resp",
    "rrif",
    "norbert",
    "xeqt",
    "mortgage",
    "mer",
    "withdrawal",
    "capital gains",
  ];
  for (const term of boostTerms) {
    if (n.includes(term) && (title.includes(term) || keywords.some((k) => normalize(k).includes(term)))) {
      score += 2;
      reasons.push(`boost:${term}`);
    }
  }

  if (score < 7) return null;
  return { score, reasons: reasons.slice(0, 6) };
}

export function scorePost(post, { topics, catalog, config }) {
  const title = post.title || "";
  const body = post.selftext || post.body || "";
  const blob = `${title}\n${body}`;

  if (isExcludedTitle(title, config.excludeTitlePatterns || [])) {
    return null;
  }

  const questiony =
    hasQuestionSignal(title, config.questionSignals || []) ||
    hasQuestionSignal(body.slice(0, 600), config.questionSignals || []);
  if (!questiony) return null;

  const ageHours = (Date.now() / 1000 - Number(post.createdUtc)) / 3600;
  if (!Number.isFinite(ageHours) || ageHours < 0 || ageHours > config.hoursLookback) {
    return null;
  }

  const matches = [];

  for (const topic of topics) {
    const m = topicMatches(blob, topic);
    if (!m) continue;
    matches.push({
      kind: "topic",
      id: topic.id,
      label: topic.label,
      score: m.score + (title.includes("?") ? 1 : 0),
      longestPhrase: m.longestPhrase || 0,
      reasons: m.reasons,
      resources: topic.resources || [],
      replyAngle: topic.replyAngle || "",
    });
  }

  // Catalog fallback only if no strong curated topic hit.
  const bestTopic = matches.reduce((a, b) => (b.score > (a?.score || 0) ? b : a), null);
  if (!bestTopic || bestTopic.score < 10) {
    for (const resource of catalog) {
      const m = catalogFallbackScore(blob, resource);
      if (!m) continue;
      matches.push({
        kind: "catalog",
        id: resource.url,
        label: resource.title,
        score: m.score,
        reasons: m.reasons,
        resources: [
          {
            type: resource.type,
            title: resource.title,
            url: resource.url,
          },
        ],
        replyAngle: "Only reply if the post question is directly answered by this page — skip loose keyword hits.",
      });
    }
  }

  if (!matches.length) return null;

  matches.sort(
    (a, b) =>
      b.score - a.score ||
      (b.longestPhrase || 0) - (a.longestPhrase || 0) ||
      a.label.localeCompare(b.label)
  );
  const top = matches[0];
  const totalScore = top.score + Math.min(matches.length - 1, 3);

  if (totalScore < (config.minScore || 8)) return null;

  return {
    post,
    ageHours: Math.round(ageHours * 10) / 10,
    score: totalScore,
    matches: matches.slice(0, 3),
  };
}

export function rankOpportunities(posts, ctx) {
  const scored = [];
  for (const post of posts) {
    const result = scorePost(post, ctx);
    if (result) scored.push(result);
  }
  scored.sort((a, b) => b.score - a.score || a.ageHours - b.ageHours);
  const max = ctx.config.maxResults || 25;
  return scored.slice(0, max);
}
