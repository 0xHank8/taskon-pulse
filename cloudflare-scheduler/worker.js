function requestHeaders(env) {
  return {
    "content-type": "application/json",
    "x-taskon-pulse-scheduler": env.SCHEDULER_SECRET,
    "OAI-Sites-Authorization": `Bearer ${env.SITE_BYPASS_TOKEN}`,
  };
}

async function invoke(path, env, body = {}) {
  if (!env.SITE_URL) throw new Error("SITE_URL is not configured");
  const siteUrl = new URL(env.SITE_URL).origin;
  const response = await fetch(`${siteUrl}${path}`, {
    method: "POST",
    headers: requestHeaders(env),
    body: JSON.stringify(body),
  });
  const responseBody = await response.text();
  if (!response.ok) {
    throw new Error(`${path} returned ${response.status}: ${responseBody.slice(0, 180)}`);
  }
}

async function runScheduledJobs(scheduledTime, env) {
  const at = new Date(scheduledTime);
  const jobs = [invoke("/api/internal/screenshots/run", env)];

  if (at.getUTCMinutes() === 5) {
    jobs.push(invoke("/api/internal/scheduled", env, { cron: "5 * * * *" }));
  }
  if (at.getUTCMinutes() === 15 && at.getUTCHours() % 6 === 0) {
    jobs.push(invoke("/api/internal/scheduled", env, { cron: "15 */6 * * *" }));
  }
  if (at.getUTCDay() === 0 && at.getUTCHours() === 19 && at.getUTCMinutes() === 30) {
    jobs.push(invoke("/api/internal/scheduled", env, { cron: "30 19 * * 0" }));
  }
  if (at.getUTCHours() === 18 && at.getUTCMinutes() === 30) {
    jobs.push(invoke("/api/internal/scheduled", env, { cron: "30 18 * * *" }));
  }

  const results = await Promise.allSettled(jobs);
  const failures = results.filter((result) => result.status === "rejected");
  if (failures.length) throw new Error(`${failures.length} scheduled job(s) failed`);
}

const worker = {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(runScheduledJobs(controller.scheduledTime, env));
  },
  async fetch(request) {
    if (new URL(request.url).pathname !== "/health") {
      return new Response("Not found", { status: 404 });
    }
    return Response.json({ ok: true, cadence: "*/5 * * * *" });
  },
};

export default worker;
