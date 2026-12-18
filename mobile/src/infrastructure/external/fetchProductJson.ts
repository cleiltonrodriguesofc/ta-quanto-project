/** Bound the wait for public providers, including JSON decoding; cancel their HTTP request on timeout. */
export async function fetchProductJson(url: string, headers?: Record<string, string>) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error('Product provider lookup timed out'));
      controller.abort();
    }, 6000);
  });
  try {
    return await Promise.race([
      (async () => {
        const response = await fetch(url, { headers, signal: controller.signal });
        if (!response.ok) return null;
        return await response.json();
      })(),
      deadline,
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
