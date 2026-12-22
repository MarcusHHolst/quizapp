// Ger värdarna nyckeln till Klipy, så att GIF-sökningen i redigeraren fungerar (src/gifs.js).
// Klipy kräver att sökningen går direkt från webbläsaren, så den som söker måste ha nyckeln. Här får
// bara inloggade värdar den, i stället för att den ligger öppet i sidans kod.
// Nyckeln läggs in i Vercel som KLIPY_KEY, utan VITE_ framför. Med VITE_ hamnar den i koden som alla kan läsa.

export async function GET(request) {
  const url = process.env.VITE_SUPABASE_URL, apikey = process.env.VITE_SUPABASE_KEY, key = process.env.KLIPY_KEY
  const auth = request.headers.get('authorization')
  if (!auth) return reply(401, { error: 'Logga in som värd' })
  try {
    const res = await fetch(`${url}/rest/v1/rpc/am_i_host`, {
      method: 'POST', headers: { authorization: auth, apikey, 'content-type': 'application/json' }, body: '{}',
      signal: AbortSignal.timeout(8000),
    })
    if (!res.ok || (await res.json()) !== true) return reply(403, { error: 'Bara för värdar' })
  } catch (error) {
    console.error('Värdkollen misslyckades:', error)
    return reply(503, { error: 'Databasen svarar inte' })
  }
  return key ? reply(200, { key }) : reply(404, { error: 'KLIPY_KEY saknas i Vercel' })
}

function reply(status, body) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}
