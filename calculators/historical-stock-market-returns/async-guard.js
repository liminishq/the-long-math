/** Latest-request-wins token for async calculator runs. */
export function createAsyncGuard() {
  let current = 0;
  return {
    begin() {
      current += 1;
      return current;
    },
    isCurrent(token) {
      return token === current;
    },
    get current() {
      return current;
    },
  };
}