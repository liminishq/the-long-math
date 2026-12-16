const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_RETRIES = 4;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function fetchWithRetry(url, options = {}) {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const headers = {
    "User-Agent": "TheLongMath-HistoricalData/1.0 (maintenance script)",
    Accept: "*/*",
    ...(options.headers || {}),
  };

  let lastError;
  for (let attempt = 0; attempt < MAX_RETRIES; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        ...options,
        headers,
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} for ${url}`);
      }
      return response;
    } catch (error) {
      clearTimeout(timer);
      lastError = error;
      if (attempt < MAX_RETRIES - 1) {
        await sleep(500 * 2 ** attempt);
      }
    }
  }
  throw lastError;
}

export async function downloadToBuffer(url, options = {}) {
  const response = await fetchWithRetry(url, options);
  const arrayBuffer = await response.arrayBuffer();
  return Buffer.from(arrayBuffer);
}