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

## Lagets mobilvy

Mobilen visar en sak i taget. Laget ligger på en rad överst (tryck på den för medlemmar, QR-kod och Lämna skutan), frågan i fokus under och knappen för nästa steg längst ner. Har rundan flera frågor följer mobilen storbilden, men aldrig medan någon skriver. Reaktionerna syns bara när de inte är i vägen. Avslöjandet, ställningen och prispallen tar hela skärmen. Lagets QR-kod ligger överst innan quizet börjar, och bakom den gula QR-ikonen i lagraden under quizet. Den som skannar storbilden ser först lagen som redan finns, så att ingen skapar samma lag två gånger. Skärmikonen i lagraden tänder och släcker storbildens bild på den egna telefonen. Videor spelas bara på storbilden, mobilen visar en stillbild. När ni nollställer och tar bort lagen säger mobilerna att quizet är slut, glömmer laget och går till startsidan. Som reserv finns länken Fel lag? Till startsidan i lagpanelen. Koden finns i `src/team.js`, utseendet i `src/lag.css` och ångra-knappen för veto i `supabase/migrations/037_angra_veto.sql`.

Var rättningen börjar väljer ni i redigeraren: högerklicka på en slajd i listan och välj **Rättningen börjar efter den här**. Linjen går att dra. I Kör quiz går den gula knappen då till rättningen vid linjen, sedan till prispallen och till sist till slajderna efter linjen. Linjen sparas i presentationen som `gradeAfter`. Reglerna finns i `src/deckops.js` och `src/nextstep.js`.

Hur många som får vara med i varje lag väljer ni per quiz under Meny i Kör quiz (1 till 10, från början 5). Sänks gränsen får alla som redan är med vara kvar. Databasen håller gränsen, se `supabase/migrations/038_max_per_lag.sql`.

## Be om att gå med, och fönstret Lagen

Den som trycker på ett lag i listan ber om att få gå med, och kaptenen eller styrmannen svarar i sin mobil. Med lagets QR-kod är man med direkt, som förut. Under Meny i Kör quiz ligger **Lagen**: där ser ni alla lag och alla som väntar, även de som fått nej. Dra en person till ett lag, eller tryck på personen och sedan på laget. Högerklick eller ⋯ ger valen för laget: lägg till medlem, visa QR-koden, bonus, flaggan och ta bort. Ett borttaget lag går att ta tillbaka med svar och poäng tills ni nollställer. Fönstret finns i `src/lagen.js` och databasdelen i `supabase/migrations/041_be_om_att_ga_med.sql`.

Kör 041 innan appen publiceras och `042_vem_far_lasa.sql` först när den är ute. 042 bestämmer vilka kolumner och frågor appen får läsa direkt. En ny kolumn i `teams` eller `members` behöver därför en egen `grant select (kolumn)`.

Kör 046 innan appen publiceras. Den styr vem som får gå med i de privata livekanalerna (`may_join`) och rensar deltagarnas namn och svar 30 dagar efter quizet (`people_purge`, startas av `api/vaken.js`). Texten för deltagarna finns i `src/uppgifter.js`. Ändras vad som sparas ska båda uppdateras.

## Snurrhjulet

Under **Moment** i redigeraren ligger snurrhjulet, en slajd utan poäng som lottar till exempel temat för nästa quiz. Ni väljer rubrik, 2 till 12 fält, texterna och färgerna. Lägg det efter linjen där rättningen börjar, så går den gula knappen dit direkt från prispallen. På slajden blir den gula knappen (eller högerpilen) SNURRA. Vinnaren lottas med webbläsarens säkra slumptal innan hjulet börjar snurra, och chansen följer fältens storlek. Fälten är lika stora om de inte kommer från en omröstning, se Åsikter. Storbilden, Kör quiz och mobilerna får samma resultat genom `quizzes.display`, och mobilerna visar temat först när hjulet har stannat. Koden finns i `src/wheel.js`. Ingen databasändring behövs.

## Åsikter

Under **Åsikter** i redigeraren finns två slajder utan poäng där var och en svarar för sig i mobilen, inte som lag. **Omröstning** har 2 till 8 alternativ, och ni väljer om staplarna ska växa medan folk röstar eller visas först när det stängs. **Önskelåda** tar emot 1 till 5 egna förslag per person. Förslagen kommer först till Kör quiz, lika förslag slås ihop, och inget syns på storbilden förrän ni trycker Visa.

Allt öppnas när slajden visas och stängs med den gula knappen (eller högerpilen). Det går att öppna igen. Ligger ett snurrhjul efter slajden kan ni kryssa i **Skicka svaren till snurrhjulet**. Då blir svaren hjulets fält, med större fält för fler röster om ni vill. Kommer det in färre än två svar används hjulets egna fält.

Svaren är anonyma även i databasen: där finns antalet röster per alternativ, förslagens text och att en telefon har svarat, men aldrig vem som svarade vad. De raderas efter 30 dagar. Koden finns i `src/poll.js` och databasdelen i `supabase/migrations/048_asikter.sql`. Den måste köras innan koden publiceras.

## Trappan

Ledtrådarna kommer en i taget och poängen faller för varje steg: med fem ledtrådar 5, 4, 3, 2, 1. Ledtrådarna är text, en bild som blir skarpare eller en låt som spelas längre. Laget väljer själv när det låser, och när nästa ledtråd har visats går låset inte att ångra. Fel svar ger 0, aldrig minus. Storbilden visar lagens flaggor på steget där de låste. I rättningen går avslöjandet nerför trappan igen, ett steg i taget med lagen som låste där, och sist kommer svaret och poängen (**Hoppa direkt till svaret** går förbi stegen). I Kör quiz visar den gula knappen (eller högerpilen) nästa ledtråd, och har frågan en timer startar den först efter den sista. Ledtrådar som inte har visats lämnar aldrig databasen, och de suddiga bilderna är egna små filer så att den skarpa inte går att läsa i förväg. Koden finns i `src/trap.js` och databasdelen i `supabase/migrations/043_trappan.sql`. Den måste köras innan koden publiceras.

## Flervalsfrågor med bilder och flera rätta

Ett alternativ kan vara text, en bild eller båda, upp till åtta per fråga. Släpp bilder direkt på raderna i redigeraren eller välj ur biblioteket. **Flera kan vara rätt** ger 1 poäng per rätt val och aldrig minus. Ni väljer själva hur många laget får markera, och med **Allt måste vara rätt för att ge poäng** blir det full pott eller noll. Ett alternativ räknas som lagets svar när mer än hälften har markerat det, och står det lika avgör kaptenen. En bild utan text heter Bild A, Bild B och så vidare, så att varken namnet eller filen avslöjar svaret. Koden som delas av alla vyer finns i `src/mc.js` och databasdelen i `supabase/migrations/039_bildsvar_och_flera_ratt.sql`. Den måste köras innan koden publiceras.

## Mina quiz

Startsidan för värdarna (`/?vard`). Överst ligger nästa quiz, och resten går att sortera i mappar och undermappar. En kväll räknas till klockan sex morgonen efter, sedan tonas quizet ner. Allt i högerklicksmenyn finns också under de tre prickarna, så att det fungerar på platta. Sidan finns i `src/gallery.js`, mapparna och menyn som delas med mediebiblioteket i `src/folders.js` och databasdelen i `supabase/migrations/036_mappar_for_quizen.sql`. En flytt ändrar aldrig själva quizet.

## Mediebiblioteket

Bild-, ljud- och videoknapparna i redigeraren öppnar ett bibliotek med allt som laddats upp, i alla quiz. Samma fil laddas aldrig upp två gånger, och en fil som används på en slajd går inte att ta bort. Filerna kan sorteras i mappar (`supabase/migrations/034_mappar_i_biblioteket.sql` och `035_farg_pa_mappar.sql`). En mapp påverkar bara listan, aldrig filens adress eller slajderna. Uppladdningen finns i `src/media.js`, rutan i `src/library.js` och databasdelen i `supabase/migrations/033_mediebibliotek.sql`. Bilderna ligger hos Supabase (1 GB gratis). Ljud och video, upp till 200 MB per fil, ligger hos Cloudflare R2 (10 GB gratis).

Framför R2 står ett litet program, en Worker: `cloudflare/media-worker.js`. Det släpper bara in värdarna, och det säger nej till nya filer vid 9 GB så att det aldrig kostar något. Ändras filen måste koden klistras in på nytt i Cloudflare (Workers & Pages, `quizahoy-media`, Edit code, Deploy). Hinken heter också `quizahoy-media` och är kopplad till programmet under namnet `BUCKET`. Lägg inte filer direkt i hinken, för då går de förbi spärren.

När Kör quiz öppnas på datorn laddas quizets ljud och videor ner dit (`src/offline.js`). De ligger kvar i webbläsaren, så det går att göra hemma i förväg. Öppna Kör quiz i samma webbläsare som under kvällen och vänta tills det står att allt är nedladdat.

## GIF-sökningen

GIF-knappen i redigeraren söker hos [Klipy](https://klipy.com) (`src/gifs.js`). GIF:en blir en vanlig bild på slajden, men med en länk till Klipy. Deras regler säger att filerna inte får sparas, så de hamnar inte i biblioteket och laddas inte ner till datorn. I stället laddas de i förväg när Kör quiz öppnas och ligger kvar så länge sidan är öppen. Nyckeln heter `KLIPY_KEY` och ligger bara i Vercel. Inloggade värdar får den genom `api/gifnyckel.js`. Gör så här för att slå på sökningen: [docs/kom-igang.md](docs/kom-igang.md#gif-sökningen).

## Teknik

GitHub för koden, Supabase för realtid och sparade svar, Vercel för att publicera sidan. Allt är gratis i vår skala.
