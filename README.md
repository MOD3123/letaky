# Letáky

Aktuálne letáky obchodov na jednom mieste. Webová aplikácia v slovenčine, prispôsobená aj na mobil.

## Čo aplikácia vie

- **Prehľad letákov** podľa obchodov s platnosťou a upozornením „Končí dnes“ alebo „Končí zajtra“.
- **Čítačka PDF** (PDF.js) s priblížením, náhľadmi strán, listovaním, zobrazením dvoch strán a stiahnutím.
- **Hľadanie tovaru** v texte letákov, s výrezom strany a zvýraznením nájdeného slova. Dá sa zvoliť, v ktorých obchodoch hľadať.
- **Obľúbené obchody** sa zobrazujú na začiatku.
- **Štítky** „Nový“ a „Neotvorený“.

## Obchody

Hlavné karty: Kaufland, Lidl, Tesco, Billa, Biedronka, Coop Jednota, Terno, Sconto, Möbelix, JYSK a Môj obchod. Ďalšie obchody pribúdajú automaticky podľa údajov z hlavného API.

## Ako to funguje

| Zdroj údajov | Obchody |
|---|---|
| Schwarz API, priamo z prehliadača | Kaufland, Lidl |
| Cloudflare Worker, z webov obchodov | Tesco, Billa, Biedronka, Coop Jednota, Möbelix, JYSK, Môj obchod |
| Cloudflare Worker, z kdejeakcia.sk | Terno a ostatné obchody |
| Ručne v `index.html` | Sconto (`SCONTO`), záložný leták Tesca (`TESCO_PDF`) |

## Štruktúra projektu

```
index.html         celá aplikácia (HTML, CSS, JavaScript)
manifest.json      nastavenia pre inštaláciu na plochu
worker/worker.js   Cloudflare Worker (zoznamy letákov a PDF proxy)
vendor/pdfjs/      PDF.js 3.11.174
fonts/             lokálne písma Roboto
*.png, *.jpg       logá a ikony
```

## Spustenie

Aplikácia nepotrebuje zostavovanie ani inštaláciu balíkov.

```bash
git clone https://github.com/MOD3123/letaky.git
cd letaky
python3 -m http.server 8000
```

Potom otvorte <http://localhost:8000>.

## Vlastný Worker

1. V Cloudflare vytvorte nový Worker a vložte doň obsah `worker/worker.js`.
2. Po nasadení prepíšte v `index.html` adresy `WORKER_BASE` a `LETAKY_API`.

`LETAKY_API` musí končiť lomkou, `WORKER_BASE` je bez nej.

## API Workera

| Adresa | Vracia |
|---|---|
| `/` | letáky z kdejeakcia.sk |
| `/pdf?id=…` alebo `/pdf?url=…` | PDF z kdejeakcia.sk alebo Kauflandu |
| `/tesco`, `/coop`, `/biedronka`, `/billa` | zoznam letákov |
| `/moebelix`, `/jysk`, `/mojobchod`, `/asko` | zoznam letákov |
| `/<obchod>/pdf` | PDF konkrétneho letáka |

Endpoint `/asko` aplikácia momentálne nepoužíva.

## Údržba

- Pri novom letáku Sconto upravte dátumy v konštante `SCONTO`.
- Ak sa niektorý obchod prestane načítavať, pravdepodobne zmenil štruktúru webu. Treba upraviť príslušnú časť vo `worker.js`.

## Súkromie

Obľúbené obchody, stav letákov a text na hľadanie sa ukladajú len v prehliadači (`localStorage`, IndexedDB). Pri načítaní letákov sa prehliadač pripája na Worker, Schwarz API a prípadne na servery s PDF.

## Upozornenie

Neoficiálny projekt. Letáky, názvy a logá patria ich vlastníkom. Platnosť ponúk si overte priamo v predajni.

## Licencia

Copyright © 2026 MOD3123

Tento program je slobodný softvér. Môžete ho šíriť a upravovať podľa podmienok licencie GNU General Public License verzie 3, ktorú vydala Free Software Foundation. Šíri sa bez akejkoľvek záruky. Úplné znenie je v súbore [LICENSE](LICENSE).

Licencia sa nevzťahuje na letáky, názvy a logá obchodov. Súčasti tretích strán (PDF.js v `vendor/`, písma Roboto vo `fonts/`) majú vlastné licencie.
