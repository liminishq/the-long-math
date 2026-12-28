function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function decodeHtmlEntities(text) {
  return String(text || "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'");
}

function stripTags(html) {
  return decodeHtmlEntities(String(html || "").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function postIdFromPermalink(permalink) {
  const m = String(permalink || "").match(/\/comments\/([a-z0-9]+)\//i);
  return m ? m[1] : "";
}

export function loadRedditEnv(env = process.env) {
  return {
    clientId: env.REDDIT_CLIENT_ID || "",
    clientSecret: env.REDDIT_CLIENT_SECRET || "",
    username: env.REDDIT_USERNAME || "",
    userAgent: env.REDDIT_USER_AGENT || "",
  };
}

export function hasOAuthCredentials(creds) {
  return Boolean(creds?.clientId && creds?.clientSecret);
}

async function fetchWithRetry(url, options, { retries = 4, delayMs = 2500 } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, options);
      if (res.status === 429 || res.status >= 500) {
        const wait = delayMs * Math.pow(2, attempt);
        await sleep(wait);
        lastErr = new Error(`HTTP ${res.status} for ${url}`);
        continue;
      }
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`HTTP ${res.status} for ${url}: ${body.slice(0, 180)}`);
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (attempt === retries) break;
      await sleep(delayMs * Math.pow(2, attempt));
    }
  }
  throw lastErr || new Error(`Failed to fetch ${url}`);
}

export async function getOAuthToken(creds, userAgent) {
  const auth = Buffer.from(`${creds.clientId}:${creds.clientSecret}`).toString("base64");
  const body = new URLSearchParams({ grant_type: "client_credentials" });
  const res = await fetchWithRetry(
    "https://www.reddit.com/api/v1/access_token",
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "User-Agent": userAgent,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body,
    },
    { retries: 2, delayMs: 2000 }
  );
  const json = await res.json();
  if (!json.access_token) {
    throw new Error("Reddit OAuth did not return access_token. Check client id/secret.");
  }
  return json.access_token;
}

function normalizeOAuthPost(child, subreddit) {
  const d = child?.data || {};
  if (d.stickied) return null;
  return {
    id: d.id,
    subreddit: d.subreddit || subreddit,
    title: d.title || "",
    selftext: d.selftext || "",
    author: d.author || "",
    permalink: d.permalink ? `https://www.reddit.com${d.permalink}` : d.url || "",
    url: d.url || "",
    createdUtc: Number(d.created_utc) || 0,
    numComments: Number(d.num_comments) || 0,
    score: Number(d.score) || 0,
    linkFlairText: d.link_flair_text || "",
    source: "oauth",
  };
}

export async function fetchSubredditNewOAuth({
  subreddit,
  token,
  userAgent,
  limit = 50,
}) {
  const url = `https://oauth.reddit.com/r/${encodeURIComponent(subreddit)}/new?limit=${Math.min(
    limit,
    100
  )}&raw_json=1`;
  const res = await fetchWithRetry(
    url,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        "User-Agent": userAgent,
      },
    },
    { retries: 3, delayMs: 2000 }
  );
  const json = await res.json();
  const children = json?.data?.children || [];
  return children.map((c) => normalizeOAuthPost(c, subreddit)).filter(Boolean);
}

function parseAtomEntries(xml, subreddit) {
  const entries = [...String(xml).matchAll(/<entry>([\s\S]*?)<\/entry>/g)];
  return entries
    .map((match) => {
      const block = match[1];
      const title = stripTags((block.match(/<title[^>]*>([\s\S]*?)<\/title>/) || [])[1] || "");
      const link = (block.match(/<link[^>]*href="([^"]+)"/) || [])[1] || "";
      const updated = (block.match(/<updated>([^<]+)<\/updated>/) || [])[1] || "";
      const contentHtml = (block.match(/<content[^>]*>([\s\S]*?)<\/content>/) || [])[1] || "";
      const selftext = stripTags(contentHtml).slice(0, 4000);
      const createdUtc = updated ? Math.floor(new Date(updated).getTime() / 1000) : 0;
      const id = postIdFromPermalink(link) || `${subreddit}-${createdUtc}-${title.slice(0, 24)}`;
      if (!title || !link) return null;
      return {
        id,
        subreddit,
        title,
        selftext,
        author: "",
        permalink: link.split("?")[0],
        url: link.split("?")[0],
        createdUtc,
        numComments: 0,
        score: 0,
        linkFlairText: "",
        source: "rss",
      };
    })
    .filter(Boolean);
}

export async function fetchSubredditNewRss({ subreddit, userAgent, limit = 50 }) {
  // Reddit Atom often ignores limit; we still request it and slice locally.
  const url = `https://www.reddit.com/r/${encodeURIComponent(subreddit)}/new/.rss?limit=${Math.min(
    limit,
    100
  )}`;
  const res = await fetchWithRetry(
    url,
    {
      headers: {
        "User-Agent": userAgent,
        Accept: "application/atom+xml, application/xml, text/xml, */*",
      },
    },
    { retries: 5, delayMs: 3000 }
  );
  const xml = await res.text();
  return parseAtomEntries(xml, subreddit).slice(0, limit);
}

export async function fetchRecentPosts({
  subreddits,
  config,
  creds,
  onProgress = () => {},
}) {
  const userAgent =
    creds.userAgent ||
    config.userAgent ||
    "the-long-math:opportunity-finder:v0.1 (personal research)";
  const delayMs = config.requestDelayMs || 2500;
  const limit = config.maxPostsPerSubreddit || 50;
  const posts = [];
  let mode = "rss";

  let token = null;
  if (hasOAuthCredentials(creds)) {
    token = await getOAuthToken(creds, userAgent);
    mode = "oauth";
  }

  for (let i = 0; i < subreddits.length; i++) {
    const subreddit = subreddits[i];
    onProgress(`Fetching r/${subreddit} via ${mode}...`);
    try {
      const batch = token
        ? await fetchSubredditNewOAuth({ subreddit, token, userAgent, limit })
        : await fetchSubredditNewRss({ subreddit, userAgent, limit });
      posts.push(...batch);
      onProgress(`  got ${batch.length} posts`);
    } catch (err) {
      onProgress(`  failed: ${err.message}`);
    }
    if (i < subreddits.length - 1) await sleep(delayMs);
  }

  // Dedupe by id
  const byId = new Map();
  for (const p of posts) {
    if (!byId.has(p.id)) byId.set(p.id, p);
  }
  return { posts: [...byId.values()], mode };
}
