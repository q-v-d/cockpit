# Cockpit

Persoonlijke projectmanagement-cockpit: de to do's van de dag met een top 3, een fiche per klant (doelstellingen, roadmap, blockers, stakeholders, wat van de klant moet komen, kansen en risico's) en een fiche per teamlid (klanten, sterktes, valkuilen, focuspunten, feedbacklog, agenda voor het volgende gesprek).

## Opbouw

- `index.html`, `app.css`, `app.js`: de hele app, zonder build-stap of afhankelijkheden.
- `seed.example.json`: verzonnen voorbeelddata, zodat je ziet hoe de structuur eruitziet.

## Waar staat de data?

**Niet in deze repo.** De code bevat geen klant- of personeelsgegevens.

- Als Claude-artifact: in de database van het artifact, alleen leesbaar en schrijfbaar voor de eigenaar.
- Lokaal of op een eigen server: in `localStorage` van de browser. Zet je een eigen `data.json` naast `index.html`, dan wordt die bij de eerste start geladen. `data.json` staat in `.gitignore`: commit die nooit.

Via het tabblad Gegevens maak je een kopie (JSON) of laad je er een.

## Lokaal draaien

```
python3 -m http.server 8000
```

en open `http://localhost:8000`.

## Huisstijl

De app gebruikt de BossData-kit (`bossdata.css`, `logo-wit.png`) als die naast `index.html` staat. Die bestanden zitten niet in de repo (ingebed lettertype met licentie); zonder kit valt de app terug op systeemlettertypes en dezelfde kleuren.

## Datamodel

Vier collecties, elk een object per id: `clients`, `people`, `todos`, `days` (agenda per datum). Zie `seed.example.json`.
