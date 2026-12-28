# Reddit opportunity finder

Local helper that scans recent Canadian personal-finance subreddit posts and flags ones that a **live** Long Math article or calculator could **directly** answer.

It does **not** post replies. You keep drafting human, helpful comments.

## Why this exists

Manual Reddit scanning across several subs is slow. Most posts are not a fit. This tool narrows the queue to high-confidence overlaps with your published catalog.

## Quick start (no Reddit API approval needed)

Reddit declined self-serve API keys for this use case. The finder still works via **RSS discovery**:

```bash
npm run reddit:opportunities
```

It slowly reads `/new` feeds from the configured Canadian PF subreddits, then keeps only posts that look like a direct fit for a live Long Math page.

Expect ~1 minute for a full pass (delays avoid Reddit rate limits).

Outputs: `tools/reddit-opportunities/out/latest.md`

### Optional: official API later

If Reddit ever approves Data API access, put credentials in repo-root `.env` (see `.env.example`) and the same command will use OAuth instead of RSS.

## How matching works

1. Pull recent posts from configured subs (`config.json`)
2. Keep question-like posts inside the lookback window
3. Score against curated topics in `topics.json` (high precision)
4. Optionally fall back to `assets/data/search-index.json` keyword overlap
5. Print ranked opportunities with suggested Long Math URLs + a reply angle

Tune precision in:

- `topics.json` — add phrases / resource links when you publish new pages
- `config.json` — subreddits, hours, thresholds

## Good engagement habits

- Answer the person’s question first; link second
- Prefer one relevant calculator/article, not a dump of links
- Skip weak keyword matches — if you’d feel spammy, don’t comment
- Disclose affiliation lightly when linking your own site
- This tool is a discovery aid, not an auto-poster

## Notes

- Default mode is RSS discovery (no API keys).
- Reddit may rate-limit if you run it too often; wait a few minutes and retry.
- `seen.json` hides posts already shown; use `--include-seen` to show them again.
- Offline matcher test: `npm run reddit:opportunities:fixture`
