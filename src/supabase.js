// Kopplingen till Supabase. Värdena kommer från Vercel (eller .env.local på din dator).
import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_KEY

export const configured = Boolean(url && key)
export const sb = configured ? createClient(url, key) : null
