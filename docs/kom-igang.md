# Kom igång: Supabase och Vercel

Det här gör du en gång. Efter det publiceras appen automatiskt varje gång ny kod läggs upp på GitHub.

## 1. Skapa tabellerna i Supabase

1. Öppna ditt projekt på [supabase.com/dashboard](https://supabase.com/dashboard).
2. Välj **SQL Editor** i vänstermenyn och tryck **New query**.
3. Öppna filen [`supabase/migrations/001_lag.sql`](../supabase/migrations/001_lag.sql) här på GitHub, kopiera allt och klistra in.
4. Tryck **Run**. Det ska stå "Success. No rows returned".

Filen går att köra flera gånger utan att något förstörs.

## 2. Hämta två värden från Supabase

Tryck på **Connect** högst upp i projektet (eller gå till **Project Settings**):

- **Project URL**, ser ut som `https://abcdefgh.supabase.co`
- **Publishable key** (börjar med `sb_publishable_`). Finns den inte, ta **anon public**-nyckeln.

Ta **aldrig** nyckeln som heter *secret* eller *service_role*. Den ger full tillgång till allt.

## 3. Publicera på Vercel

1. På [vercel.com](https://vercel.com), tryck **Add New… → Project**.
2. Välj repot **quizapp** och tryck **Import**. Syns det inte, tryck **Adjust GitHub App Permissions** och ge Vercel tillgång till repot.
3. Framework Preset ska stå på **Vite**. Ändra inget annat.
4. Öppna **Environment Variables** och lägg in två rader:
   - `VITE_SUPABASE_URL` = din Project URL
   - `VITE_SUPABASE_KEY` = din publishable key
5. Tryck **Deploy**. Efter någon minut får du en adress som `quizapp-xxxx.vercel.app`.

## 4. Testa

Öppna adressen på din telefon, skapa ett lag och scanna lagets QR-kod med en annan telefon. Den nya personen ska dyka upp direkt på första telefonen. Stäng appen på en telefon, så ska personen bli grå och "borta" efter en liten stund, och styrman tar över om det var kaptenen.
