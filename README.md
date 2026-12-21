# Cockpit

Persoonlijke projectmanagement-cockpit: de to do's van de dag met een top 3, een dagoverzicht met de mails om te behandelen, een fiche per klant (grote werven als versnellers en blockers, doelstellingen, roadmap, stakeholders, wat van de klant moet komen, kansen en risico's), een fiche per teamlid (klanten, sterktes, valkuilen, focuspunten, feedbacklog, agenda voor het volgende gesprek), salestrajecten per fase en beheerdomeinen met routines en deadlines. Werkt op gsm met navigatie onderaan.

## Opbouw

- `index.html`, `app.css`, `app.js`: de hele app, zonder build-stap of afhankelijkheden.
- `bossdata.css`, `logo-wit.png`: de BossData-huisstijlkit.
- `seed.example.json`: verzonnen voorbeelddata, zodat je ziet hoe de structuur eruitziet.

## Waar staat de data?

**Niet in deze repo.** De code bevat geen klant- of personeelsgegevens.

- Als Claude-artifact: in de database van het artifact, alleen leesbaar en schrijfbaar voor de eigenaar.
- Op GitHub Pages: versleuteld in de repo, zie Kluis hieronder.
- Lokaal of op een eigen server: in `localStorage` van de browser. Zet je een eigen `data.json` naast `index.html`, dan wordt die bij de eerste start geladen. `data.json` staat in `.gitignore`: commit die nooit.

Via het tabblad Gegevens maak je een kopie (JSON) of laad je er een.

## Kluis: eigen URL met een wachtwoord

Op GitHub Pages werkt de cockpit met een kluis. De gegevens staan versleuteld in deze repo en worden in de browser ontsleuteld met je wachtwoord.

- `vault.enc` (op de branch van de site): het zout en het versleutelde GitHub-token.
- `data.enc` (op de branch `data`): alle gegevens, gecomprimeerd en versleuteld. Elke bewaring vervangt de vorige commit, zodat de geschiedenis niet meegroeit.
- Versleuteling: AES-GCM 256, sleutel uit het wachtwoord via PBKDF2-SHA256 met 600.000 rondes. Het wachtwoord wordt nergens bewaard.

Instellen: open de site, kies een wachtwoord, plak een fine-grained GitHub-token dat alleen deze repo mag gebruiken (Contents: Read and write) en plak eventueel een kopie van je gegevens. Daarna volstaat het wachtwoord op elk toestel.

Let op: de versleutelde bestanden zijn publiek te downloaden. De beveiliging is dus precies zo sterk als je wachtwoord. Lekt het, vervang dan het wachtwoord via Gegevens en trek het token in op GitHub. Vergeet je het, dan is er geen herstel.

## Lokaal draaien

```
python3 -m http.server 8000
```

en open `http://localhost:8000`.

## Huisstijl

De app gebruikt de BossData-kit (`bossdata.css`, `logo-wit.png`). In `bossdata.css` zit het lettertype Causten ingebed; dat valt onder licentie, hou daar rekening mee als je de repo of de site publiek maakt. Zonder kit valt de app terug op systeemlettertypes en dezelfde kleuren.

## Datamodel

Zes collecties, elk een object per id: `clients`, `people`, `todos`, `days` (agenda, dagoverzicht en mails per datum), `deals`, `areas`. Zie `seed.example.json`.
