export default {
  // =====================================================
  // AUTO SCHEDULER (Cron Trigger) -- sabhi bot ka time yahan hai
  // Cron:  30 0,1,2,4,6,7,8,10,12,13,15 * * *
  // =====================================================
  async scheduled(event, env, ctx) {
    const job = ["bgtechlab/Job-Page-Auto-Publisher", "auto-publish.yml", { dry_run: "false" }];
    const guide = ["bgtechlab/amazon_to_blogger", "auto-guide.yml", { dry_run: "false" }];
    const trending = ["bgtechlab/Trending-Topic-Finder", "daily-auto-run.yml", { scheduled: "true" }];
    const techglow = ["bgsarkariresult/TechGlow-India", "tech-review-bot.yml", { auto: "true" }];
    const podcast = ["bgsarkariresult/BG-Podcast-AI", "podcast_auto.yml", { dry_run: "false" }];
    const documentary = ["bgtechlab/documentary", "documentary.yml", { topic: "auto", minutes: "7", privacy: "private" }];
    const reels = ["bgtechlab/BG-Reels-Bot", "reels-bot.yml", { auto: "true" }];
    const tgquiz = ["bgsarkariresult/BGCareerXpress", "tg-quiz.yml", {}];
    const quiz = ["bgsarkariresult/BGCareerXpress", "auto-quiz.yml", {}];
    const short = ["bgsarkariresult/BGCareerXpress", "auto-short.yml", {}];   // Shorts: YouTube par 12:00, 4:00, 8:00

    // key = IST time, value = us waqt chalne wale bot
    const plan = {
      "06:00": [trending, quiz, short],
      "07:00": [job, reels],                 // BK GrowUp 8:07, TechGlow Reels 8:07
      "08:00": [techglow, guide, tgquiz],            // TechGlow 9:00
      "10:00": [documentary],                // Documentary 11:00
      "12:00": [podcast, quiz, short],              // Podcast 1:00
      "13:00": [reels],                      // TechGlow Reels 2:07
      "14:00": [job, tgquiz],                  // BK GrowUp 3:00
      "16:00": [documentary, quiz, short],          // Documentary 5:00 (roz 2 video: 11:00 + 5:00)
      "18:00": [trending, techglow, guide, tgquiz],  // TechGlow 7:00
      "19:00": [job, podcast, quiz, short],         // BK GrowUp 8:00, Podcast 8:00
      "21:00": [reels],                      // TechGlow Reels 10:07
    };

    const ist = new Date(event.scheduledTime + 5.5 * 60 * 60 * 1000).toISOString().slice(11, 16);
    const failed = [];

    for (const [repo, workflow, inputs] of plan[ist] || []) {
      const token = repo.startsWith("bgtechlab/") ? env.GH_TOKENOK : env.GH_TOKEN;
      const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${workflow}/dispatches`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "User-Agent": "BG-Automation-Worker",
          "X-GitHub-Api-Version": "2022-11-28",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ref: "main", inputs }),
      });
      if (!res.ok) failed.push(`${repo}: ${res.status} ${await res.text()}`);
    }

    if (failed.length) throw new Error(failed.join(" | "));
  },

  async fetch(request, env, ctx) {
    const ALLOWED = "https://bgsarkariresult.github.io";

    const cors = {
      "Access-Control-Allow-Origin": ALLOWED,
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Content-Type": "application/json",
    };

    const response = (data, status = 200) =>
      new Response(JSON.stringify(data, null, 2), {
        status,
        headers: cors,
      });

    // =========================
    // OPTIONS / CORS
    // =========================

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: cors,
      });
    }

    const url = new URL(request.url);
    // =====================================================
    // LIVE DASHBOARD STATUS API (read-only; uses existing owner-specific tokens)
    // =====================================================
    if (request.method === "GET" && url.pathname === "/api/status") {
      const cache = caches.default;
      const cacheKey = new Request(new URL("/api/status", url.origin).toString(), {method:"GET"});
      const forceRefresh = url.searchParams.get("refresh") === "1";
      let cached = await cache.match(cacheKey);
      // refresh=1 बार-बार आए तो भी GitHub से 15 सेकंड में एक बार ही पूछें
      if (cached && forceRefresh && Date.now() - Number(cached.headers.get("X-Cached-At") || 0) > 15000) cached = null;
      if (cached) {
        return new Response(cached.body, {status:cached.status, headers:{...Object.fromEntries(cached.headers), ...cors, "X-Live-Cache":"HIT"}});
      }
      try {
        const cfgRes = await fetch("https://raw.githubusercontent.com/bgsarkariresult/BG-Automation/main/config.json", {headers:{"Accept":"application/vnd.github+json"}});
        if (!cfgRes.ok) throw new Error("Could not load dashboard config: " + cfgRes.status);
        const cfg = await cfgRes.json();
        const bots = await Promise.all((cfg.bots || []).map(async (b) => {
          const owner = String(b.repo || "").split("/")[0].toLowerCase();
          const token = owner === "bgsarkariresult" ? env.GH_TOKEN : owner === "bgtechlab" ? env.GH_TOKENOK : null;
          if (!token) return {...b, status:"api_error", runs:[], api_error:"No configured token for repo owner"};
          const headers = {
            Authorization:"Bearer " + token,
            Accept:"application/vnd.github+json",
            "User-Agent":"BG-Automation-Worker",
            "X-GitHub-Api-Version":"2022-11-28"
          };
          const base = "https://api.github.com/repos/" + b.repo + "/actions/";
          const endpoint = b.workflow ? "workflows/" + encodeURIComponent(b.workflow) + "/runs" : "runs";
          try {
            const response = await fetch(base + endpoint + "?per_page=20", {headers});
            if (!response.ok) {
              let detail = "";
              try { const e = await response.clone().json(); detail = e.message || ""; } catch (_) {}
              return {...b, status:"api_error", runs:[], api_error:"GitHub API " + response.status + (detail ? ": " + detail : "")};
            }
            const data = await response.json();
            const runs = (data.workflow_runs || []).map(x => ({
              id:x.id, number:x.run_number, s:x.conclusion || x.status,
              t:x.updated_at, started:x.run_started_at, created:x.created_at,
              d:x.run_started_at ? Math.max(0, Math.floor((new Date(x.updated_at)-new Date(x.run_started_at))/1000)) : 0,
              e:x.event, n:x.display_title || x.name, branch:x.head_branch,
              actor:x.actor?.login || "", u:x.html_url
            }));
            const latest = runs[0];
            const row = {...b, status:latest?.s || "unknown", runs};
            if (latest && (latest.s === "in_progress" || latest.s === "queued")) {
              try {
                const jr = await fetch(base + "runs/" + latest.id + "/jobs?per_page=100", {headers});
                if (jr.ok) {
                  const jobs = (await jr.json()).jobs || [];
                  const terminal = jobs.length > 0 && jobs.every(j => j.status === "completed" && ["success","skipped","neutral"].includes(j.conclusion || ""));
                  if (terminal) { latest.s = "success"; row.status = "success"; }
                }
              } catch (_) {}
            }
            return row;
          } catch (e) {
            return {...b, status:"api_error", runs:[], api_error:String(e.message || e)};
          }
        }));
        const now = new Date().toISOString();
        const body = JSON.stringify({ok:true, source:"GitHub Actions REST API", updated:now, bots});
        const response = new Response(body, {headers:{...cors, "Content-Type":"application/json; charset=utf-8", "Cache-Control":"public, max-age=60", "X-Cached-At":String(Date.now()), "X-Live-Cache":"MISS"}});
        if (bots.some(b => b.status !== "api_error")) ctx?.waitUntil?.(cache.put(cacheKey, response.clone()));
        return response;
      } catch (e) {
        return new Response(JSON.stringify({ok:false, error:String(e.message || e)}), {status:502, headers:{...cors, "Content-Type":"application/json; charset=utf-8"}});
      }
    }


    // =====================================================
    // FAIL की वजह: सिर्फ़ click पर (read-only)
    // =====================================================
    if (request.method === "GET" && url.pathname === "/api/failed") {
      const repo = url.searchParams.get("repo") || "";
      const runId = url.searchParams.get("run_id") || "";
      const READ_REPOS = [
        "bgsarkariresult/BG-Automation", "bgsarkariresult/SG-News18", "bgsarkariresult/TechGlow-India",
        "bgsarkariresult/Bk-growup-", "bgsarkariresult/BG-Podcast-AI", "bgsarkariresult/BGCareerXpress",
        "bgsarkariresult/bgsarkariresult", "bgsarkariresult/youtube-live-bot",
        "bgtechlab/bgtech", "bgtechlab/Trending-Topic-Finder", "bgtechlab/BG-Reels-Bot", "bgtechlab/History-Facts",
        "bgtechlab/News-Blog-Auto-Publisher", "bgtechlab/Job-Page-Auto-Publisher", "bgtechlab/amazon_to_blogger",
        "bgtechlab/documentary",
      ];
      const known = READ_REPOS.find((r) => r.toLowerCase() === repo.toLowerCase());
      if (!known || !/^\d{1,20}$/.test(runId)) return response({ ok: false, error: "Invalid repo/run_id" }, 400);
      const token = known.startsWith("bgtechlab/") ? env.GH_TOKENOK : env.GH_TOKEN;
      const key = new Request(`${url.origin}/api/failed?repo=${known}&run_id=${runId}`);
      const hit = await caches.default.match(key);
      if (hit) return new Response(hit.body, { headers: cors });
      const jr = await fetch(`https://api.github.com/repos/${known}/actions/runs/${runId}/jobs?per_page=100`, {
        headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json", "User-Agent": "BG-Automation-Worker", "X-GitHub-Api-Version": "2022-11-28" },
      });
      if (!jr.ok) return response({ ok: false, error: "GitHub API " + jr.status }, 502);
      let failed = null;
      for (const j of (await jr.json()).jobs || []) {
        const step = (j.steps || []).find((x) => x.conclusion === "failure");
        if (step) { failed = { job: j.name, step: step.name }; break; }
      }
      const body = JSON.stringify({ ok: true, failed });
      if (failed) ctx?.waitUntil?.(caches.default.put(key, new Response(body, { headers: { "Cache-Control": "public, max-age=3600" } })));
      return new Response(body, { headers: cors });
    }

    // =====================================================
    // ALLOWED REPOSITORIES
    // =====================================================

    const allowedRepos = {

      // =========================
      // BGSARKARIRESULT
      // =========================

      "bgsarkariresult/BG-Automation": {
        secret: "GH_TOKEN",
      },

      "bgsarkariresult/SG-News18": {
        secret: "GH_TOKEN",
      },

      "bgsarkariresult/TechGlow-India": {
        secret: "GH_TOKEN",
      },

      "bgsarkariresult/bk-growup-": {
        secret: "GH_TOKEN",
      },

      "bgsarkariresult/Bk-growup-": {
        secret: "GH_TOKEN",
      },
      "bgsarkariresult/BG-Podcast-AI": {
        secret: "GH_TOKEN",
      },
      "bgsarkariresult/BGCareerXpress": {
        secret: "GH_TOKEN",
      },
      
      // =========================
      // BGTECHLAB
      // =========================

      "bgtechlab/bgtech": {
        secret: "GH_TOKENOK",
      },

      "bgtechlab/Trending-Topic-Finder": {
        secret: "GH_TOKENOK",
      },

      "bgtechlab/BG-Reels-Bot": {
        secret: "GH_TOKENOK",
      },

      "bgtechlab/History-Facts": {
        secret: "GH_TOKENOK",
      },

      "bgtechlab/News-Blog-Auto-Publisher": {
        secret: "GH_TOKENOK",
      },

      "bgtechlab/Job-Page-Auto-Publisher": {
        secret: "GH_TOKENOK",
      },

      "bgtechlab/amazon_to_blogger": {
        secret: "GH_TOKENOK",
      },

      "bgtechlab/documentary": {
        secret: "GH_TOKENOK",
      },

    };

    // =====================================================
    // METHOD CHECK
    // =====================================================

    if (request.method !== "POST") {
      return response(
        {
          ok: false,
          error: "Method galat",
        },
        405
      );
    }

    // =====================================================
    // ORIGIN CHECK
    // =====================================================

    if (request.headers.get("Origin") !== ALLOWED) {
      return response(
        {
          ok: false,
          error: "Ijazat nahi",
        },
        403
      );
    }

    // =====================================================
    // REQUEST BODY
    // =====================================================

    let body;

    try {
      body = await request.json();
    } catch {
      return response({ ok: false, error: "Invalid JSON" }, 400);
    }

    // =====================================================
    // PASSWORD (Cloudflare Secret: DASH_PIN)
    // =====================================================

    if (!env.DASH_PIN) {
      return response({ ok: false, error: "Cloudflare secret DASH_PIN missing hai" }, 503);
    }

    if (!body || typeof body.pin !== "string" || body.pin.trim() !== String(env.DASH_PIN).trim()) {
      return response({ ok: false, status: 401, error: "PIN गलत है या नहीं दिया गया" }, 401);
    }

    // =====================================================
    // DEFAULT VALUES
    // =====================================================

    const repo =
      body.repo ||
      "bgsarkariresult/BG-Automation";

    const workflow =
      body.workflow ||
      "sync.yml";

    const ref =
      body.ref ||
      "main";

    const inputs = body.inputs;

    // =====================================================
    // REPOSITORY CHECK
    // =====================================================

    const repoConfig =
      allowedRepos[repo];

    if (!repoConfig) {
      return response(
        {
          ok: false,
          error:
            "Repository allowed list mein nahi hai",
          repo,
        },
        403
      );
    }

    // =====================================================
    // SECRET
    // =====================================================

    const tokenName =
      repoConfig.secret;

    const token =
      env[tokenName];

    if (!token) {
      return response(
        {
          ok: false,
          error:
            `Cloudflare secret ${tokenName} missing hai`,
          repo,
        },
        500
      );
    }

    // =====================================================
    // GITHUB HEADERS
    // =====================================================

    const headers = {
      Authorization:
        `Bearer ${token}`,

      Accept:
        "application/vnd.github+json",

      "User-Agent":
        "BG-Automation-Worker",

      "X-GitHub-Api-Version":
        "2022-11-28",
    };

    // =====================================================
    // LIST WORKFLOWS
    // =====================================================

    if (
      body.action ===
      "workflows"
    ) {
      const workflowResponse =
        await fetch(
          `https://api.github.com/repos/${repo}/actions/workflows?per_page=100`,
          {
            headers,
          }
        );

      if (!workflowResponse.ok) {
        return response(
          {
            ok: false,
            status:
              workflowResponse.status,
            repo,
            error:
              (
                await workflowResponse.text()
              ).slice(0, 500),
          },
          502
        );
      }

      const workflowData =
        await workflowResponse.json();

      const workflows =
        workflowData.workflows ||
        [];

      return response({
        ok: true,

        repo,

        workflows:
          workflows.map(
            (w) => ({
              id: w.id,
              name: w.name,
              path: w.path,
              state: w.state,
              html_url:
                w.html_url,
            })
          ),
      });
    }

    // =====================================================
    // LIVE LOGS
    // =====================================================

    if (
      body.action ===
      "logs"
    ) {
      // -------------------------
      // WORKFLOW RUNS
      // -------------------------

      const runsResponse =
        await fetch(
          `https://api.github.com/repos/${repo}/actions/workflows/${encodeURIComponent(workflow)}/runs?per_page=5`,
          {
            headers,
          }
        );

      if (!runsResponse.ok) {
        return response(
          {
            ok: false,
            status:
              runsResponse.status,
            repo,
            workflow,
            error:
              (
                await runsResponse.text()
              ).slice(0, 500),
          },
          502
        );
      }

      const runsData =
        await runsResponse.json();

      const runs =
        runsData.workflow_runs ||
        [];

      // -------------------------
      // SELECT RUN
      // -------------------------

      const run =
        body.run_id
          ? runs.find(
              (x) =>
                String(x.id) ===
                String(
                  body.run_id
                )
            )
          : runs[0];

      if (!run) {
        return response({
          ok: true,
          repo,
          workflow,
          run: null,
          jobs: [],
          lines: [],
          message:
            "Abhi koi workflow run nahi mila.",
        });
      }

      // -------------------------
      // JOBS
      // -------------------------

      const jobsResponse =
        await fetch(
          `https://api.github.com/repos/${repo}/actions/runs/${run.id}/jobs?per_page=50`,
          {
            headers,
          }
        );

      if (!jobsResponse.ok) {
        return response(
          {
            ok: false,
            status:
              jobsResponse.status,
            repo,
            workflow,
            error:
              (
                await jobsResponse.text()
              ).slice(0, 500),
          },
          502
        );
      }

      const jobsData =
        await jobsResponse.json();

      const jobs =
        jobsData.jobs ||
        [];

      // -------------------------
      // CURRENT JOB
      // -------------------------

      const job =
        jobs.find(
          (x) =>
            x.status ===
            "in_progress"
        ) ||
        jobs.find(
          (x) =>
            x.status ===
            "queued"
        ) ||
        jobs[jobs.length - 1];

      // -------------------------
      // LOGS
      // -------------------------

      let lines = [];
      let message = "";

      if (
        job &&
        job.status !==
          "queued"
      ) {
        const logResponse =
          await fetch(
            `https://api.github.com/repos/${repo}/actions/jobs/${job.id}/logs`,
            {
              headers,
              redirect:
                "follow",
            }
          );

        if (
          logResponse.ok
        ) {
          const contentType =
            logResponse.headers.get(
              "content-type"
            ) || "";

          if (
            /text|json/i.test(
              contentType
            )
          ) {
            lines =
              (
                await logResponse.text()
              )
                .split(/\r?\n/)
                .filter(Boolean)
                .slice(-250);
          } else {
            message =
              "GitHub ne log archive diya; step status neeche hai.";
          }
        } else {
          message =
            "Raw log lines abhi uplabdh nahi; step status neeche hai.";
        }
      }

      return response({
        ok: true,

        repo,
        workflow,

        run: {
          id: run.id,
          name: run.name,
          status:
            run.status,
          conclusion:
            run.conclusion,
          html_url:
            run.html_url,
          created_at:
            run.created_at,
          updated_at:
            run.updated_at,
        },

        jobs:
          jobs.map(
            (j) => ({
              id: j.id,
              name: j.name,
              status:
                j.status,
              conclusion:
                j.conclusion,

              steps:
                (j.steps ||
                  []).map(
                  (s) => ({
                    name:
                      s.name,
                    status:
                      s.status,
                    conclusion:
                      s.conclusion,
                    number:
                      s.number,
                  })
                ),
            })
          ),

        lines,
        message,
      });
    }

    // =====================================================
    // WORKFLOW DISPATCH
    // =====================================================

    const payload = {
      ref,
    };

    // =====================================================
    // INPUT VALIDATION
    // =====================================================

    if (
      inputs !== undefined
    ) {
      if (
        !inputs ||
        typeof inputs !==
          "object" ||
        Array.isArray(inputs)
      ) {
        return response(
          {
            ok: false,
            error:
              "Invalid inputs",
          },
          400
        );
      }

      payload.inputs =
        inputs;
    }

    // =====================================================
    // DISPATCH WORKFLOW
    // =====================================================

    const dispatchResponse =
      await fetch(
        `https://api.github.com/repos/${repo}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`,
        {
          method: "POST",

          headers: {
            ...headers,

            "Content-Type":
              "application/json",
          },

          body:
            JSON.stringify(
              payload
            ),
        }
      );

    // =====================================================
    // SUCCESS
    // =====================================================

    if (
      dispatchResponse.status ===
      204
    ) {
      return response({
        ok: true,

        status: 204,

        repo,
        workflow,
        ref,

        token:
          tokenName,

        message:
          "GitHub Actions workflow successfully start ho gaya.",
      });
    }

    // =====================================================
    // ERROR
    // =====================================================

    const errorText =
      (
        await dispatchResponse.text()
      ).slice(0, 1000);

    return response(
      {
        ok: false,

        status:
          dispatchResponse.status,

        repo,
        workflow,
        ref,

        token:
          tokenName,

        error:
          errorText,
      },
      502
    );
  },
};