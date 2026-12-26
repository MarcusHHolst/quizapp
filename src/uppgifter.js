// Sidan /?uppgifter: vad vi sparar om deltagarna, varför och hur länge. Länkas från namnfältet i team.js.
// ÄNDRAR DU VAD SOM SPARAS? Uppdatera texten här. Rensningen efter 30 dagar sköts av people_purge i databasen.
const OWNER = 'Marcus Holst', MAIL = 'marcus@holstdigitalart.com'

export function privacyPage(app) {
  document.title = 'Dina uppgifter · Quizahoy'
  app.innerHTML = `<p class="kick">Quizahoy</p>
    <h1>Dina uppgifter</h1>
    <p>Vi sparar så lite som möjligt, och bara det som behövs för att quizet ska fungera.</p>

    <h2>Det här sparar vi</h2>
    <ul>
      <li>Namnet du skriver. Ett smeknamn går lika bra.</li>
      <li>Vilket lag du är med i, och när du var inne senast.</li>
      <li>Lagets svar, och vad du röstar på eller föreslår i laget.</li>
      <li>Ibland frågar värdarna vad du tycker, till exempel i en omröstning. Då sparar vi svaret utan att det går att se vem som svarade vad. Vi sparar också att din telefon har svarat, så att ingen kan rösta två gånger.</li>
      <li>Ett anonymt konto för din telefon, så att du kommer tillbaka till laget om sidan laddas om. Det innehåller varken mejl eller telefonnummer.</li>
    </ul>
    <p>Ditt namn syns för ditt lag, för värdarna och för andra som öppnar lagets sida. Skriv därför inget hemligt i det.</p>

    <h2>Så länge sparar vi det</h2>
    <p>Allt i listan raderas automatiskt ungefär 30 dagar efter att ditt lag spelade. Lagets namn, flagga och poäng får vara kvar.</p>

    <h2>Varför vi får göra det</h2>
    <p>Vi behöver uppgifterna för att kunna hålla quizet, räkna poäng och låta laget svara tillsammans. I dataskyddsförordningen (GDPR) heter det berättigat intresse. Du behöver inte lämna ditt riktiga namn för att vara med. Vi använder inte uppgifterna till reklam och säljer dem inte.</p>

    <h2>Tjänsterna vi använder</h2>
    <p>Databasen ligger hos Supabase, på servrar i Irland. Sidan ligger hos Vercel, och bilder, ljud och video hos Cloudflare. Precis som andra webbtjänster ser de din IP-adress när telefonen ansluter, och kan spara den en tid i sina loggar. En del slajder hämtar typsnitt från Google, stillbilder från YouTube eller GIF-bilder från Klipy, och då ser de också IP-adressen. Företagen är amerikanska eller har underleverantörer utanför EU, så uppgifter kan hanteras även där.</p>

    <h2>I din telefon</h2>
    <p>Webbläsaren kommer ihåg ditt lag, din inloggning och dina val, till exempel mörkt läge. Det behövs för att sidan ska fungera. Vi spårar dig inte och har ingen besöksstatistik.</p>

    <h2>Dina rättigheter</h2>
    <p>Du kan be om att få se, rätta eller radera dina uppgifter, få dem utlämnade, begränsa hur de används eller säga nej till att vi använder dem. Mejla och berätta vad laget hette och vilken kväll det var, så ordnar vi det.</p>
    <p>Ansvarig är <b>${OWNER}</b>, <a href="mailto:${MAIL}">${MAIL}</a>. Undrar du över något eller tycker att något är fel? Hör av dig, så löser vi det. Tillsynsmyndighet är <a href="https://www.imy.se" target="_blank" rel="noopener">Integritetsskyddsmyndigheten (IMY)</a>, och dit har du också rätt att lämna klagomål.</p>`
}
