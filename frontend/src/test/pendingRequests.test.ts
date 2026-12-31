import { delay, http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { server } from '../mocks/server';
import { pendingRequestCount, waitForRequestsToFinish } from './pendingRequests';

const url = 'http://api.test/api/v1/health';

function slowHealth(ms: number) {
  server.use(
    http.get(url, async () => {
      await delay(ms);
      return HttpResponse.json({ status: 'ok', version: 'test' });
    }),
  );
}

describe('waiting for requests that are still on their way', () => {
  it('sees a request in flight and waits until it has finished', async () => {
    slowHealth(150);
    const request = fetch(url);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(pendingRequestCount()).toBe(1);

    await waitForRequestsToFinish();
    expect(pendingRequestCount()).toBe(0);
    expect((await request).status).toBe(200);
  });

  it('a late upload is finished before the next test can see it', async () => {
    // Stands in for the event upload that unmounting a screen starts.
    const seen: string[] = [];
    server.use(
      http.post('http://api.test/api/v1/sessions/:id/events', async ({ request }) => {
        await delay(100);
        seen.push(((await request.json()) as { item_id: string }).item_id);
        return HttpResponse.json({ accepted: 1 }, { status: 202 });
      }),
    );
    void fetch('http://api.test/api/v1/sessions/s1/events', { method: 'POST', body: JSON.stringify({ item_id: 'item-1' }) });
    await waitForRequestsToFinish();
    expect(seen).toEqual(['item-1']);
  });

  it('gives up after the time limit instead of hanging, and the request still completes', async () => {
    slowHealth(300);
    const request = fetch(url);
    await new Promise((resolve) => setTimeout(resolve, 20));
    await waitForRequestsToFinish(50);
    expect(pendingRequestCount()).toBe(1); // still running: it stopped waiting, it did not hang
    await waitForRequestsToFinish();
    expect(pendingRequestCount()).toBe(0);
    expect((await request).status).toBe(200);
  });

  it('returns at once when nothing is in flight', async () => {
    const started = Date.now();
    await waitForRequestsToFinish();
    expect(pendingRequestCount()).toBe(0);
    expect(Date.now() - started).toBeLessThan(500);
  });
});
