// Håller databasen vaken. Supabase gratisversion pausar projekt som inte används på en vecka,
// och vi kör bara quiz en gång i månaden. Vercel öppnar den här adressen några gånger om dygnet
// (tiderna står i vercel.json) och då läser vi lite ur databasen. Inget ändras och inget innehåll visas.
// GitHub öppnar samma adress en gång om dagen och larmar om svaret inte är 200
// (.github/workflows/databaskoll.yml).

const TABLES = ['quizzes', 'teams', 'members']

export async function GET() {
  const url = process.env.VITE_SUPABASE_URL
  const key = process.env.VITE_SUPABASE_KEY
  if (!url || !key) return reply(500, 'Supabase-adressen eller nyckeln saknas i Vercel')

  try {
    for (const table of TABLES) {
      const res = await fetch(`${url}/rest/v1/${table}?select=id&limit=1`, {
        headers: { apikey: key },
        signal: AbortSignal.timeout(8000),
      })
      if (!res.ok) throw new Error(`${table} svarade ${res.status}`)
      await res.json()
    }
    return reply(200, 'Databasen är vaken')
  } catch (error) {
    console.error('Databaskollen misslyckades:', error)
    return reply(503, 'Databasen svarar inte')
  }
}

function reply(status, message) {
  return Response.json({ ok: status === 200, message }, { status, headers: { 'Cache-Control': 'no-store' } })
}
