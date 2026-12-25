export default {
  async fetch(request) {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/tesco")) {
      return handleTesco(request);
    }

    if (url.pathname === "/coop" || url.pathname.startsWith("/coop/")) {
      return handleCoop(request);
    }

    if (url.pathname === "/biedronka" || url.pathname.startsWith("/biedronka/")) {
      return handleBiedronka(request);
    }

    if (url.pathname === "/moebelix" || url.pathname.startsWith("/moebelix/")) {
      return handleMoebelix(request);
    }

    if (url.pathname === "/billa" || url.pathname.startsWith("/billa/")) {
      return handleBilla(request);
    }

    if (url.pathname === "/jysk" || url.pathname.startsWith("/jysk/")) {
      return handleJysk(request);
    }

    if (url.pathname === "/asko" || url.pathname.startsWith("/asko/")) {
      return handleAsko(request);
    }

    if (url.pathname === "/mojobchod" || url.pathname.startsWith("/mojobchod/")) {
      return handleMojObchod(request);
    }

    if (url.pathname.startsWith("/pdf")) {
      return handlePdf(url);
    }

    return handleLeaflets();
  }
};

// Bezpečnostné obmedzenie: worker sa nesmie dať zneužiť ako otvorený proxy pre
// ľubovoľné URL, preto povoľujeme len domény patriace Kauflandu / Schwarz Gruppe
// (presná CDN subdoména sa môže meniť/obsahovať tokeny, preto kontrolujeme substring).
const ALLOWED_PDF_HOST_FRAGMENTS = ["kaufland", "schwarz"];

function isAllowedPdfHost(hostname) {
  const h = hostname.toLowerCase();
  return ALLOWED_PDF_HOST_FRAGMENTS.some((frag) => h.includes(frag));
}

async function handlePdf(url) {
  const id = url.searchParams.get("id");
  const targetUrl = url.searchParams.get("url");

  // Režim 1: kdejeakcia.sk podľa id (pôvodné správanie)
  if (id) {
    if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
      return json({ error: "invalid id" }, 400);
    }
    return proxyPdf(`https://kdejeakcia.sk/api/letak-pdf/${id}`);
  }

  // Režim 2: priamy proxy podľa URL (napr. Kaufland PDF letáky, ktoré majú CORS blok)
  if (targetUrl) {
    let parsed;
    try {
      parsed = new URL(targetUrl);
    } catch {
      return json({ error: "invalid url" }, 400);
    }

    if (parsed.protocol !== "https:") {
      return json({ error: "only https urls are allowed" }, 400);
    }

    if (!isAllowedPdfHost(parsed.hostname)) {
      return json({ error: "host not allowed" }, 403);
    }

    return proxyPdf(parsed.toString());
  }

  return json({ error: "missing id or url parameter" }, 400);
}

async function proxyPdf(upstreamUrl) {
  try {
    const upstream = await fetch(upstreamUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; LetakyBot/1.0)"
      }
    });

    if (!upstream.ok) {
      return json({ error: `Upstream returned ${upstream.status}` }, 502);
    }

    const headers = new Headers();
    headers.set("Content-Type", "application/pdf");
    headers.set("Access-Control-Allow-Origin", "*");
    headers.set("Cache-Control", "public, max-age=3600");
    // Force inline display, drop any "attachment" disposition from upstream.
    headers.set("Content-Disposition", "inline");

    return new Response(upstream.body, {
      status: 200,
      headers
    });
  } catch (err) {
    return json({ error: err.message }, 500);
  }
}

async function handleLeaflets() {
  try {
    const res = await fetch("https://kdejeakcia.sk/letaky", {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; LetakyBot/1.0)"
      }
    });

    if (!res.ok) {
      return json({ error: `Upstream returned ${res.status}` }, 502);
    }

    const html = await res.text();

    // The leaflets array is embedded inside a Next.js RSC payload as an
    // escaped JSON string, e.g. ...\"leaflets\":[{...},{...}],\"shops\":[...]
    // The quotes are backslash-escaped in the raw HTML. We can't use a
    // simple non-greedy regex because the array contains nested objects
    // with their own "]" / "}" characters, so we scan bracket depth instead.
    const marker = '\\"leaflets\\":[';
    const start = html.indexOf(marker);
    if (start === -1) {
      return json({ error: "leaflets data not found" }, 500);
    }

    const arrayStart = start + marker.length - 1; // position of "["
    let depth = 0;
    let end = -1;
    for (let i = arrayStart; i < html.length; i++) {
      const ch = html[i];
      if (ch === "\\") {
        i++; // skip escaped character
        continue;
      }
      if (ch === "[") depth++;
      else if (ch === "]") {
        depth--;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }

    if (end === -1) {
      return json({ error: "could not determine leaflets array end" }, 500);
    }

    const escaped = html.slice(arrayStart, end + 1);
    // Unescape the JSON string fragment (\" -> ", \\ -> \) before parsing.
    const raw = escaped.replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    const leaflets = JSON.parse(raw);

    const result = leaflets.map((l) => ({
      id: l.id,
      shop: l.shop,
      validFrom: l.validFrom,
      validTo: l.validTo,
      pageCount: l.pageCount,
      productCount: l.productCount,
      firstPageImage: l.firstPageImage,
      slug: l.slug,
      pdfUrl: `https://kdejeakcia.sk/api/letak-pdf/${l.id}`,
      pdfProxyUrl: `/pdf?id=${l.id}`
    }));

    return json({ count: result.length, leaflets: result });
  } catch (err) {
    return json({ error: err.message }, 500);
  }
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*"
    }
  });
}

// ───────── Tesco ─────────
// Zoznam letákov berieme z GraphQL rozhrania, ktoré používa stránka tesco.sk.
// Voláme ho otvorene pod vlastným menom; ak nás odmietne, neobchádzame to.
const TESCO_API = 'https://api.prod.retail.tesco.com/marketing/leaflets-be/graphql';
const TESCO_LIST = 'https://www.tesco.sk/akciove-ponuky/letaky-a-katalogy';
const TESCO_TYPES = { HM: 'hypermarkety', SM: 'supermarkety', CAT: 'katalog' };
const CORS = { 'Access-Control-Allow-Origin': '*' };

// Všetky platné a budúce letáky jedným dotazom (rovnakým, aký používa stránka letákov)
async function queryList(country){
  const after = new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z';
  const query = `query { leaflets(options: { filter: { country: { eq: ${country} }, validTo: { after: "${after}" } } }) { items { slug type leafletUrl validFrom validTo } } }`;
  const res = await fetch(TESCO_API, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'apollo-require-preflight': 'true',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
    },
    body: JSON.stringify({ query })
  });
  const text = await res.text();
  let list = null;
  try{ list = JSON.parse(text).data?.leaflets?.items; }catch(e){ /* odpoveď nie je JSON */ }
  return { list, status: res.status, odpoved: text.slice(0, 600) };
}

async function listTesco(origin){
  let answer = await queryList('sk');
  // ak filter očakáva text namiesto enumu (chyba 400 alebo odpoveď bez dát), skúsime úvodzovky
  if(!answer.list && (answer.status === 200 || answer.status === 400)) answer = await queryList('"sk"');

  const items = (answer.list || [])
    .filter(l => TESCO_TYPES[l.type] && l.slug && PDF_RE.test(l.leafletUrl))
    .map(l => ({
      type: TESCO_TYPES[l.type],
      date: l.validFrom?.slice(0, 10),
      url: `${TESCO_LIST}/${TESCO_TYPES[l.type]}/${l.slug}/1/`,
      pdfUrl: `${origin}/tesco/pdf?url=${encodeURIComponent(l.leafletUrl)}`,
      validFrom: l.validFrom?.slice(0, 10),
      validTo: l.validTo?.slice(0, 10)
    }))
    .sort((a, b) => a.type.localeCompare(b.type) || a.date.localeCompare(b.date));
  if(items.length) return { items };
  return { error: { error: 'Tesco GraphQL nevrátilo žiadny leták', status: answer.status, odpoved: answer.odpoved } };
}

// povolené sú len PDF z úložiska Tesca, aby Worker neslúžil ako proxy na čokoľvek
const PDF_RE = /^https:\/\/digitalcontent\.api\.tesco\.com\/v2\/media\/[\w\/-]+\.pdf$/i;

async function handleTesco(request){
  const url = new URL(request.url);
  const pdf = url.searchParams.get('url') || '';
  if(url.pathname === '/tesco'){
    try{
      // jeden dotaz na Tesco najviac raz za hodinu
      const cached = await globalThis.caches?.default.match(request);
      if(cached) return cached;
      const { items, error } = await listTesco(url.origin);
      if(error) return json(error, 502);
      const res = json(items);
      res.headers.set('Cache-Control', 'public, max-age=3600');
      await globalThis.caches?.default.put(request, res.clone());
      return res;
    }catch(err){
      return json({ error: err.message }, 502);
    }
  }
  if(url.pathname !== '/tesco/pdf') return json({ error: 'Neznáma adresa' }, 404);
  if(!PDF_RE.test(pdf)) return json({ error: 'Nepovolená adresa' }, 400);
  try{
    const res = await fetch(pdf);
    if(!res.ok) return json({ error: 'PDF HTTP ' + res.status, url: pdf, server: res.headers.get('server') }, 502);
    return new Response(res.body, { headers: { ...CORS, 'Content-Type': 'application/pdf', 'Cache-Control': 'public, max-age=3600' } });
  }catch(err){
    return json({ error: err.message, url: pdf }, 502);
  }
}

// ───────── COOP Jednota ─────────
//   GET /coop              letáky, ktoré majú PDF (prehliadač Adobe Publish Online)
//   GET /coop/pdf?id=slug  PDF daného letáka
const COOP_LIST = 'https://www.coop.sk/letaky';

async function coopText(url){
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; LetakyBot/1.0)' },
    cf: { cacheTtl: 900, cacheEverything: true }
  });
  if(!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.text();
}

// "21.12. - 4.1.2027": rok je uvedený len pri konci platnosti
function coopDates(text){
  const m = text.match(/(\d{1,2})\.(\d{1,2})\.\s*-\s*(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  if(!m) return { validFrom: null, validTo: null };
  const [d1, m1, d2, m2, year] = m.slice(1).map(Number);
  const iso = (y, mo, d) => `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const yearFrom = m1 > m2 || (m1 === m2 && d1 > d2) ? year - 1 : year;
  return { validFrom: iso(yearFrom, m1, d1), validTo: iso(year, m2, d2) };
}

async function coopList(){
  const html = await coopText(COOP_LIST);
  const re = /<a href="(https:\/\/www\.coop\.sk\/letaky\/[^"#]+)" class="stretched-link">([\s\S]*?)<\/a>/g;
  const out = new Map();
  for(const [, url, inner] of html.matchAll(re)){
    const title = inner.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const slug = url.split('/').pop();
    out.set(url, { slug, title, url, ...coopDates(title) });
  }
  return [...out.values()];
}

// UUID prehliadača Adobe je v detaile letáka na coop.sk
async function coopPubId(leaflet){
  return (await coopText(leaflet.url)).match(/indd\.adobe\.com\/view\/([0-9a-f-]{36})/)?.[1] || null;
}

// cesta k PDF je v manifeste priamo v HTML prehliadača
async function coopPdfUrl(pubId){
  const html = await coopText(`https://indd.adobe.com/view/${pubId}`);
  const m = html.match(/readerViewDataFromServer=(\{[\s\S]*?\})<\/script>/);
  if(!m) throw new Error('manifest sa v prehliadači nenašiel');
  const data = JSON.parse(m[1]);
  const { documentPdf } = JSON.parse(data.MANIFEST_BODY);
  if(!documentPdf) return null;
  return new URL(documentPdf, `https://indd.adobe.com/view/publication/${pubId}/${data.VERSION_PREFIX}/`).href;
}

async function handleCoop(request){
  const url = new URL(request.url);
  try{
    if(url.pathname === '/coop'){
      const leaflets = await coopList();
      if(!leaflets.length) return json({ error: 'COOP: nenašiel sa žiadny leták' }, 502);
      // free plan má limit 50 subrequestov, preto najviac 40 detailov
      const checked = await Promise.all(leaflets.slice(0, 40).map(async l => {
        try{ return { ...l, pubId: await coopPubId(l) }; }
        catch(e){ return { ...l, pubId: null }; }
      }));
      const items = checked.filter(l => l.pubId).map(({ pubId, ...l }) => ({
        ...l,
        date: l.validFrom,
        pdfUrl: `${url.origin}/coop/pdf?id=${l.slug}`
      }));
      const res = json(items);
      res.headers.set('Cache-Control', 'public, max-age=900');
      return res;
    }

    if(url.pathname !== '/coop/pdf') return json({ error: 'Neznáma adresa' }, 404);
    // len letáky zo zoznamu, nie ľubovoľná adresa od volajúceho
    const leaflet = (await coopList()).find(l => l.slug === url.searchParams.get('id'));
    if(!leaflet) return json({ error: 'neznámy leták' }, 404);
    const pubId = await coopPubId(leaflet);
    const pdf = pubId && await coopPdfUrl(pubId);
    if(!pdf) return json({ error: 'leták nemá PDF' }, 404);
    return proxyPdf(pdf);
  }catch(err){
    return json({ error: err.message }, 502);
  }
}

// ───────── Biedronka ─────────
//   GET /biedronka                        zoznam letákov (url = ich čítačka)
//   GET /biedronka/pdf?id=W52_2026_Letak  PDF daného letáka
const BIEDRONKA = 'https://www.biedronka.sk';
const BIEDRONKA_ID = /^W\d{1,2}_\d{4}(_[A-Za-z0-9]+)+$/;
const BIEDRONKA_UA = { 'User-Agent': 'Mozilla/5.0 (compatible; LetakyBot/1.0)' };

async function biedronkaList(origin){
  const res = await fetch(`${BIEDRONKA}/sk/letaky`, {
    headers: BIEDRONKA_UA,
    cf: { cacheTtl: 900, cacheEverything: true }
  });
  if(!res.ok) throw new Error(`Biedronka: HTTP ${res.status}`);
  const html = await res.text();

  // z odkazu .../title,w52-2026-letak vznikne názov súboru W52_2026_Letak
  const re = /\/sk\/press,id,([a-z0-9]+),title,w(\d{1,2})-(\d{4})-([a-z0-9-]*letak[a-z0-9-]*)/gi;
  const out = new Map();
  for(const [path, , week, year, rest] of html.matchAll(re)){
    const name = rest.split('-').map(s => s.charAt(0).toUpperCase() + s.slice(1)).join('_');
    const id = `W${week}_${year}_${name}`;
    out.set(id, {
      slug: id,
      title: id.replace(/_/g, ' '),
      url: BIEDRONKA + path,
      pdfUrl: `${origin}/biedronka/pdf?id=${id}`,
      // zoznam letákov dátumy platnosti neobsahuje
      date: null,
      validFrom: null,
      validTo: null
    });
  }
  return [...out.values()];
}

async function handleBiedronka(request){
  const url = new URL(request.url);
  try{
    if(url.pathname === '/biedronka'){
      const items = await biedronkaList(url.origin);
      if(!items.length) return json({ error: 'Biedronka: nenašiel sa žiadny leták' }, 502);
      const res = json(items);
      res.headers.set('Cache-Control', 'public, max-age=900');
      return res;
    }

    if(url.pathname !== '/biedronka/pdf') return json({ error: 'Neznáma adresa' }, 404);
    // povolený je len názov letáka, adresu skladá Worker sám
    const id = url.searchParams.get('id') || '';
    if(!BIEDRONKA_ID.test(id)) return json({ error: 'invalid id' }, 400);
    const params = new URLSearchParams({
      format: 'pdf', subfolder: `_cache/${id}/`, doc: `${id}.pdf`, page: '1'
    });
    const res = await fetch(`${BIEDRONKA}/flexpaper/view?${params}`, { headers: BIEDRONKA_UA });
    const type = res.headers.get('content-type') || '';
    if(!res.ok || !type.includes('pdf')){
      return json({ error: 'Biedronka nevrátila PDF', status: res.status, type }, 502);
    }
    return new Response(res.body, { headers: {
      ...CORS,
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'inline',
      'Cache-Control': 'public, max-age=3600'
    } });
  }catch(err){
    return json({ error: err.message }, 502);
  }
}

// ───────── Möbelix ─────────
//   GET /moebelix                zoznam letákov s platnosťou
//   GET /moebelix/pdf?id=1436713 PDF daného letáka
const MOEBELIX_LIST = 'https://www.moebelix.sk/prospekty';
const MOEBELIX_CATALOG = 'https://catalog.moebelix.sk/frontend';
const MOEBELIX_UA = { 'User-Agent': 'Mozilla/5.0 (compatible; LetakyBot/1.0)' };

async function moebelixText(url){
  const res = await fetch(url, { headers: MOEBELIX_UA, cf: { cacheTtl: 900, cacheEverything: true } });
  if(!res.ok) throw new Error(`Möbelix: HTTP ${res.status}`);
  return res.text();
}

async function moebelixList(origin){
  const html = await moebelixText(MOEBELIX_LIST);
  // dátum "7.12.2026 - 27.12.2026" stojí tesne pred odkazom na katalóg
  const re = />\s*(\d{1,2}\.\d{1,2}\.\d{4})\s*-\s*(\d{1,2}\.\d{1,2}\.\d{4})\s*<(?:(?!\d{1,2}\.\d{1,2}\.\d{4})[\s\S]){0,1500}?getcatalog\.do\?catalogId=(\d+)/g;
  const iso = s => { const [d, m, y] = s.split('.'); return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`; };
  const out = new Map();
  for(const [, from, to, id] of html.matchAll(re)){
    out.set(id, {
      slug: id,
      title: 'Leták',
      url: `${MOEBELIX_CATALOG}/getcatalog.do?catalogId=${id}`,
      pdfUrl: `${origin}/moebelix/pdf?id=${id}`,
      date: iso(from),
      validFrom: iso(from),
      validTo: iso(to)
    });
  }
  return [...out.values()];
}

async function handleMoebelix(request){
  const url = new URL(request.url);
  try{
    if(url.pathname === '/moebelix'){
      const items = await moebelixList(url.origin);
      if(!items.length) return json({ error: 'Möbelix: nenašiel sa žiadny leták' }, 502);
      const res = json(items);
      res.headers.set('Cache-Control', 'public, max-age=900');
      return res;
    }

    if(url.pathname !== '/moebelix/pdf') return json({ error: 'Neznáma adresa' }, 404);
    const id = url.searchParams.get('id') || '';
    if(!/^\d{4,12}$/.test(id)) return json({ error: 'invalid id' }, 400);
    // číslo verzie v ceste k PDF sa mení, preto ho čítame z prehliadača katalógu
    const viewer = (await moebelixText(`${MOEBELIX_CATALOG}/getcatalog.do?catalogId=${id}`)).replace(/\\\//g, '/');
    const version = viewer.match(new RegExp(`catalogs/${id}/(\\d+)/pdf/complete\\.pdf`))?.[1];
    if(!version) return json({ error: 'Möbelix: PDF sa v katalógu nenašlo' }, 502);
    const res = await fetch(`${MOEBELIX_CATALOG}/catalogs/${id}/${version}/pdf/complete.pdf`, { headers: MOEBELIX_UA });
    const type = res.headers.get('content-type') || '';
    if(!res.ok || !type.includes('pdf')){
      return json({ error: 'Möbelix nevrátil PDF', status: res.status, type }, 502);
    }
    return new Response(res.body, { headers: {
      ...CORS,
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'inline',
      'Cache-Control': 'public, max-age=3600'
    } });
  }catch(err){
    return json({ error: err.message }, 502);
  }
}

// ───────── BILLA ─────────
//   GET /billa                      letáky s PDF a platnosťou
//   GET /billa/pdf?id=3607620/uuid  PDF daného letáka (Publitas, účet BILLA)
const BILLA_PAGE = 'https://www.billa.sk/letaky-a-akcie/letaky';
const BILLA_PDF = 'https://view.publitas.com/64070';

const BILLA_HOME = 'https://www.billa.sk/letaky-a-akcie';
const billaReader = (week, year) => `https://view.publitas.com/billa-sk/billa_letak_w${String(week).padStart(2, '0')}_${year}/page/1`;

async function billaText(url){
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; LetakyBot/1.0)' },
    cf: { cacheTtl: 900, cacheEverything: true }
  });
  if(!res.ok) throw new Error(`BILLA: HTTP ${res.status}`);
  return res.text();
}

const billaIso = (y, mo, d) => `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

// všetky rozsahy typu "platí od stredy 16. 12. do nedele 27. 12. 2026"
function billaRanges(html){
  const text = html.replace(/&nbsp;|\u00a0/g, ' ');
  const re = /platí od\D{0,20}?(\d{1,2})\.\s*(\d{1,2})\.\s*do\D{0,20}?(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/gi;
  return [...text.matchAll(re)].map(m => {
    const [d1, m1, d2, m2, year] = m.slice(1).map(Number);
    return { validFrom: billaIso(m1 > m2 ? year - 1 : year, m1, d1), validTo: billaIso(year, m2, d2) };
  });
}

// PDF letáka: číslo publikácie, jej uuid a týždeň z názvu súboru
function billaPdfLink(html){
  const m = html.match(/view\.publitas\.com\/64070\/(\d+)\/pdfs\/([0-9a-f-]{36})\.pdf[^"'\s<>]*?letak_W(\d{1,2})_(\d{4})/i);
  return m && { pub: m[1], uuid: m[2], week: Number(m[3]), year: Number(m[4]) };
}

function billaItem(origin, link, dates){
  return {
    slug: link.pub,
    title: `Leták – ${link.week}. týždeň`,
    url: billaReader(link.week, link.year),
    pdfUrl: `${origin}/billa/pdf?id=${link.pub}/${link.uuid}`,
    date: dates.validFrom,
    ...dates
  };
}

async function billaList(origin){
  const html = await billaText(BILLA_PAGE);
  const link = billaPdfLink(html);
  if(!link) return [];
  const dates = billaRanges(html)[0] || { validFrom: null, validTo: null };
  const items = [billaItem(origin, link, dates)];

  // budúci leták: čítačka Publitas s nasledujúcim týždňom (po 52./53. týždni prvý v novom roku)
  for(const [week, year] of [[link.week + 1, link.year], [1, link.year + 1]]){
    try{
      const next = billaPdfLink(await billaText(billaReader(week, year)));
      if(!next) continue;
      const ranges = billaRanges(await billaText(BILLA_HOME));
      const later = ranges.find(r => dates.validTo && r.validFrom > dates.validTo);
      items.push(billaItem(origin, next, later || { validFrom: null, validTo: null }));
      break;
    }catch(e){ /* budúci leták ešte nie je */ }
  }
  return items;
}

async function handleBilla(request){
  const url = new URL(request.url);
  try{
    if(url.pathname === '/billa'){
      const items = await billaList(url.origin);
      if(!items.length) return json({ error: 'BILLA: nenašiel sa žiadny leták' }, 502);
      const res = json(items);
      res.headers.set('Cache-Control', 'public, max-age=900');
      return res;
    }

    if(url.pathname !== '/billa/pdf') return json({ error: 'Neznáma adresa' }, 404);
    const m = (url.searchParams.get('id') || '').match(/^(\d{4,12})\/([0-9a-f-]{36})$/);
    if(!m) return json({ error: 'invalid id' }, 400);
    const res = await fetch(`${BILLA_PDF}/${m[1]}/pdfs/${m[2]}.pdf`);
    const type = res.headers.get('content-type') || '';
    if(!res.ok || !type.includes('pdf')){
      return json({ error: 'BILLA: PDF sa nenačítalo', status: res.status, type }, 502);
    }
    return new Response(res.body, { headers: {
      ...CORS,
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'inline',
      'Cache-Control': 'public, max-age=3600'
    } });
  }catch(err){
    return json({ error: err.message }, 502);
  }
}

// ───────── JYSK ─────────
//   GET /jysk              letáky s platnosťou
//   GET /jysk/pdf?id=...   PDF daného letáka (iPaper)
const JYSK_CAMPAIGN = 'https://jysk.sk/campaign';
const JYSK_PAPER = 'https://akciovy-letak.jysk.sk/CampaignPaper';
const JYSK_ID = /^[0-9a-f]{8}_[0-9a-f]{4}_[0-9a-f]{4}_[0-9a-f]{4}_[0-9a-f]{12}$/;
const JYSK_UA = { 'User-Agent': 'Mozilla/5.0 (compatible; LetakyBot/1.0)' };

async function jyskText(url){
  const res = await fetch(url, { headers: JYSK_UA });
  if(!res.ok) throw new Error(`JYSK vrátil ${res.status}`);
  return res.text();
}

// "Ponuka platí od 14. do 29. 12. 2026" alebo "od 30. 11. do 29. 12. 2026"
function jyskDates(html){
  const t = html.replace(/&nbsp;|&#160;|\u00a0/g, ' ');
  const m = t.match(/plat[íi]\s+od\s+(\d{1,2})\.\s*(?:(\d{1,2})\.\s*)?(?:(\d{4})\s*)?do\s+(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/i);
  if(!m) return { validFrom: null, validTo: null };
  const [, d1, m1, y1, d2, m2, y2] = m;
  const monthFrom = Number(m1 || m2);
  const yearFrom = Number(y1 || (monthFrom > Number(m2) ? y2 - 1 : y2));
  const iso = (y, mo, d) => `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return { validFrom: iso(yearFrom, monthFrom, d1), validTo: iso(Number(y2), Number(m2), d2) };
}

async function jyskList(origin){
  const page = await jyskText(JYSK_CAMPAIGN);
  const ids = [...new Set([...page.matchAll(/CampaignPaper(?:\\?\/)+([0-9a-f_]{36})/g)].map(m => m[1]))]
    .filter(id => JYSK_ID.test(id))
    .slice(0, 6);
  const items = await Promise.all(ids.map(async id => {
    const url = `${JYSK_PAPER}/${id}/`;
    let html = '';
    try{ html = await jyskText(url); }catch(e){ /* leták ukážeme aj bez dátumov */ }
    const week = html.match(/\bW(\d{1,2})\.\d{2}\b/)?.[1];
    return {
      title: week ? `Leták – ${Number(week)}. týždeň` : 'Leták',
      ...jyskDates(html),
      url,
      pdfUrl: `${origin}/jysk/pdf?id=${id}`
    };
  }));
  return items.sort((a, b) => (b.validFrom || '').localeCompare(a.validFrom || ''));
}

async function handleJysk(request){
  const url = new URL(request.url);
  try{
    if(url.pathname === '/jysk'){
      const items = await jyskList(url.origin);
      if(!items.length) return json({ error: 'JYSK: nenašiel sa žiadny leták' }, 502);
      const res = json(items);
      res.headers.set('Cache-Control', 'public, max-age=900');
      return res;
    }

    if(url.pathname !== '/jysk/pdf') return json({ error: 'Neznáma adresa' }, 404);
    const id = url.searchParams.get('id') || '';
    if(!JYSK_ID.test(id)) return json({ error: 'invalid id' }, 400);
    const res = await fetch(`${JYSK_PAPER}/${id}/GetPDF.ashx`, { headers: JYSK_UA });
    const type = res.headers.get('content-type') || '';
    if(!res.ok || !type.includes('pdf')){
      return json({ error: 'JYSK: PDF sa nenačítalo', status: res.status, type }, 502);
    }
    return new Response(res.body, { headers: {
      ...CORS,
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'inline',
      'Cache-Control': 'public, max-age=3600'
    } });
  }catch(err){
    return json({ error: err.message }, 502);
  }
}

// ───────── ASKO ─────────
//   GET /asko              letáky a katalógy s platnosťou
//   GET /asko/pdf?id=...   PDF daného letáka (ecPaper)
const ASKO_PAGE = 'https://www.asko-nabytok.sk/akciove-letaky';
const ASKO_VIEWER = 'https://letak.asko-nabytok.sk';
const ASKO_ID = /^(katalog\/)?[a-z0-9-]+$/i;
const ASKO_UA = { 'User-Agent': 'Mozilla/5.0 (compatible; LetakyBot/1.0)' };

async function askoText(url){
  const res = await fetch(url, { headers: ASKO_UA });
  if(!res.ok) throw new Error(`ASKO vrátilo ${res.status}`);
  return res.text();
}

// "Platnost od 10. 12. do 06. 01. 2027"; katalógy s neobmedzenou platnosťou dátumy nemajú
function askoDates(text){
  const m = text.match(/Platnos[tť]\s+od\s+(\d{1,2})\.\s*(\d{1,2})\.\s*(?:(\d{4})\s*)?do\s+(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/i);
  if(!m) return { validFrom: null, validTo: null };
  const [, d1, m1, y1, d2, m2, y2] = m;
  const yearFrom = y1 || (Number(m1) > Number(m2) ? y2 - 1 : y2);
  const iso = (y, mo, d) => `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return { validFrom: iso(yearFrom, m1, d1), validTo: iso(y2, m2, d2) };
}

// Pred každým odkazom "Prelistujte si on-line" je názov letáka a jeho platnosť
function askoParse(html, origin){
  const link = /href="https:\/\/letak\.asko-nabytok\.sk\/((?:katalog\/)?[a-z0-9-]+)\/?(?:\?[^"]*)?"/gi;
  const items = new Map();
  let last = 0;
  for(const m of html.matchAll(link)){
    const block = html.slice(last, m.index);
    last = m.index + m[0].length;
    const id = m[1];
    const text = block.replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;|\u00a0/g, ' ').replace(/\s+/g, ' ');
    const at = text.lastIndexOf('Platnos');
    if(at === -1 || items.has(id)) continue;
    const alt = [...block.matchAll(/alt="([^"]+)"/g)].pop()?.[1] || 'Leták';
    items.set(id, {
      title: alt.replace(/^\s*Náz[oe]v:\s*/i, '').replace(/^ASKO(\s*-)?\s*(NÁBYTOK|NÁBYTEK)?(\s*-)?\s*/i, '').trim() || 'Leták',
      ...askoDates(text.slice(at)),
      url: `${ASKO_VIEWER}/${id}/`,
      pdfUrl: `${origin}/asko/pdf?id=${encodeURIComponent(id)}`
    });
  }
  // len hlavný akciový leták, bez bytových doplnkov a stálych katalógov
  return [...items.values()]
    .filter(l => l.validTo && /^akciová ponuka$/i.test(l.title))
    .map(l => ({ ...l, title: 'Leták' }))
    .sort((a, b) => b.validFrom.localeCompare(a.validFrom));
}

async function handleAsko(request){
  const url = new URL(request.url);
  try{
    if(url.pathname === '/asko'){
      const items = askoParse(await askoText(ASKO_PAGE), url.origin);
      if(!items.length) return json({ error: 'ASKO: nenašiel sa žiadny leták' }, 502);
      const res = json(items);
      res.headers.set('Cache-Control', 'public, max-age=900');
      return res;
    }

    if(url.pathname !== '/asko/pdf') return json({ error: 'Neznáma adresa' }, 404);
    const id = url.searchParams.get('id') || '';
    if(!ASKO_ID.test(id)) return json({ error: 'invalid id' }, 400);
    // odkaz na PDF je v prehliadači letáka pri tlačidle "Stiahnuť"
    const viewer = await askoText(`${ASKO_VIEWER}/${id}/`);
    const pdf = viewer.match(/https:\/\/liveecpaperdmp\.blob\.core\.windows\.net\/cms\/Catalogs\/[^"'<>?]+\.pdf/i)?.[0];
    if(!pdf) return json({ error: 'ASKO: tento leták nemá PDF na stiahnutie' }, 404);
    const res = await fetch(pdf, { headers: ASKO_UA });
    const type = res.headers.get('content-type') || '';
    if(!res.ok || !/pdf|octet-stream/.test(type)){
      return json({ error: 'ASKO: PDF sa nenačítalo', status: res.status, type }, 502);
    }
    return new Response(res.body, { headers: {
      ...CORS,
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'inline',
      'Cache-Control': 'public, max-age=3600'
    } });
  }catch(err){
    return json({ error: err.message }, 502);
  }
}

// ───────── Môj obchod ─────────
//   GET /mojobchod               aktuálny leták (platnosť číta appka z PDF)
//   GET /mojobchod/pdf?url=...   PDF letáka
const MOJ_PAGE = 'https://www.mojobchod.sk/ponuka';
const MOJ_PREFIX = 'https://www.mojobchod.sk/-/media/Project/Traders/SK_B2C/';
const MOJ_UA = { 'User-Agent': 'Mozilla/5.0 (compatible; LetakyBot/1.0)' };

function isMojPdf(value){
  try{
    const u = new URL(value);
    return u.href.startsWith(MOJ_PREFIX) && u.pathname.toLowerCase().endsWith('.pdf');
  }catch{ return false; }
}

async function handleMojObchod(request){
  const url = new URL(request.url);
  try{
    if(url.pathname === '/mojobchod'){
      const page = await fetch(MOJ_PAGE, { headers: MOJ_UA });
      if(!page.ok) return json({ error: `Môj obchod vrátil ${page.status}` }, 502);
      const html = await page.text();
      const links = [...html.matchAll(/href="([^"]+\.pdf[^"]*)"[^>]*title="Otvoriť aktuálny leták"/gi)]
        .map(m => new URL(m[1].replace(/&amp;/g, '&'), MOJ_PAGE).href)
        .filter(isMojPdf);
      const items = [...new Set(links)].map(pdf => ({
        title: 'Leták',
        validFrom: null,
        validTo: null,
        url: pdf,
        pdfUrl: `${url.origin}/mojobchod/pdf?url=${encodeURIComponent(pdf)}`
      }));
      if(!items.length) return json({ error: 'Môj obchod: nenašiel sa žiadny leták' }, 502);
      const res = json(items);
      res.headers.set('Cache-Control', 'public, max-age=900');
      return res;
    }

    if(url.pathname !== '/mojobchod/pdf') return json({ error: 'Neznáma adresa' }, 404);
    const pdf = url.searchParams.get('url') || '';
    if(!isMojPdf(pdf)) return json({ error: 'invalid url' }, 400);
    const res = await fetch(pdf, { headers: MOJ_UA });
    const type = res.headers.get('content-type') || '';
    if(!res.ok || !type.includes('pdf')){
      return json({ error: 'Môj obchod nevrátil PDF', status: res.status, type }, 502);
    }
    return new Response(res.body, { headers: {
      ...CORS,
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'inline',
      'Cache-Control': 'public, max-age=3600'
    } });
  }catch(err){
    return json({ error: err.message }, 502);
  }
}
