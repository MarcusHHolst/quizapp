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

## 5. Inställningar för bit 2 (redan gjorda)

- **Authentication → Sign In / Providers**: *Allow anonymous sign-ins* är påslaget. Varje telefon får då ett eget anonymt konto, så databasen vet vem som skriver vad.
- **Authentication → URL Configuration**: Site URL och Redirect URL pekar på appens adress på Vercel, så att inloggningslänken för värdar hamnar rätt.
- `supabase/migrations/002_runda.sql` är körd.
- Värdar läggs in i tabellen `hosts` med sin e-post (SQL Editor: `insert into hosts (email) values ('namn@exempel.se');`).

## Värdvyn

Öppna appens adress med `?vard` på slutet, till exempel `https://quizapp-rust-eight.vercel.app/?vard`. Skriv din e-post, så får du en inloggningslänk.

## Rättning och storbild (bit 3)

`supabase/migrations/003_rattning.sql` är körd. När en runda stängs hamnar den i rättningsläge i värdvyn. Appen föreslår poäng (stavfel tillåtna), och du kan godkänna alla förslag med en knapp eller klicka 0, ½, 1 per svar. Knappen "Avslöja på storbilden" visar facit och lagens svar för en fråga, och "Ställning" visar topplistan.

Storbilden öppnas på `https://quizapp-rust-eight.vercel.app/?storbild` i ett eget fönster på datorn som är kopplad till projektorn. Den följer vad värden väljer automatiskt.

## Lägga in ett eget quiz (bit 4)

`supabase/migrations/004_quizredigering.sql` är körd. I värdvyn finns en rad högst upp där du väljer quiz, skapar ett nytt eller redigerar frågorna. Frågorna fylls i rutor: runda, fråga, fritext eller flerval, och rätt svar. Har du många frågor i ett textdokument går de också att klistra in på en gång (en fråga per rad, `Fråga = svar`, flerval `2010 / *2012 / 2014`).

Frågorna går att ändra tills första rundan öppnas. Vid rättningen godkänner du förslagen fråga för fråga, och "Godkänn och avslöja" gör båda på en gång. Efter en testkörning kan du nollställa quizet längst ner i värdvyn. Knapparna för storbilden sitter fast högst upp när du skrollar.

## Majoritet på flervalsfrågor (bit 5)

`supabase/migrations/005_majoritet.sql` är körd. På storbildens rundstatus blir pricken för en flervalsfråga fylld så fort mer än hälften av lagets aktiva har röstat på samma alternativ, eller när kaptenen har avgjort ett lika läge.

## Prispallen (bit 6)

`supabase/migrations/006_prispall.sql` är körd. När alla rundor är stängda dyker knappen "🏆 Visa vinnarna på prispallen" upp i värdvyns fasta list. Storbilden visar då 3:e plats, sedan 2:a, en trumvirvel och till sist vinnaren med konfetti (cirka 10 sekunder). Lagens mobiler visar sin placering när vinnaren har avslöjats.

## Presentationen (bit 7)

`supabase/migrations/008_presentation.sql` ska köras. Den skapar en plats för presentationen och en bildmapp ("media") i Supabase Storage där bara värdarna kan lägga in bilder.

I värdvyn finns länken **Redigera presentationen**. Där bygger du bilderna ungefär som i Google Slides: lägg till text och bilder, dra dem dit du vill, ändra storlek i det gula hörnet och dubbelklicka på en text för att skriva. Knappen "Skapa bilder av frågorna" gör en bild per fråga som du sedan kan putsa på. Allt sparas automatiskt, och Ctrl+Z ångrar.

Under kvällen trycker du på **Presentation** bland storbildsknapparna. Storbilden visar bilden i helskärm och lagens mobiler visar samma bild överst. Du bläddrar med knapparna, piltangenterna eller en presentationsklicker.

Bilderna krymps automatiskt till högst 1920 pixlar innan de laddas upp, så en vanlig bild tar 100–400 kB. Gratisnivån i Supabase har 1 GB lagring.

## Frågorna i presentationen (bit 8)

`supabase/migrations/009_fragor_i_presentationen.sql` ska köras. Nu byggs hela quizet i presentationen. I panelen till höger väljer du om en slajd är en **vanlig slajd**, en **fråga** eller en **rundstart**. En fråga får fritext eller flerval och facit direkt i panelen. Allt efter en rundstart, fram till nästa, hör till den rundan, och frågorna numreras av sig själva.

Frågorna sparas automatiskt in i quizet när allt är ifyllt, så rättning, avslöjande och ställning fungerar som förut. Facit syns aldrig på storbilden eller i mobilerna. Har quizet redan frågor från den gamla frågeredigeraren kan du hämta in dem som slajdar. Den gamla redigeraren finns kvar som reserv.

När en frågeslajd visas på storbilden markeras frågan i lagens mobiler, och i värdvyn kan du öppna och stänga rundan direkt under slajden.

## Mina quiz och Kör quiz (bit 9)

`supabase/migrations/010_mina_quiz.sql` ska köras. Värdvyn har två flikar. **Mina quiz** (`/?vard`) visar alla quiz som små bilder. Där skapar du nya quiz, duplicerar förra månadens och tar bort gamla (det går inte medan en runda är öppen). Klicka på bilden för att bygga presentationen och frågorna. **Kör quiz** (`/?vard&quiz=KOD`) är kvällens vy med QR, lag, rundor, rättning och storbildsknapparna.

Den gamla frågeredigeraren är borttagen ur menyn. Frågorna byggs i presentationen.

## Mer som Google Slides (bit 10)

`supabase/migrations/011_galleri.sql` och `supabase/migrations/012_anteckningar.sql` ska köras. Justeringen ligger i två små ikoner som fälls ut. Högerklicka på en text eller bild för att klippa ut, kopiera, klistra in, duplicera eller lägga den framför eller bakom. Ctrl+C, Ctrl+X och Ctrl+V fungerar också, även mellan slajdar. En bild du har kopierat (t.ex. ett skivomslag) klistras in med Ctrl+V, och bilder kan dras in direkt från en annan webbsida eller från datorn.

Under varje slajd finns **Anteckningar till värden**. De syns bara i Kör quiz under "Visas nu", aldrig på storbilden eller i mobilerna. Typsnittet Londrina Solid finns med, och i panelen till höger kan varje slajd få en övergång (Ingen, Tona in, In från höger/vänster, In underifrån, Zooma in). Standard är ingen övergång. Mobilerna tonar bara in.

## Helskärm och egna ljudfiler (bit 11)

`supabase/migrations/013_ljud.sql` ska köras. I Kör quiz öppnar **🖥️ Öppna storbilden** storbilden i ett eget fönster. I Chrome och Edge får du välja vilken skärm den ska ligga på (första gången frågar webbläsaren om lov att se skärmarna). Klicka i fönstret eller tryck på en tangent, så fyller storbilden hela skärmen utan flikar och adressfält. Esc går ur helskärmen. Muspekaren göms när den inte rörs, och datorn hålls vaken så länge sidan är öppen. Piltangenterna bläddrar även när storbildsfönstret har fokus.

I redigeraren lägger du till ljudfiler (mp3, m4a, wav m.fl., högst 25 MB) med **+ Ljud** bredvid + Text och + Bild, eller drar in dem på slajden. De listas i panelen till höger, där du kan ge dem ett namn. I Kör quiz laddas alla ljudfiler ner till datorn direkt, och under "Visas nu" får varje fil en spelare med play/paus, börja om, tidslinje och volym. Ett ljud som fortsätter spela när du bläddrar vidare syns kvar överst, och "Stoppa allt" tystar allt. Ljudet spelas från värddatorn som vanligt webbläsarljud, så Spotify påverkas inte. Mobilerna och storbilden får aldrig veta något om ljudfilerna.

## Video (bit 12)

`supabase/migrations/014_video.sql` ska köras. **+ Video** i redigeraren låter dig välja en egen videofil (mp4, webm eller mov, högst 50 MB) eller klistra in en länk från YouTube eller Vimeo. Du kan också dra in en videofil eller klistra in en länk direkt på slajden. Videon blir en ruta som du flyttar och ändrar storlek på som en bild, och "▶ Starta av sig själv" gör att den spelar när slajden visas. **Spela om och om igen** i panelen till höger loopar videon med ljud tills ni byter slajd eller pausar, till exempel för en pausvideo.

Videon spelas bara på storbilden. Överallt annars, även i mobilerna, syns en stillbild. Egna videor laddas ner till storbildsfönstret i förväg. I Kör quiz finns Spela, Paus och Från början under "Visas nu". Klicka en gång i storbildsfönstret innan kvällen, annars får webbläsaren inte spela video med ljud. YouTube kan visa reklam, egna filer gör aldrig det. Mätaren under + Video visar hur mycket av gratisutrymmet på 1 GB som används.

## Redigera tillsammans (bit 13)

`supabase/migrations/015_tillsammans.sql` ska köras. Flera värdar kan nu jobba i samma quiz samtidigt, ungefär som i Google Slides. Uppe till höger står vilka som är inne. En prick i deras färg visar vilken slajd de är på, och på samma slajd ser du deras muspekare och vad de har markerat. Det någon annan har markerat är låst för dig så länge.

Redigeraren sparar bara det som ändrats, slajd för slajd (`patch_presentation`), så ni skriver aldrig över varandra. Ångra gäller bara dina egna ändringar. Om nätet hackar hämtas det senaste från databasen när det kommer tillbaka, och när du byter tillbaka till fliken. Namnet tas från början av mejladressen.

## Kamera från telefonen (bit 14)

`supabase/migrations/016_kamera.sql` ska köras. I Kör quiz finns **📷 Kamera** bredvid Öppna storbilden. Den visar en QR-kod som valfri telefon (Android eller iPhone) skannar. Tryck på Starta på telefonen och tillåt kameran. **Byt kamera** växlar mellan fram- och bakkameran. Inget ljud skickas.

Bilden går direkt från telefonen till storbildsfönstret med WebRTC, samma teknik som videosamtal. Supabase används bara för att de ska hitta varandra. Storbildsfönstret måste vara öppet i samma webbläsare som Kör quiz, eftersom QR-koden innehåller en hemlig kod som bara den datorn har. **Visa kameran på storbilden** växlar dit, och **Tillbaka** hamnar där ni var innan. Det fungerar bäst när telefonen och datorn är på samma wifi.

## Frågetyper med ikoner, Sant/falskt och mobilvy (bit 15)

Ingen ny migration. I panelen till höger väljer du frågetyp med ikonknappar: ✏️ Fritext, ☑️ Flerval och ⚖️ Sant/falskt. Fler typer kommer (Segment, Ordning, Reglage, Fäst svar). Sant/falskt är ett flerval med två fasta alternativ, så lagen röstar och majoriteten vinner, och kaptenen avgör vid lika. I telefonen blir det två stora knappar, grön och röd.

**📱 Mobilvy** i verktygsraden visar en telefon bredvid slajden, med bilden och frågekortet som lagen ser dem. Korten ritas med samma kod som i telefonerna (`src/qcards.js`). Du kan trycka på knapparna i mobilvyn för att prova, men inget sparas.

## Segment (bit 16)

`supabase/migrations/017_segment.sql` ska köras. ▦ **Segment** är en fritextfråga med ett rutnät, t.ex. "8 låtar på en minut" med kolumnerna Artist och Låt och 8 rader. Du väljer 1–4 kolumner och 1–10 rader och fyller i facit i tabellen. Varje ruta ger 1 p. Med **Raderna får stå i valfri ordning** (ikryssad från början på nya frågor) får laget skriva låtarna på vilken rad som helst, och appen parar själv ihop varje rad med rätt facit (alla kombinationer prövas, med stavfelstolerans).

I telefonen blir det numrerade rader med en ruta per kolumn, och laget delar hela rutnätet live och godkänner som vanligt. I rättningen ser du varje lags rutnät i grönt (rätt), gult (stavfel godkänt) och rött (fel). Klicka på en ruta för att ge eller ta bort dess poäng, och använd −½ och +½ för halva poäng. På storbilden visas facit som en lista och hur många rätt varje lag fick.

Rutorna sparas som vanliga fält rad för rad, så låsning, veto och poäng fungerar som för fritext. Kolumnen `questions.layout` beskriver rutnätet.

## Ordning (bit 17)

`supabase/migrations/018_ordning.sql` ska köras. ↕️ **Ordning** låter laget sortera 2–10 saker, t.ex. låtar efter utgivningsår. I redigeraren skriver du sakerna i rätt ordning, och lagen får dem blandade (alltid samma blandning för samma saker, aldrig i rätt ordning). Rättningen ger 1 p per sak på rätt plats. Kryssa i **Hela ordningen måste vara rätt** om bara en helt rätt ordning ska ge poäng (då full pott, annars 0).

I telefonen drar laget i ≡ eller använder pilarna, och alla ser ändringarna live. Sedan godkänner man och kaptenen kan lägga veto, precis som för fritext. Har ingen flyttat något sparas listan som den står när någon godkänner. Hela ordningen sparas med `set_answer_order`, som kontrollerar att det är precis samma saker.

## Reglage (bit 18)

`supabase/migrations/019_reglage.sql` ska köras. 🎚️ **Reglage** låter laget gissa ett tal, t.ex. ett årtal. I redigeraren väljer du från, till, steg och enhet, skriver rätt svar och hur långt ifrån som ger hel poäng (grönt) och halv poäng (gult). En liten linje visar spannen. Lagen ser bara reglaget, aldrig spannen.

I telefonen trycker var och en som vill på **➕ Lägg ett förslag** och får en egen färgad markör att dra i (eller justera med − och +). Utkast syns blekt för de andra. När man är nöjd trycker man **🔒 Lås mitt förslag**, och då går det att rösta på. Den som låser röstar själv på sitt förslag. Vill man ändra tar man bort förslaget och lägger ett nytt, och rösterna på det gamla försvinner. När ett låst förslag har röster från mer än hälften av de aktiva låses lagets svar. Kaptenen kan alltid trycka **Välj** på ett låst förslag, både vid oavgjort och som veto. Stängs rundan utan låst svar gäller kaptenens förslag, annars det låsta med flest röster.

Förslagen ligger i tabellen `proposals` (byggd så att Fäst svar kan använda den senare). Rättningen föreslår 1 p inom grönt, ½ p inom gult, annars 0. På storbilden visas facit på en linje med spannen och lagens svar som markörer.

## Presentationen först och två spalter i Kör quiz (bit 19)

`supabase/migrations/020_presentation_prio.sql` ska köras. När en runda öppnas eller stängs byter storbilden inte längre bort från presentationen (eller kameran) av sig själv. Rundstatus och ställning klickar du fram när du vill. Visar storbilden något annat, till exempel QR och lag, byter den som förut.

Kör quiz har två spalter på en bred skärm: till vänster allt som styr storbilden (lägen, slajdbläddring, ljud, video, kamera och lagen med QR-koden) och till höger rundorna med svar, rättning och ställning. Knapparna ◧ Storbilden och Svar och rättning ◨ fäller ihop en spalt i taget, och valet sparas i webbläsaren. På en smal skärm ligger allt under varandra som förut.

## Fäst svar (bit 20)

`supabase/migrations/021_fast_svar.sql` ska köras. 📍 **Fäst svar** låter laget sätta en nål på en bild, t.ex. en karta eller ett skivomslag. I redigeraren laddar du upp bilden och klickar där rätt svar är. Du väljer hur stora den gröna (hel poäng) och den gula (halv poäng) ringen ska vara, i procent av bildens bredd. Lagen ser bara bilden.

I telefonen fungerar det precis som reglaget: var och en kan lägga en egen färgad nål, dra den, låsa den och rösta. Kaptenen kan alltid välja. På storbilden visas bilden med ringarna och lagens nålar, och i rättningen ser du alla lags nålar på samma bild.

## Lagens flaggor och unika lagnamn (bit 21)

`supabase/migrations/022_flaggor.sql` ska köras. Kaptenen gör lagets flagga i mobilen: två färger, ett mönster och en symbol. Resten av laget ser flaggan växa fram men kan inte ändra den. Har ett annat lag redan precis samma flagga får kaptenen en knuff att ändra lite. Lag utan egen flagga får en automatiskt utifrån lagnamnet.

Flaggan låses när första rundan öppnas. I Kör quiz kan värdarna trycka 🔓 för att låta ett lag ändra sin flagga igen (🔒 låser den) och ↺ för att ta bort den. Flaggorna syns på storbilden i lobbyn, rundstatus, ställningen, avslöjandet och på prispallen.

Två lag i samma quiz kan aldrig heta likadant, inte heller med olika stora bokstäver (ett unikt index i databasen).

## Friare flaggor, Hissa flaggan och reaktioner (bit 22)

`supabase/migrations/025_flaggor_och_reaktioner.sql` ska köras **innan** koden publiceras. Kaptenen kan nu välja vilken färg som helst med färghjulet (🎨) eller trycka på en snabbfärg, välja bland fler mönster (nya: hjärta och sicksack) och ett 70-tal handplockade symboler i grupper. Stjärna, cirkel, hjärta, kors och diagonal kan visas som **Ett motiv** eller som ett upprepat **Mönster**, och ett reglage gör mönstret större eller mindre (för ränder, fält och rutor styr reglaget hur många). Symbolen kan göras större, och en ljus eller mörk ring bakom gör den lätt att se mot ett tätt mönster.

När flaggan är klar trycker kaptenen **🏴‍☠️ Hissa flaggan, vi är redo!**. Flaggan låses, sveper in stort mitt på storbilden med lagnamnet och glider sedan ut till hamnen längst ner, där de hissade flaggorna guppar. I Kör quiz står det vilka lag som är redo, och 🔓 låser upp flaggan igen. Lag som inte hissar får sin flagga låst när första rundan öppnas, som förut. Nollställ quizet så får lagen hissa igen.

Flaggorna är större på rundstatus, ställningen och prispallen.

**Reaktioner:** alla i lagen har en rad med ❤️ 👍 😂 🔥 👏 längst ner i mobilen. Reaktionerna flyter upp längs högerkanten på storbilden och tonar bort. Varje telefon kan skicka en reaktion varannan sekund, och knappen **Reaktioner På/Av** under Lag i Kör quiz stänger av dem för alla. Reaktionerna sparas inte, de går direkt via Supabase Realtime.

## Kasta in (brainstorm-frågan)

`supabase/migrations/028_kasta_in.sql` ska köras. Den lägger till frågetypen 💡 **Kasta in**, t.ex. för kakafonin. Alla i laget kastar in ett förslag i taget i en gemensam lista. Bara den som skrev ett förslag kan ta bort det. Laget är klart när alla har tryckt **Jag är klar** eller när kaptenen trycker **Lås listan**.

I presentationens panel skriver du alla rätta svar som en lista. Varje träff ger 1 p (stavfel godkänns som vanligt), fel gissningar ger 0. Du kan sätta en **jackpot-bonus** för alla rätt och en **spärr** för hur många förslag ett lag får kasta in (tomt = obegränsat). Vid rättningen syns lagets förslag som brickor, och du klickar på en bricka för att ge eller ta bort dess poäng. På storbilden kommer facit ett i taget med flaggorna på lagen som hade det, och en jackpot får fanfar och konfetti.

## Snabbhetsfrågan med kaptenens spak

`supabase/migrations/029_snabbhetsfraga.sql` ska köras **innan** koden publiceras. Den lägger till frågetypen ⚡ **Snabbhet** (Simons idé). Snabbast vinner: bara kaptenen har spaken, resten av laget ser den grå.

I presentationens panel väljer du hur laget svarar:

- **🗣️ Ropa ut**: kaptenen drar och laget ropar svaret. Ni trycker **✅ Rätt** eller **❌ Fel** i Kör quiz. Fel går vidare till nästa lag i kön. Rätt svar är bara en lapp till er och får vara tomt.
- **✍️ Skriv först**: laget skriver i ett delat fält och godkänner som vanligt (kaptenen kan lägga veto). Spaken är grå tills svaret är låst. Appen rättar i dragordning med stavfelstolerans och går vidare av sig själv vid fel. Ni kan alltid trycka Rätt/Fel själva eller **↩ Ångra**.

Spaken är låst tills ni trycker **⚡ Släpp spaken** i Kör quiz (rutan dyker upp när frågeslajden visas). Servern sätter tiden när draget kommer fram, så alla mäts med samma klocka. På storbilden hörs lagets eget ljud (kanonskott, mistlur, skeppsklocka, båtsmanspipa, gonggong, trumpetstöt, ångvissla, trumma, i den ordning lagen gick med) och flaggan sveper in stort, sedan syns kön längst ner: "👉 Kraken svarar", "❌ Fel! Nästa på tur: Skutan", "✅ Rätt! Skutan tar poängen". **♻️ Lås spaken och töm kön** börjar om om ni släppte den för tidigt.

Fel ger alltid 0. Rätt ger frågans poäng (standard 1, ändras i panelen). I rättningen står varje lags plats och tid, och rutan **Egna** tar vilken poäng som helst mellan 0 och 10 (halva går bra), t.ex. en halv poäng för "nästan".

## Rundstart är valfri, och frågorna numreras löpande

Ingen migration behövs. En fråga som inte ligger under en rundstart är sin egen runda: den öppnas när den visas på storbilden och stängs när timern tar slut eller när du trycker **Stäng frågan**. En snabbhetsfråga väntar med att stängas tills laget som har turen är bedömt.

Hör några frågor ihop, till exempel en kakafoni, lägger du en **rundstart** före dem. Då har lagen alla rundans frågor framme samtidigt, som förut. Rundan slutar vid nästa rundstart, eller vid den första frågan där du bockar ur **Hör till rundan** i panelen till höger.

Frågorna heter Fråga 1, 2, 3 och så vidare genom hela quizet, oavsett rundor. Numren räknas om när du flyttar en slajd och är samma i presentationen, på storbilden, i mobilerna och i rättningen (`src/numbers.js`). Gamla presentationer får de nya numren första gången de öppnas.

## Lugnare Kör quiz

Ingen migration behövs. Kör quiz har fått ett nytt upplägg, samma på dator, surfplatta och mobil. Det ersätter spalterna och flikarna som beskrivs längre upp.

- **Den gula knappen** visar alltid nästa steg: Starta kvällen, Visa fråga 2, Spela ljudet, Stäng frågan, Börja rätta och så vidare. Efter sista facit går den rakt till prispallen, utan att visa ställningen (den finns kvar som egen knapp). **Mellanslag** trycker på den, även i storbildsfönstret. Reglerna finns i `src/nextstep.js`. Gult betyder nästa steg, rött fel eller farligt, grönt klart.
- **Ångra** syns i åtta sekunder när du har stängt en fråga eller runda, eller bedömt ett drag i spaken (tangent **Z**). Därför frågar den gula knappen inte "Säker?".
- **Scenen** visar storbilden, vad som kommer härnäst, dina anteckningar och hur det går för lagen. Tryck på ett lag för att flytta någon eller låsa upp flaggan.
- **Rättning** tar en fråga i taget med de tveksamma svaren överst. Orättade svar hindrar aldrig nästa fråga från att öppnas. Rättar du under kvällen syns inget för lagen förrän du avslöjar. **Avslöja redan nu** visar en fråga direkt.
- **Meny** har det du sällan behöver: öppna storbilden, koppla en platta (**Visa kod**), QR-koden, öppna en runda igen, byta quiz, testläge och nollställning. Knappen med solen eller månen byter mellan mörkt och ljust.

## Livefrågan och bonuspoäng

`supabase/migrations/032_livefraga_och_bonus.sql` ska köras **innan** koden publiceras.

**🎤 Live** är för det som händer på plats: karaoke, limbo, armbrytning. Hemma skriver ni bara en rubrik ("Karaoke") och hur stor bonus laget som går upp ska få. Under kvällen visar storbilden rubriken, och i Kör quiz får ni en ruta där ni:

1. trycker på lagen som är uppe och ger dem bonusen med ett tryck,
2. skriver frågan på plats, som **Skriv svar** eller **Flerval**. Den ena kan skriva frågan på datorn medan den andra skriver facit på plattan,
3. trycker **Skicka frågan**. Först då syns den för lagen, och alla lag svarar, även de som var uppe.

Facit får vara tomt och fyllas i senare, även i rättningen. **Ta tillbaka frågan** tar bort den och lagens svar. Blir det ingen fråga väljer ni **Bara poäng**. Har slajden en timer startar den när frågan skickas.

**+ Bonus** finns vid varje lag i Kör quiz, hela kvällen. Välj ½–10 poäng, så firas laget på storbilden och poängen räknas in direkt. Ångra finns i åtta sekunder, och tidigare bonusar går att ta bort i samma ruta. **Nollställ** tar bort bonusarna och tömmer livefrågorna.

Utkastet ligger i en tabell som bara värdarna når (`live_state`), så ingen kan smygtitta. Koden finns i `src/live.js`.

## Databasen hålls vaken

Ingen migration behövs. Supabase gratisversion pausar projekt som nästan inte används på en vecka. Därför läser appen lite ur databasen av sig själv fyra gånger om dygnet, varje dag. Tiderna står i `vercel.json` och koden i `api/vaken.js`. Inget ändras i databasen, och det kostar inget.

- **Kolla själv:** öppna `https://quizahoy.vercel.app/api/vaken`. Det ska stå "Databasen är vaken".
- **Larmet:** GitHub öppnar samma adress en gång om dagen (`.github/workflows/databaskoll.yml`). Svarar databasen inte skickar GitHub ett mejl. GitHub stänger av larmet om inget har hänt i repot på 60 dagar. Slå på det igen under **Actions → Databaskoll → Enable workflow**. Databasen hålls vaken ändå, för det sköter Vercel.
- **Om den ändå har pausats:** Supabase mejlar ungefär en vecka innan. Öppna projektet på [supabase.com/dashboard](https://supabase.com/dashboard) och tryck **Resume project**. Allt innehåll finns kvar.

## GIF-sökningen

Ingen migration behövs, men en nyckel från Klipy. Utan nyckeln fungerar allt annat som vanligt, och GIF-rutan säger att nyckeln saknas.

1. Skapa ett konto på [partner.klipy.com](https://partner.klipy.com) och en nyckel under **API Keys**. Testnyckeln ger 100 sökningar i timmen.
2. Öppna projektet i Vercel, gå till **Settings → Environment Variables** och lägg in `KLIPY_KEY` med nyckeln som värde. Skriv **inte** `VITE_` framför, för då blir nyckeln synlig för alla. Lägg aldrig in den på GitHub, för koden där är öppen.
3. Publicera om under **Deployments** (de tre prickarna, **Redeploy**), så börjar nyckeln gälla.

Sökningen ber Klipy om det strängaste innehållsfiltret (`high`). I Klipys Partner Panel går det också att blockera egna sökord.

## Papperskorgen och säkerhetskopian

`supabase/migrations/040_papperskorg_och_kopior.sql` ska köras **innan** koden publiceras, och `cloudflare/media-worker.js` ska klistras in på nytt i Workern `quizahoy-media` hos Cloudflare.

- **Papperskorgen:** ett borttaget quiz ligger kvar i 30 dagar med frågor, slajder, lag och poäng. Öppna **Papperskorg och kopior** längst ner till vänster i Mina quiz och tryck **Återställ**.
- **Säkerhetskopian:** när en värd är inne i Mina quiz eller redigerar sparas alla quiz hos Cloudflare, utan lag, namn och svar. Det blir en kopia per dag. Kopiorna ligger kvar i 60 dagar, och de tio senaste alltid. Bara inloggade värdar kan hämta dem.
- **Få tillbaka ett quiz ur en kopia:** välj dag i samma ruta och tryck **Hämta tillbaka**. Det blir ett nytt quiz, så inget skrivs över.
- Bild-, ljud- och videofilerna ingår inte i kopian. Filer som används av ett quiz i papperskorgen går inte att ta bort ur biblioteket.

Koden finns i `src/backup.js`. Lägger ni till en ny tabell som hör till ett quiz ska den in i listan `quiz_parts` i databasen, annars följer den inte med ur papperskorgen.

## Quizet som en fil på datorn

Högerklicka på ett quiz i Mina quiz (eller tryck på de tre prickarna) och välj **Spara som fil**. Allt hamnar i en fil som slutar på `.quizahoy`: slajder, frågor, facit, anteckningar, bilder, ljud och video. Lag, namn och svar följer inte med. YouTube, Vimeo och GIF:ar är länkar och behöver nät.

**Ladda upp quizfil** längst ner till vänster gör ett nytt quiz av filen. Det som finns kvar i biblioteket används igen, resten laddas upp. Facit ligger i filen, så låt inte lagen få tag på den.

Filen är en vanlig zip. Byter man namn på den till `.zip` går det att öppna den och ta ut bilderna. Koden finns i `src/quizfile.js`. Ingen databasändring behövs utöver 040.
