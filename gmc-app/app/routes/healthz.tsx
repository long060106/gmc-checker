// Render's health check (healthCheckPath in render.yaml); also the old cron-job.org keep-alive target.
// Two bytes of plain text: cron-job.org rejects large responses, and no database call.
export const loader = () =>
  new Response("ok", {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
