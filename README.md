# Quizappen

En lagbaserad quizapp för vår månatliga musik- och popkulturquiz. Lagen går med via QR-kod i mobilens webbläsare och svarar tillsammans: ett delat svarsfält, alla godkänner, kaptenen kan lägga veto och styrman tar över om kaptenen försvinner. Appen körs bredvid Keynote och ersätter pappret, inte presentationen.

## Vad som finns här

| Mapp | Innehåll |
|---|---|
| `prototyp/` | Den klickbara skissen (steg 1). Öppna `index.html` i en webbläsare. Ingen databas, allt är på låtsas. |
| `docs/` | `datastruktur.md`, ritningen för hur quiz, rundor, frågor, lag och svar hänger ihop. |
| `src/` | Själva appen. |
| `supabase/` | `schema.sql` är hela ritningen. `migrations/` är det som körs i Supabase, en fil per bit. |

För att sätta upp Supabase och Vercel, följ [docs/kom-igang.md](docs/kom-igang.md).

## Planen

1. Klickbar skiss utan databas. Klar.
2. Datastruktur. Klar.
3. Konton på GitHub, Supabase och Vercel. Klar.
4. Koppla ihop: QR, lag, rundor och svar som överlever att en telefon somnar. Klar: bit 1 (skapa lag och gå med via QR) och bit 2 (värdvy, rundor, delat svarsfält, godkänn, veto och flervalsröster).
5. Rättning och ställning. Klar: appen föreslår poäng med stavfelstolerans, värden sätter 0–½–1, avslöjar fråga för fråga och visar ställningen på storbilden (`?storbild`).
6. Testkväll hemma med vänner.
7. Skuggkörning parallellt med papper.
8. Egen presentatör som på sikt ersätter Keynote. Påbörjad: bilder med text och bilder som går att dra runt, storbild och mobil följer värden.

## Styra från en platta eller mobil

Öppna Meny i Kör quiz på datorn, tryck på Visa kod vid Platta och mobil och skanna QR-koden (eller skriv koden på `/?fjarr`). Plattan får styra just det quizet i 12 timmar, eller tills ni kopplar bort den. Datorn ska vara igång med storbilden öppen, för ljud och video spelas därifrån. På platta och mobil visar Rättning en fråga i taget med stora knappar; på datorn finns hela listan kvar. Koden finns i `src/control.js` och databasdelen i `supabase/migrations/031_fjarrkontroll.sql`.

## Bygga egna bakgrunder i redigeraren

Under + Form finns tolv former med fyllning, toning, kant och text. Dubbelklicka på en bild för att beskära den, och välj en form för att till exempel göra den rund. Ctrl-klicka eller dra en ruta för att markera flera saker, och lås bakgrunden så att den ligger still. Formerna ritas i `src/shapes.js`, matematiken bakom att dra, snäppa och beskära finns i `src/geom.js` och färgrutan i `src/toolbar.js`.

Markera några ord medan du skriver i en text, så gäller storlek, färg, typsnitt och stil bara dem. Hur det sparas står överst i `src/richtext.js`.

## Mediebiblioteket

Bild-, ljud- och videoknapparna i redigeraren öppnar ett bibliotek med allt som laddats upp, i alla quiz. Samma fil laddas aldrig upp två gånger, och en fil som används på en slajd går inte att ta bort. Uppladdningen finns i `src/media.js`, rutan i `src/library.js` och databasdelen i `supabase/migrations/033_mediebibliotek.sql`. En ny lagringsplats läggs till i `STORES` i `src/media.js`.

## Teknik

GitHub för koden, Supabase för realtid och sparade svar, Vercel för att publicera sidan. Allt är gratis i vår skala.
