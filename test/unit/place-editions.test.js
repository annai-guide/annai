import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeEditions } from '../../src/core/place-editions.js';

/** Points as "name lat lng editions" each, "-" for none, "|" or a line between them. @param {string} text */
const points = (text) => text.trim().split(/[|\n]/).map((line) => {
  const [, name, lat, lng, want] = /** @type {RegExpExecArray} */ (/^(.+) (-?[\d.]+) (-?[\d.]+) (\S+)$/.exec(line.trim()));
  return { name, got: placeEditions(Number(lat), Number(lng)), want: want === '-' ? [] : want.split(',') };
});
/** The points that lack an edition of their own. @param {string} text */
const lacking = (text) => points(text).filter((p) => !p.want.every((e) => p.got.includes(e))).map((p) => `${p.name}: ${p.got} lacks ${p.want}`);

test("a place has its own languages' editions: islands, and provinces with a language of their own", () => {
  assert.deepEqual(lacking(`
Tokyo 35.6812 139.7671 ja|Kyoto 34.9949 135.785 ja|Yufuin 33.2627 131.3553 ja|Tsushima 34.2 129.29 ja|Naha 26.21 127.68 ja|Ishigaki 24.34 124.16 ja|Boseong 34.7714 127.0800 ko|Busan 35.1 129.04 ko|Jeju 33.38 126.55 ko
Tai O 22.2540 113.8620 zh,zh-yue|Macau 22.19 113.54 pt,zh,zh-yue|Jiufen 25.1099 121.8449 zh|Kinmen 24.44 118.33 zh|Lhasa 29.65 91.13 bo,zh|Kashgar 39.47 75.99 ug,zh|Singapore 1.29 103.85 ms,ta,zh
Paris 48.8584 2.2945 fr|Pitigliano 42.6350 11.6690 it|Brixen 46.7157 11.6560 de,it|Bolzano 46.5 11.35 de,it|Aosta 45.74 7.32 fr,it|Lampedusa 35.5 12.6 it|Corsica 42.04 9.01 fr|Malta 35.9 14.51 mt
Brussels 50.8467 4.3525 fr,nl|Antwerp 51.22 4.4 nl|Ghent 51.05 3.72 nl|Bruges 51.21 3.22 nl|Dinant 50.26 4.91 fr|Eupen 50.63 6.03 de,fr|Luxembourg 49.61 6.13 de,fr,lb|Leeuwarden 53.2 5.79 fy,nl
Geneva 46.2 6.15 fr|Zurich 47.37 8.54 de|Bellinzona 46.19 9.02 it|Sion 46.23 7.36 de,fr|St Moritz 46.5 9.84 de,it,rm|Strasbourg 48.58 7.75 fr|Caernarfon 53.14 -4.27 cy|Dingle 52.14 -10.27 ga|Stornoway 58.21 -6.39 gd
Baie-Saint-Paul 47.4412 -70.4986 fr|Gaspe 48.83 -64.48 fr|Montreal 45.5 -73.57 fr|Gatineau 45.48 -75.65 fr|Saint-Pierre 46.78 -56.17 fr
Barcelona 41.39 2.17 ca,es|Mallorca 39.57 2.65 ca,es|Seville 37.39 -5.99 es|Bilbao 43.26 -2.93 es,eu|Santiago 42.88 -8.54 es,gl|Azores 37.74 -25.67 pt|Madeira 32.65 -16.91 pt|Tenerife 28.29 -16.63 es
Kyiv 50.45 30.52 uk|Tromso 69.65 18.96 no|Mariehamn 60.1 19.93 sv|Helsinki 60.17 24.94 fi,sv|Reykjavik 64.15 -21.94 is|Tallinn 59.44 24.75 et|Tbilisi 41.72 44.79 ka|Kazan 55.8 49.11 ru,tt
Siem Reap 13.36 103.86 km|Luang Prabang 19.89 102.13 lo|Hoi An 15.88 108.33 vi|Chiang Mai 18.79 98.98 th|Bali -8.51 115.26 id|Penang 5.41 100.33 ms|Male 4.175 73.509 dv|Lahore 31.55 74.34 ur
Chennai 13.08 80.27 ta|Kolkata 22.57 88.36 bn|Varanasi 25.32 82.97 hi|Jaffna 9.66 80.02 si,ta|Erbil 36.19 44.01 ar,ckb|Fergana 40.39 71.78 uz|Santorini 36.39 25.46 el|Marrakesh 31.63 -7.99 ar,fr,zgh
Ushuaia -54.8 -68.3 es|Easter Island -27.12 -109.35 es|Galapagos -0.74 -90.31 es|Cusco -13.53 -71.97 es,qu|Tahiti -17.65 -149.45 fr|Zanzibar -6.16 39.19 sw|Cape Town -33.92 18.42 af|Durban -29.86 31.02 zu
Auckland -36.85 174.76 mi|Wellington -41.29 174.78 mi|Douglas 54.15 -4.48 gv|Hohhot 40.84 111.75 mn,zh|Hyderabad 17.39 78.49 te,ur|Visakhapatnam 17.69 83.22 te|Nukus 42.46 59.61 kaa,uz|Comrat 46.3 28.66 gag,ro,ru|Podgorica 42.44 19.26 bs,hr,sq,sr`), []);
});

test("a town beside a border has its own country's language, not its neighbour's alone (the design's prototype gave these a neighbour's)", () => {
  assert.deepEqual(lacking(`
Narva 59.38 28.19 et|Vientiane 17.97 102.6 lo|Subotica 46.07 19.68 hu,sr|Oradea 47.05 21.92 ro|Qamishli 37.03 41.23 ar|Ceuta 35.89 -5.32 es|Melilla 35.29 -2.94 es|Tetovo 42.01 20.97 mk,sq|Ulcinj 41.93 19.22 sr
Uruguaiana -29.77 -57.09 pt|Leticia -4.22 -69.94 es|Rivera -30.9 -55.55 es|Svetogorsk 61.12 28.85 ru|Mucusso -18.01 21.43 pt|Villany 45.87 18.45 hu|Mohacs 45.99 18.68 hu`), []);
});

test('English alone gives none: annai reads it already, so nothing more is asked there', () => {
  for (const p of points('Big Sur 36.1578 -121.6722 -|Dublin 53.35 -6.26 -|Edinburgh 55.95 -3.19 -|London 51.5 -0.12 -|New York 40.71 -74.0 -|Vancouver 49.28 -123.12 -|Sydney -33.86 151.2 -|Honolulu 21.31 -157.86 -|Atafu -8.54 -172.5 -|Alofi -19.06 -169.92 -')) assert.deepEqual(p.got, [], p.name);
});

test("a province whose official language has no edition reads no other's in its place: Bulawayo, where Northern Ndebele has none, reads no Shona", () => {
  assert.deepEqual(placeEditions(-20.15, 28.58), []);
  assert.deepEqual(placeEditions(-17.83, 31.05), ['sn'], 'Harare reads it');
});

test("where a place is claimed by more than one side, every side's language is there: a point in each of Natural Earth's disputed areas, those the design's check found one-sided, and what Russia claimed later", () => {
  assert.deepEqual(lacking(`
Jammu and Kashmir 34.06 77.29 hi,ur|Aksai Chin 35.06 79.17 hi,zh|Shaksam Valley 36.07 76.29 hi,ur,zh|Gilgit-Baltistan 36.00 74.85 hi,ur|Azad Kashmir 33.85 73.79 hi,ur|Siachen Glacier 35.34 77.13 hi,ur|Srinagar 34.08 74.8 hi,ur
Arunachal Pradesh 28.25 94.37 hi,zh|Tawang 27.59 91.86 hi,zh|Demchok 32.83 79.35 hi,zh|Samdu Valleys 32.08 78.56 hi,zh|Tirpani Valleys 31.25 79.11 hi,zh|Bara Hotii 30.72 80.12 hi,zh
Near Om Parvat 30.21 80.95 hi,ne|Bhutan, north-west 28.25 90.19 dz,zh|Bhutan, Chumbi 27.56 89.08 dz,zh|Junagadh 21.03 70.49 gu,hi,ur
Israel 30.92 34.84 ar,he|Gaza 31.31 34.28 ar,he|West Bank 32.23 35.28 ar,he|Jerusalem 31.78 35.23 ar,he|East Jerusalem 31.82 35.24 ar,he|Fort Latrun 31.85 34.98 ar,he|Golan Heights 32.99 35.73 ar,he|UNDOF Zone 33.15 35.86 ar,he|Shebaa Farms 33.29 35.68 ar,he
Abkhazia 43.06 41.28 ab,ka,ru|South Ossetia 42.39 44.13 ka,os,ru|Kosovo 42.59 20.86 sq,sr|N. Cyprus 35.22 33.69 el,tr|Cyprus, buffer zone 35.14 33.29 el,tr|Dragonja 45.47 13.61 hr,sl|Vukovar Island 45.35 19.03 hr,sr|Sarengrad Island 45.26 19.25 hr,sr
Artsakh 39.89 46.69 az,hy|Gandzasar 40.06 46.53 az,hy|Dadivank 40.16 46.29 az,hy|Martakert 40.21 46.81 az,hy|Transnistria 47.29 29.25 ro,ru,uk|Tiraspol 46.84 29.63 ro,ru,uk|Ribnita 47.77 29.0 ro,ru,uk
Crimea 45.30 34.20 crh,ru,uk|Bakhchysarai 44.7486 33.8814 crh,ru,uk|Sevastopol 44.6 33.53 crh,ru,uk|Luhansk 48.26 39.29 ru,uk|Sievierodonetsk 48.95 38.49 ru,uk|Donetsk 47.98 38.14 ru,uk|Kramatorsk 48.74 37.58 ru,uk|Zaporizhzhia 47.84 35.14 ru,uk|Kherson 46.64 32.62 ru,uk
Ceuta 35.89 -5.35 ar,es|Melilla 35.29 -2.95 ar,es|Penon de Velez 35.17 -4.30 ar,es|Penon de Alhucemas 35.22 -3.90 ar,es|Chafarinas 35.18 -2.43 ar,es|Perejil 35.91 -5.42 ar,es|Gibraltar 36.13 -5.35 es|Olivenza 38.68 -7.13 es,pt
Taiwan 23.65 120.87 zh|Pinnacle Is. 25.77 123.53 ja,zh|Dokdo 37.24 131.86 ja,ko|Kunashir 44.1 145.9 ja,ru|Kunashir, north 44.4 146.25 ja,ru|Shikotan 43.8 146.75 ja,ru|Iturup 44.95 147.7 ja,ru|Iturup, north 45.4 148.6 ja,ru
Demilitarized Zone 38.27 127.52 ko|Northern Limit Line 37.67 125.69 ko|North Borneo 5.26 117.74 ms,tl|Abu Musa 25.87 55.03 ar,fa|Tiran 27.94 34.55 ar|Halayib 22.45 35.49 ar|Bir Tawil 21.86 33.67 ar|Abyei 9.74 28.41 ar
W. Sahara 25.24 -13.68 ar|W. Sahara, east of the wall 23.97 -12.63 ar|Somaliland 9.44 46.73 ar,so|Ilemi Triangle 4.79 35.18 sw|Doumera 12.72 43.15 ar|Mbane 0.81 9.38 es,fr|Mayotte -12.77 45.15 fr|Baykonur 45.98 63.38 kk,ru
Belize 16.57 -88.60 es|Sapodilla Cayes 16.11 -88.26 es|Lawa Headwaters 2.57 -54.17 fr,nl|Brazilian Island -30.19 -57.62 es,pt|Corner of Artigas -31.01 -55.95 es,pt|Southern Patagonian Ice Field -49.51 -73.31 es
Falkland Is., east -51.69 -57.86 es|Falkland Is., west -51.61 -58.74 es|Essequibo 5.12 -58.94 es|Lethem 3.38 -59.8 es,pt|Courantyne Headwaters 1.5 -57.5 nl|Guantanamo 19.9 -75.1 es
Woody Island, Paracels 16.83 112.34 vi,zh|Paracel Is. 15.78 111.2 vi,zh|Thitu, Spratlys 11.05 114.28 ms,tl,vi,zh|Spratly Is. 10.73 115.82 ms,tl,vi,zh
Rockall 57.596 -13.687 da,ga,gd,is`), []);
});

test("claimed land where nobody lives, soldiers and stations' staff aside, has none, never one side's alone", () => {
  for (const p of points(`
Scarborough Reef 15.15 117.75 -|S. Georgia -54.39 -36.61 -|S. Sandwich Is. -58.43 -26.34 -|Navassa 18.41 -75.01 -|Hans Island 80.83 -66.34 -
Chagos -6.19 71.35 -|Diego Garcia -7.30 72.40 -|Tromelin -15.89 54.52 -|Glorioso -11.56 47.30 -|Juan de Nova -17.07 42.74 -|Bassas da India -21.50 39.70 -|Europa Island -22.34 40.34 -|Matthew and Hunter -22.40 172.06 -`)) assert.deepEqual(p.got, [], p.name);
});

test('in alphabetical order, so that no side comes first', () => {
  for (let lat = -89.5; lat < 90; lat++) for (let lng = -179.5; lng < 180; lng++) assert.deepEqual(placeEditions(lat, lng), [...placeEditions(lat, lng)].sort(), `${lat} ${lng}`);
});

test('the date line, the poles, a cell at its edges, and the open sea', () => {
  assert.deepEqual(points('Chukotka, west of it 66 179.9 ru|Chukotka, on it 66 180 ru|Chukotka, on it 66 -180 ru|Chukotka, east of it 66 -179.9 ru').map((p) => p.got), [['ru'], ['ru'], ['ru'], ['ru']]);
  assert.deepEqual([placeEditions(-16.8, 179.9), placeEditions(-16.8, -179.9)], [['fj', 'hif'], ['fj', 'hif']], 'Fiji, on both sides');
  assert.deepEqual([placeEditions(90, 0), placeEditions(-90, 0), placeEditions(90, 180)], [[], [], []]);
  assert.deepEqual([placeEditions(47.999, 2), placeEditions(47.001, 2.999)], [['fr'], ['fr']]);
  assert.deepEqual([placeEditions(0, -150), placeEditions(12, 112), placeEditions(45, -35)], [[], [], []], "no one's language at sea, in the South China Sea least of all");
});
