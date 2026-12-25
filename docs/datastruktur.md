# Datastruktur för quizappen (steg 2)

Det här är ritningen för databasen. Tänk på varje tabell som ett kalkylark med kolumner. Raderna kopplas ihop med id:n, ungefär som noder som kopplas med trådar i Blueprints.

## Så hänger det ihop

```
Quiz (en kväll)
 ├─ Rundor
 │   └─ Frågor (fritext eller flerval)
 └─ Lag
     ├─ Medlemmar (1–5, i den ordning de gick med)
     ├─ Svar (ett per lag och fråga, det delade svarsfältet)
     │   └─ Röster (flerval, en per medlem)
     └─ Poäng (sätts vid rättningen)
```

## Tabellerna

| Tabell | Vad den håller | Viktiga kolumner |
|---|---|---|
| `quizzes` | En quizkväll | titel, datum, kod för QR-länken |
| `rounds` | En runda i quizet | ordning, namn, status: `utkast`, `öppen` eller `stängd` |
| `questions` | En fråga | ordning, typ (`text`/`mc`), rubrik, fält (t.ex. Låt + Artist), alternativ, facit |
| `teams` | Ett lag | namn, lagets egen kod för QR |
| `members` | En person i ett lag | namn, när hen gick med, senast sedd |
| `answers` | Lagets delade svar på en fråga | texten i varje fält, vilka som godkänt, låst eller inte, kaptenens val vid oavgjort |
| `votes` | En medlems flervalsröst | valt alternativ, när rösten lades |
| `bets` | Satsa: en medlems förslag på insats | 0–10 poäng (0 = avstå), när rösten lades |
| `stakes` | Satsa: lagets låsta insats | poäng, varför (majoriteten, kaptenens veto), när den låstes |
| `grades` | Rättningen | slutligt svar, appens förslag, poängen ni satte, bedömningen per del (rätt, halvt, fel) |

## Regler som räknas ut i stället för att sparas

Några saker sparas inte som egna värden. Appen räknar ut dem varje gång, så att de aldrig kan bli fel:

- **Aktiv medlem** = har hörts av de senaste 30 sekunderna (telefonen skickar ett litet "jag är här" i bakgrunden).
- **Kapten** = den aktiva medlem som gick med först. **Styrman** = nästa aktiva i ordningen. Går kaptenen hem tar styrman över automatiskt, utan att något behöver ändras i databasen.
- **Låst svar** = alla aktiva har godkänt, eller kaptenen har lagt veto.
- **Lagets flervalssvar** = majoriteten, vid oavgjort kaptenens val, annars det som valdes först.
- **Poängen med insatsen (Satsa)** = frågans vanliga poäng, plus insatsen vid helt rätt, minus insatsen vid noll poäng eller blankt. Bara de vanliga poängen sparas i `grades`.

## Värdarna (Marcus och Simon)

Värdarna loggar in med e-post i Supabase. Bara inloggade värdar kan öppna och stänga rundor, se svaren innan rättningen och sätta poäng. Lagen loggar aldrig in, de går med via QR-koden. Det gör att ni båda kan styra från varsin enhet längre fram.

## Hur ett quiz läggs in (första tiden)

Innan det finns ett redigeringsläge skriver vi in kvällens quiz i en enkel textfil som appen läser in:

```json
{
  "titel": "Quiz på SingSing, januari",
  "rundor": [
    {
      "namn": "Runda 1",
      "frågor": [
        { "typ": "text", "rubrik": "8 låtar på en minut: låt 1", "fält": ["Låt", "Artist"], "facit": ["Dancing Queen", "ABBA"] },
        { "typ": "text", "rubrik": "Showtime: ljudet", "fält": ["Serie"], "facit": ["Twin Peaks"] },
        { "typ": "mc", "rubrik": "Vilket år vann Loreen med Euphoria?", "alternativ": ["2010", "2012", "2014", "2023"], "facit": "2012" }
      ]
    }
  ]
}
```

Själva frågan visas fortfarande i Keynote. Appen behöver bara rubriken, fälten och facit.

Databasen i SQL-form finns i `supabase/schema.sql`. Den är ett utkast och körs först när vi kopplar ihop allt i steg 4.
