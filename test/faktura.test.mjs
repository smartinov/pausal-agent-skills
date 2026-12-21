import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, copyFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { izracunaj, proveriNacrt, nacrtId, renderuj, napraviNacrt, finalizujNacrt, oporavak, proveriPravila } from '../plugins/pausal/scripts/faktura.mjs';
import { parsiraj } from '../plugins/pausal/scripts/propisi.mjs';
import { ucitaj } from '../plugins/pausal/scripts/kpo.mjs';
const agencija = JSON.parse(readFileSync(new URL('./fixtures/agencija.json', import.meta.url), 'utf8'));

const sablon = new URL('../plugins/pausal/template/Sabloni/faktura.html', import.meta.url);

const nacrt = () => ({
  broj: '2026-1',
  datum_izdavanja: '2026-10-05',
  datum_prometa: '2026-09-30',
  rok_placanja: '2026-11-04',
  mesto_izdavanja: 'Novi Sad',
  valuta: 'EUR',
  kurs: '117.5386',
  kursna_lista: '185',
  jezik: 'sr-en',
  klijent: 'primer-gmbh',
  kupac: { naziv: 'Primer GmbH', adresa: 'Musterstraße 1', mesto: '10115 Berlin', drzava: 'Nemačka', vat_id: 'DE000000000', tip: 'b2b' },
  stavke: [
    { opis: 'Razvoj softvera <septembar>', kolicina: '160', jedinica: 'h', cena: '25,00' },
    { opis: 'Konsultacije', kolicina: '2,5', jedinica: 'h', cena: '40,00' },
  ],
  napomene: ['Obveznik nije u sistemu PDV-a.'],
});

test('izracunaj: količina × cena u parama, EUR → RSD po kursu', () => {
  const r = izracunaj(nacrt());
  assert.deepEqual(r.stavke.map((s) => s.iznos), [400000, 10000]);
  assert.equal(r.ukupno, 410000);
  // 4.100,00 × 117,5386 = 481.908,26
  assert.equal(r.ukupnoRsd, 48190826);
});

test('proveriNacrt: samo B2B, datumi, kurs za devize, broj', () => {
  assert.deepEqual(proveriNacrt(nacrt()), []);
  const lose = (izmena) => proveriNacrt({ ...nacrt(), ...izmena }).join(' ');
  assert.match(lose({ kupac: { ...nacrt().kupac, tip: 'b2c' } }), /fiskaliz/);
  assert.match(lose({ kupac: { ...nacrt().kupac, tip: 'b2g' } }), /SEF/);
  assert.match(lose({ rok_placanja: '2026-10-01' }), /rok_placanja/);
  assert.match(lose({ kurs: '' }), /kurs/);
  assert.match(lose({ broj: '2026-01' }), /broj/);
  assert.match(lose({ stavke: [] }), /stavk/);
});

test('nacrtId je stabilan i menja se sa sadržajem', () => {
  assert.equal(nacrtId(nacrt()), nacrtId(nacrt()));
  assert.notEqual(nacrtId(nacrt()), nacrtId({ ...nacrt(), broj: '2026-2' }));
});

test('renderuj escapuje HTML, prikazuje iznose u srpskom formatu i nacrt_id', () => {
  const html = renderuj(readFileSync(sablon, 'utf8'), nacrt(), agencija);
  assert.ok(html.includes('Razvoj softvera &lt;septembar&gt;'));
  assert.ok(html.includes('4.100,00'));
  assert.ok(html.includes('481.908,26'));
  assert.ok(html.includes('Faktura / Invoice'));
  assert.ok(html.includes(agencija.poslovno_ime));
  assert.ok(html.includes(`name="nacrt-id" content="${nacrtId(nacrt())}"`));
  assert.ok(!/\{\{[A-Z_]+\}\}/.test(html), 'ostao nepopunjen placeholder');
});

function radniProstor() {
  const ws = mkdtempSync(join(tmpdir(), 'radni prostor '));
  mkdirSync(join(ws, 'Sabloni'));
  copyFileSync(sablon, join(ws, 'Sabloni', 'faktura.html'));
  writeFileSync(join(ws, 'agencija.json'), JSON.stringify(agencija));
  mkdirSync(join(ws, 'Memory'));
  writeFileSync(join(ws, 'Memory', 'odluke.md'), '## Kurs\n\nodluka:kpo.kurs-datum — kurs na dan izdavanja, po savetu knjigovođe.\n');
  return ws;
}

const lazniPdf = (html, pdf) => writeFileSync(pdf, `%PDF ${html.length}`);

test('nacrt → finalizacija: PDF pod konačnim imenom, jedan KPO red, ponavljanje ne duplira', () => {
  const ws = radniProstor();
  const n = napraviNacrt(ws, nacrt(), { pdf: lazniPdf });
  assert.ok(existsSync(n.pdf) && n.pdf.includes(join('Fakture', 'nacrti')));
  assert.equal(finalizujNacrt(ws, nacrt()).status, 'upisano');
  assert.equal(finalizujNacrt(ws, nacrt()).status, 'postoji');
  const konacni = join(ws, 'Finansije', 'Fakture', 'faktura-2026-1-primer-gmbh.pdf');
  assert.ok(existsSync(konacni));
  assert.ok(!existsSync(n.pdf));
  const kpo = ucitaj(join(ws, 'Finansije', 'KPO', 'kpo-2026.csv'));
  assert.equal(kpo.length, 1);
  assert.equal(kpo[0].ukupno_rsd, '481908.26');
  assert.equal(kpo[0].prihod_usluge_rsd, '481908.26');
  assert.equal(kpo[0].nacrt_id, nacrtId(nacrt()));
});

test('finalizacija odbija nacrt koji je promenjen posle renderovanja', () => {
  const ws = radniProstor();
  napraviNacrt(ws, nacrt(), { pdf: lazniPdf });
  const izmenjen = { ...nacrt(), rok_placanja: '2026-11-05' };
  assert.throws(() => finalizujNacrt(ws, izmenjen), /nacrt/);
  assert.ok(!existsSync(join(ws, 'Finansije', 'KPO', 'kpo-2026.csv')));
});

test('oporavak nalazi PDF bez KPO reda (prekinuta finalizacija)', () => {
  const ws = radniProstor();
  mkdirSync(join(ws, 'Finansije', 'Fakture'), { recursive: true });
  writeFileSync(join(ws, 'Finansije', 'Fakture', 'faktura-2026-7-neko.pdf'), '%PDF');
  assert.deepEqual(oporavak(ws).map((o) => o.broj), ['2026-7']);
});

test('devizna faktura bez odluke za neproveren propis se ne pravi', () => {
  const ws = radniProstor();
  writeFileSync(join(ws, 'Memory', 'odluke.md'), '');
  assert.throws(() => napraviNacrt(ws, nacrt(), { pdf: lazniPdf }), /odluka:kpo.kurs-datum/);
});

test('neuspelo ponovno renderovanje ne ostavlja stari PDF koji može da se finalizuje', () => {
  const ws = radniProstor();
  napraviNacrt(ws, nacrt(), { pdf: lazniPdf });
  const skuplji = { ...nacrt(), stavke: [{ ...nacrt().stavke[0], cena: '900,00' }] };
  assert.throws(() => napraviNacrt(ws, skuplji, { pdf: () => { throw new Error('Chrome pao'); } }), /Chrome/);
  assert.throws(() => finalizujNacrt(ws, skuplji), /nacrt ne postoji/);
  assert.throws(() => finalizujNacrt(ws, nacrt()), /nacrt ne postoji/);
});

test('posle prekinutog upisa KPO-a ponovljena finalizacija završava posao', () => {
  const ws = radniProstor();
  napraviNacrt(ws, nacrt(), { pdf: lazniPdf });
  mkdirSync(join(ws, 'Finansije', 'KPO'), { recursive: true });
  const blokada = join(ws, 'Finansije', 'KPO', 'kpo-2026.csv.tmp');
  mkdirSync(blokada);
  assert.throws(() => finalizujNacrt(ws, nacrt()));
  assert.deepEqual(oporavak(ws).map((o) => o.broj), ['2026-1']);
  rmSync(blokada, { recursive: true });
  assert.equal(finalizujNacrt(ws, nacrt()).status, 'upisano');
  assert.deepEqual(oporavak(ws), []);
});

test('devizna faktura traži devizni račun; negativna cena ide preko storna', () => {
  const ws = radniProstor();
  writeFileSync(join(ws, 'agencija.json'), JSON.stringify({ ...agencija, racuni: agencija.racuni.filter((r) => r.valuta === 'RSD') }));
  assert.throws(() => napraviNacrt(ws, nacrt(), { pdf: lazniPdf }), /EUR račun/);
  assert.match(proveriNacrt({ ...nacrt(), stavke: [{ opis: 'x', kolicina: '1', cena: '-5,00' }] }).join(' '), /pozitivne/);
});

test('valutna klauzula: cena u EUR, plaćanje u RSD na dinarski račun, KPO u EUR sa kursom', () => {
  const n = { ...nacrt(), placanje: 'RSD', jezik: 'sr' };
  assert.deepEqual(proveriNacrt(n), []);
  assert.match(proveriNacrt({ ...n, placanje: 'USD' }).join(' '), /placanje/);
  assert.match(proveriNacrt({ ...n, valuta: 'RSD', kurs: undefined, kursna_lista: undefined }).join(' '), /placanje/);
  const html = renderuj(readFileSync(sablon, 'utf8'), n, agencija);
  assert.ok(html.includes('Ukupno za plaćanje RSD</td><td class="num">481.908,26'));
  assert.ok(html.includes('Valutna klauzula'));
  assert.ok(html.includes(agencija.racuni[0].broj));
  assert.ok(!html.includes(agencija.racuni[1].iban));
  const ws = radniProstor();
  writeFileSync(join(ws, 'agencija.json'), JSON.stringify({ ...agencija, racuni: agencija.racuni.filter((r) => r.valuta === 'RSD') }));
  napraviNacrt(ws, n, { pdf: lazniPdf });
  finalizujNacrt(ws, n);
  const [red] = ucitaj(join(ws, 'Finansije', 'KPO', 'kpo-2026.csv'));
  assert.equal(red.valuta, 'EUR');
  assert.equal(red.ukupno_rsd, '481908.26');
  assert.match(red.napomena, /RSD/);
});

test('mesto prometa u inostranstvu: samo strani kupac i usluge, oznaka ide u KPO napomenu', () => {
  const n = { ...nacrt(), mesto_prometa: 'inostranstvo' };
  assert.deepEqual(proveriNacrt(n), []);
  assert.match(proveriNacrt({ ...n, mesto_prometa: 'srbija' }).join(' '), /samo inostranstvo/);
  assert.match(proveriNacrt({ ...n, kupac: { ...n.kupac, drzava: 'Srbija' } }).join(' '), /stranog kupca/);
  for (const drzava of ['', '  ', 'SRB', 'RS', 'Republika Srbija', 'Republic of Serbia', 'Србија', 'Republika Србија', 42]) {
    assert.match(proveriNacrt({ ...n, kupac: { ...n.kupac, drzava } }).join(' '), /stranog kupca/, String(drzava));
  }
  assert.match(proveriNacrt({ ...n, kupac: { ...n.kupac, pib: '100000000' } }).join(' '), /stranog kupca/);
  assert.match(proveriNacrt({ ...n, stavke: [{ ...n.stavke[0], vrsta: 'proizvod' }] }).join(' '), /samo za usluge/);
  const html = renderuj(readFileSync(sablon, 'utf8'), n, agencija);
  assert.ok(html.indexOf('sedište primaoca u inostranstvu') < html.indexOf('Obveznik nije u sistemu PDV-a.'), 'napomena o mestu prometa ide pre korisnikovih');
  assert.ok(html.includes('recipient&#39;s seat abroad'));
  assert.ok(!renderuj(readFileSync(sablon, 'utf8'), nacrt(), agencija).includes('sedište primaoca'));
  // Bez proverenog pravila za datum prometa nacrt se ne pravi.
  assert.throws(() => proveriPravila(radniProstor(), { ...n, valuta: 'RSD', kurs: undefined, kursna_lista: undefined }, parsiraj('')), /limit\.pdv-inostranstvo je NEPROVERENO/);
  // Stari šablon bez {{POTPIS}} i dalje radi.
  assert.ok(renderuj('<p>{{BROJ}}</p>{{NAPOMENE}}', n, agencija).startsWith('<p>2026-1</p>'));
  const ws = radniProstor();
  napraviNacrt(ws, n, { pdf: lazniPdf });
  finalizujNacrt(ws, n);
  const [red] = ucitaj(join(ws, 'Finansije', 'KPO', 'kpo-2026.csv'));
  assert.equal(red.napomena, 'mesto prometa u inostranstvu');
});

test('devizno plaćanje navodi adresu banke i troškove kad su u agencija.json', () => {
  const a = { ...agencija, racuni: [agencija.racuni[0], { ...agencija.racuni[1], adresa_banke: 'Bankarska 1, Beograd', troskovi: 'SHA' }] };
  assert.ok(renderuj(readFileSync(sablon, 'utf8'), nacrt(), a).includes('IBAN RS00000000000000000000 · SWIFT PRIMRSBG · Primer banka, Bankarska 1, Beograd · troškovi / charges SHA'));
  assert.ok(renderuj(readFileSync(sablon, 'utf8'), { ...nacrt(), jezik: 'sr' }, agencija).includes('SWIFT PRIMRSBG · Primer banka</p>'));
});

test('potpisni blok: bez polja ga nema; slika se ugrađuje kao data URI; nepostojeća slika ruši nacrt', () => {
  assert.ok(!renderuj(readFileSync(sablon, 'utf8'), nacrt(), agencija).includes('class="line"'));
  const ws = radniProstor();
  writeFileSync(join(ws, 'Sabloni', 'potpis.png'), Buffer.from('png'));
  writeFileSync(join(ws, 'agencija.json'), JSON.stringify({ ...agencija, potpis: 'Sabloni/potpis.png', odgovorno_lice: 'Petar <Petrović>, preduzetnik' }));
  const html = readFileSync(napraviNacrt(ws, nacrt(), { pdf: lazniPdf }).html, 'utf8');
  assert.ok(html.includes(`<img src="data:image/png;base64,${Buffer.from('png').toString('base64')}" alt=""><span>Petar &lt;Petrović&gt;, preduzetnik</span>`));
  writeFileSync(join(ws, 'agencija.json'), JSON.stringify({ ...agencija, potpis: 'Sabloni/nema.jpg' }));
  assert.throws(() => napraviNacrt(ws, nacrt(), { pdf: lazniPdf }), /nema\.jpg ne postoji/);
  if (process.platform === 'win32') return; // simbolički link na Windows-u traži posebna prava
  const spolja = join(mkdtempSync(join(tmpdir(), 'van ')), 'tajna.png');
  writeFileSync(spolja, 'x');
  symlinkSync(spolja, join(ws, 'Sabloni', 'link.png'));
  writeFileSync(join(ws, 'agencija.json'), JSON.stringify({ ...agencija, potpis: 'Sabloni/link.png' }));
  assert.throws(() => napraviNacrt(ws, nacrt(), { pdf: lazniPdf }), /van radnog prostora/);
});

test('nov radni prostor iz template-a nema unapred donetu odluku o kursu', async () => {
  const { napravi } = await import('../plugins/pausal/scripts/init.mjs');
  const ws = join(mkdtempSync(join(tmpdir(), 'nov ')), 'agencija');
  napravi(ws);
  writeFileSync(join(ws, 'agencija.json'), JSON.stringify(agencija));
  assert.throws(() => napraviNacrt(ws, nacrt(), { pdf: lazniPdf }), /odluka:kpo.kurs-datum/);
});

test('oporavak A ne premešta fajlove novog nacrta B, a B ne prepisuje nezavršenu finalizaciju A', () => {
  const ws = radniProstor();
  const A = nacrt();
  const B = { ...nacrt(), stavke: [{ ...nacrt().stavke[0], cena: '50,00' }] };
  napraviNacrt(ws, A, { pdf: lazniPdf });
  mkdirSync(join(ws, 'Finansije', 'KPO'), { recursive: true });
  const blokada = join(ws, 'Finansije', 'KPO', 'kpo-2026.csv.tmp');
  mkdirSync(blokada);
  assert.throws(() => finalizujNacrt(ws, A));
  rmSync(blokada, { recursive: true });
  napraviNacrt(ws, B, { pdf: lazniPdf });
  assert.throws(() => finalizujNacrt(ws, B), /nezavršena finalizacija/);
  assert.equal(finalizujNacrt(ws, A).status, 'upisano');
  const konacni = readFileSync(join(ws, 'Finansije', 'Fakture', 'faktura-2026-1-primer-gmbh.html'), 'utf8');
  assert.ok(konacni.includes(nacrtId(A)));
  assert.ok(existsSync(join(ws, 'Finansije', 'Fakture', 'nacrti', 'faktura-2026-1-primer-gmbh.pdf')), 'B ostaje u nacrtima');
});

test('odluka ne važi za neproveren red čija je revizija istekla; ukupan iznos ima gornju granicu', () => {
  const ws = radniProstor();
  const propisi = parsiraj(`| ID | Pravilo | Vrednost | Period | Važi za | Primena od | Primena do | Izvor | Status | Provereno | Revizija |
|---|---|---|---|---|---|---|---|---|---|---|
| kpo.kurs-datum | x | | dogadjaj | svi | 2026-01-01 | | nije pronađen | unverified | 2026-01-01 | 2026-02-01 |
`);
  assert.throws(() => proveriPravila(ws, nacrt(), propisi), /odluka:kpo.kurs-datum/);
  const velika = { ...nacrt(), stavke: Array.from({ length: 101 }, () => ({ opis: 'x', kolicina: '99.999', cena: '999.999.999,99' })) };
  assert.throws(() => izracunaj(velika), /prevelik/);
});
