// Kopplingen till Supabase. Värdena kommer från Vercel (eller .env.local på din dator).
import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_KEY

export const configured = Boolean(url && key)
export const sb = configured ? createClient(url, key) : null

// Gå med i en privat kanal (private: true). Servern kollar vem man är, så inloggningen måste skickas med från början.
// Vem som får gå med vart står i funktionen may_join i databasen.
export async function joinPrivate(ch, onStatus) {
  try { await sb.realtime.setAuth() } catch {}
  if (sb.getChannels().includes(ch)) ch.subscribe(onStatus)   // inte om kanalen hann stängas under tiden
}

// Varje telefon får ett anonymt konto första gången. Det sparas i webbläsaren,
// så samma telefon känns igen om sidan laddas om eller skärmen låses.
export async function ensurePlayer() {
  const { data: { session } } = await sb.auth.getSession()
  if (session) return session.user
  const { data, error } = await sb.auth.signInAnonymously()
  if (error) throw error
  return data.user
}
