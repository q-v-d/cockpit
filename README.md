# Cockpit

Persoonlijke projectmanagement-cockpit: de to do's van de dag met een top 3, een dagoverzicht met de mails om te behandelen, een fiche per klant (grote werven als versnellers en blockers, doelstellingen, roadmap, stakeholders, wat van de klant moet komen, kansen en risico's), een fiche per teamlid (klanten, sterktes, valkuilen, focuspunten, feedbacklog, agenda voor het volgende gesprek), salestrajecten per fase en beheerdomeinen met routines en deadlines. Werkt op gsm met navigatie onderaan.

## Opbouw

- `index.html`, `app.css`, `app.js`: de hele app, zonder build-stap of afhankelijkheden.
- `bossdata.css`, `logo-wit.png`: de BossData-huisstijlkit.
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

De app gebruikt de BossData-kit (`bossdata.css`, `logo-wit.png`). In `bossdata.css` zit het lettertype Causten ingebed; dat valt onder licentie, hou daar rekening mee als je de repo of de site publiek maakt. Zonder kit valt de app terug op systeemlettertypes en dezelfde kleuren.

## Datamodel

Zes collecties, elk een object per id: `clients`, `people`, `todos`, `days` (agenda, dagoverzicht en mails per datum), `deals`, `areas`. Zie `seed.example.json`.
