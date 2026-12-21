// 경로: functions/api/state.js
// 역할: 700명이 동시에 /api/state를 조회해도 Cloudflare 엣지 캐시가 3초 동안 응답을 공유해
//       Supabase DB에는 3초에 단 1번만 요청이 가도록 보호합니다.

export async function onRequestGet(context) {
  const SUPABASE_URL = "https://nkqzsrqeahzbhvetyiks.supabase.co";
  const SUPABASE_KEY = "sb_publishable_4qGXV5DCoZZfWbvA-m6r7w_OYNMKwEl";

  const cacheUrl = new URL(context.request.url);
  const cacheKey = new Request(cacheUrl.toString(), context.request);
  const cache = caches.default;

  // 1) 이미 캐시된 3초 이내 응답이 있으면 DB를 거치지 않고 즉시 반환
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const headers = {
    apikey: SUPABASE_KEY,
    Authorization: `Bearer ${SUPABASE_KEY}`,
    "Content-Type": "application/json"
  };

  try {
    // 2) 캐시가 만료되었을 때만 Supabase에서 settings, groups, candidates 조회
    const [sRes, gRes, cRes] = await Promise.all([
      fetch(`${SUPABASE_URL}/rest/v1/settings?id=eq.1&select=*`, { headers }),
      fetch(`${SUPABASE_URL}/rest/v1/groups?order=id.asc&select=*`, { headers }),
      fetch(`${SUPABASE_URL}/rest/v1/candidates?order=group_id.asc,slot_no.asc&select=*`, { headers })
    ]);

    if (!sRes.ok || !gRes.ok || !cRes.ok) {
      return new Response(JSON.stringify({ ok: false, error: "DB_FETCH_FAILED" }), {
        status: 502,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
      });
    }

    const [sArr, groups, candidates] = await Promise.all([
      sRes.json(),
      gRes.json(),
      cRes.json()
    ]);

    const body = JSON.stringify({
      ok: true,
      settings: sArr?.[0] || { vote_status: "open", reveal_results: false },
      groups: groups || [],
      candidates: candidates || [],
      cached_at: new Date().toISOString()
    });

    const response = new Response(body, {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        // 3초간 Cloudflare 엣지에 캐시, 이후 2초간 백그라운드 갱신 허용
        "Cache-Control": "public, max-age=2, s-maxage=3, stale-while-revalidate=2"
      }
    });

    // 응답을 캐시에 저장 (비동기)
    context.waitUntil(cache.put(cacheKey, response.clone()));
    return response;
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: "INTERNAL_ERROR" }), {
      status: 500,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
    });
  }
}
