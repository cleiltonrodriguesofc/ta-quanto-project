import { fetchProductJson } from '../fetchProductJson';

describe('fetchProductJson', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('ends a stalled provider request at the deadline and aborts it', async () => {
    jest.useFakeTimers();
    const request = jest.spyOn(global, 'fetch').mockReturnValue(new Promise(() => {}));
    const promise = fetchProductJson('https://example.test/product');
    const assertion = expect(promise).rejects.toThrow('timed out');
    jest.advanceTimersByTime(6000);
    await assertion;
    expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });
});
