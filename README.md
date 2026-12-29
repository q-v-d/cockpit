# Cockpit

Persoonlijke projectmanagement-cockpit: de to do's van de dag met een top 3, een dagoverzicht met de mails om te behandelen, een fiche per klant (grote werven als versnellers en blockers, doelstellingen, roadmap, stakeholders, wat van de klant moet komen, kansen en risico's), een fiche per teamlid (klanten, sterktes, valkuilen, focuspunten, feedbacklog, agenda voor het volgende gesprek), salestrajecten per fase en beheerdomeinen met routines en deadlines. Werkt op gsm met navigatie onderaan.

## Opbouw

- `index.html`, `app.css`, `app.js`: de hele app, zonder build-stap of afhankelijkheden.
- `seed.example.json`: verzonnen voorbeelddata, zodat je ziet hoe de structuur eruitziet.

## Waar staat de data?

**Niet in deze repo.** Deze repo is publiek en bevat geen klant- of personeelsgegevens.

De hoofdbron is de **private repo `cockpit-data`**, leesbaar en gestructureerd, één JSON-bestand per item:

- `clients/<id>.json`: klanten, met werven, doelstellingen, roadmap en stakeholders
- `people/<id>.json`: teamleden
- `todos/<id>.json`: to do's
- `days/<datum>.json`: agenda en dagoverzicht per dag
- `deals/<id>.json`: salestrajecten
- `areas/<id>.json`: beheerdomeinen

De bestandsnaam is het id. Elke wijziging in de cockpit wordt een commit met alleen de gewijzigde bestanden, dus de geschiedenis toont wie wat wanneer veranderde. Claude kan in dezelfde repo schrijven, bijvoorbeeld het dagoverzicht; de cockpit voegt zulke wijzigingen samen met die van jou.

Andere plaatsen:

- Als Claude-artifact: in de database van het artifact (oudere kopie, niet meer de hoofdbron).
- Lokaal of op een eigen server: in `localStorage` van de browser. Zet je een eigen `data.json` naast `index.html`, dan wordt die bij de eerste start geladen. `data.json` staat in `.gitignore`: commit die nooit.

## Kluis: eigen URL met een wachtwoord

Op GitHub Pages ontgrendel je de cockpit met een wachtwoord.

- `vault.enc` (in deze repo): het zout en het versleutelde GitHub-token, plus welke repo de gegevens bevat.
- Versleuteling: AES-GCM 256, sleutel uit het wachtwoord via PBKDF2-SHA256 met 600.000 rondes. Het wachtwoord wordt nergens bewaard.
- Het token is een fine-grained token met toegang tot `cockpit` en `cockpit-data`, Contents: Read and write.

Lekt je wachtwoord, vervang het dan via Gegevens en trek het token in op GitHub. Vergeet je het, maak dan een nieuwe kluis met een nieuw token: je gegevens in `cockpit-data` blijven gewoon staan.

## Lokaal draaien

```
python3 -m http.server 8000
```

en open `http://localhost:8000`.

## Opmaak

Zelfde stijl als het persoonlijke financiële dashboard: lettertype Schibsted Grotesk (Google Fonts), witte kaarten op een grijze achtergrond, een menu als pil (op gsm onderaan, op een breed scherm bovenaan) en subtabs per pagina.

- Kleuren staan bovenaan `app.css`, telkens drie keer: licht, donker via het toestel en donker via de knop.
- De knop rechtsboven opent thema, kleurcombinatie en de gegevenspagina. Je keuze wordt per toestel onthouden.
- Hoofdpagina's tonen geen titel, want het menu zegt al waar je bent. Alleen fiches tonen hun naam.
- Afgevinkte zaken zitten overal ingeklapt achter een knop (`klaar()` in `app.js`).
- Subtabs staan in `SUBS` in `app.js`; hun adres is `#pagina/subtab`, bijvoorbeeld `#vandaag/mails`.
- Pas je `app.css` of `app.js` aan, verhoog dan `?v=` in `index.html`, zodat browsers de nieuwe versie laden.

## Datamodel

Zes collecties, elk een object per id: `clients`, `people`, `todos`, `days` (agenda, dagoverzicht en mails per datum), `deals`, `areas`. Zie `seed.example.json`.
