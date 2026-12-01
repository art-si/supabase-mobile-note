const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'apikey, authorization, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
}

const apiKeys = new Set([
  Deno.env.get('SUPABASE_ANON_KEY'),
  ...Object.values(JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') || '{}') as Record<string, string>)
])

function weatherUrl(input: unknown): URL | null {
  if (!input || typeof input !== 'object') return null
  const query = input as Record<string, unknown>
  if (query.action === 'search' && typeof query.name === 'string') {
    const name = query.name.trim()
    if (name.length < 2 || name.length > 80) return null
    const url = new URL('https://geocoding-api.open-meteo.com/v1/search')
    url.search = new URLSearchParams({ name, count: '5', language: 'zh', format: 'json' }).toString()
    return url
  }
  if (query.action !== 'forecast') return null
  const { latitude, longitude } = query
  if (typeof latitude !== 'number' || !Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
      typeof longitude !== 'number' || !Number.isFinite(longitude) || Math.abs(longitude) > 180) return null
  const url = new URL('https://api.open-meteo.com/v1/forecast')
  url.search = new URLSearchParams({
    latitude: latitude.toFixed(2), longitude: longitude.toFixed(2),
    current: 'temperature_2m,weather_code', daily: 'temperature_2m_max,temperature_2m_min',
    timezone: 'auto', forecast_days: '1'
  }).toString()
  return url
}

function failure(status: number, code: string) {
  return Response.json({ code }, { status, headers: cors })
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
  if (request.method !== 'POST') return failure(405, 'METHOD_NOT_ALLOWED')
  const apiKey = request.headers.get('apikey')
  if (!apiKey || !apiKeys.has(apiKey)) return failure(401, 'CLIENT_KEY_REQUIRED')
  if (Number(request.headers.get('content-length')) > 1024) return failure(413, 'REQUEST_TOO_LARGE')

  const url = weatherUrl(await request.json().catch(() => null))
  if (!url) return failure(400, 'INVALID_WEATHER_QUERY')

  try {
    const upstream = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(6000) })
    if (!upstream.ok) {
      console.warn('[note-weather] provider status', upstream.status)
      return failure(502, 'WEATHER_PROVIDER_UNAVAILABLE')
    }
    return Response.json(await upstream.json(), { headers: cors })
  } catch {
    console.warn('[note-weather] provider connection failed')
    return failure(502, 'WEATHER_PROVIDER_UNAVAILABLE')
  }
})
