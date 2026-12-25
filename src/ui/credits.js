/**
 * Settings → About's credits: each data source annai contacts, what it is used
 * for, the hosts it is reached at, and the attribution its licence or policy asks for. Plain data:
 * test/unit/credits.test.js checks that every host annai's code names is credited here, or says why
 * it isn't a source, so a new source can't ship without its credit.
 * @typedef {{ href: string, text: string }} Link  text: shown as the link where the credit says it, else after it
 * @typedef {{ name: string, hosts: string[], use: string, credit: string, links: Link[] }} Source
 * use is in the screens' words; a credit and its links stay English, as asked. A host `*.domain` is any of that domain's (a Wikipedia edition's).
 */
import { t } from '../core/l10n.js';

const CC_BY_SA = /* en */ { href: 'https://creativecommons.org/licenses/by-sa/4.0/', text: 'CC BY-SA 4.0' };

/** @type {Source[]} */
export const SOURCES = [
  {
    name: 'OpenStreetMap',
    hosts: ['overpass-api.de', 'z.overpass-api.de', 'lz4.overpass-api.de', 'maps.mail.ru'],
    use: t`Places nearby and along the itinerary, for Shiori's nearby tool and the offline pack, found through Overpass at overpass-api.de, and at maps.mail.ru, run by VK, while Settings → Tools has it on.`,
    credit: /* en */ 'Map data © OpenStreetMap contributors, under the Open Database License.',
    links: /* en */ [{ href: 'https://www.openstreetmap.org/copyright', text: 'OpenStreetMap contributors' }],
  },
  {
    name: 'Nominatim',
    hosts: ['nominatim.openstreetmap.org'],
    use: t`Finds a place by name, and names the place at a point, for Shiori's geocode and reverse tools, and as free search's last resort looks for a place's own website. annai asks it once a second at most, as its usage policy asks.`,
    credit: /* en */ "Data © OpenStreetMap contributors, used under Nominatim's usage policy.",
    links: /* en */ [{ href: 'https://operations.osmfoundation.org/policies/nominatim/', text: 'usage policy' }],
  },
  {
    name: 'Wikipedia',
    hosts: ['*.wikipedia.org'],
    use: t`Articles about places nearby, and their summaries in the offline pack, from the editions in the languages you speak, in English and in those spoken there. Each article Shiori reads comes with its address. Free search's last resort, when nothing else answers, sends it the words searched.`,
    credit: /* en */ "Text by Wikipedia's contributors, under CC BY-SA 4.0.",
    links: /* en */ [{ href: 'https://www.wikipedia.org/', text: 'Wikipedia' }, CC_BY_SA],
  },
  {
    name: 'Wikidata',
    hosts: ['www.wikidata.org'],
    use: t`Which editions of Wikipedia have each article about a place nearby, and its title there, so Shiori's nearby tool and the offline pack bring it in each of your languages and in those spoken there. It is sent Wikidata item ids, never your location.`,
    credit: /* en */ 'Data from Wikidata, under CC0.',
    links: /* en */ [{ href: 'https://www.wikidata.org/', text: 'Wikidata' }, { href: 'https://creativecommons.org/publicdomain/zero/1.0/', text: 'CC0' }],
  },
  {
    name: 'Wikivoyage',
    hosts: ['*.wikivoyage.org'],
    use: t`Travel guides, from English Wikivoyage and from its editions in the languages you speak, for Shiori's guide tool and the offline pack, and where free search falls back to.`,
    credit: /* en */ "Text by Wikivoyage's contributors, under CC BY-SA 4.0.",
    links: /* en */ [{ href: 'https://en.wikivoyage.org/', text: 'Wikivoyage' }, CC_BY_SA],
  },
  {
    name: 'Open-Meteo',
    hosts: ['api.open-meteo.com'],
    use: t`Weather forecasts, for Shiori's weather tool. Sunrise and sunset in the forecast are Open-Meteo's too; the Itinerary's golden hour, and the sun's times when Open-Meteo doesn't answer, are worked out on the phone.`,
    credit: /* en */ 'Weather data by Open-Meteo.com, under CC BY 4.0.',
    links: /* en */ [{ href: 'https://open-meteo.com/', text: 'Weather data by Open-Meteo.com' }, { href: 'https://creativecommons.org/licenses/by/4.0/', text: 'CC BY 4.0' }],
  },
  {
    name: 'Exa',
    hosts: ['mcp.exa.ai'],
    use: t`Free web search for web_search, and a reader of pages other readers can't read for fetch, while ticked in Settings → Tools. Only the words searched, or the page's address, are sent.`,
    credit: /* en */ 'Search by Exa, at exa.ai.',
    links: /* en */ [{ href: 'https://exa.ai/', text: 'exa.ai' }],
  },
  {
    name: 'Parallel',
    hosts: ['search.parallel.ai'],
    use: t`Free web search for web_search, while ticked in Settings → Tools. Only the words searched, and a random id for each conversation, are sent.`,
    credit: /* en */ 'Search by Parallel, at parallel.ai.',
    links: /* en */ [{ href: 'https://parallel.ai/', text: 'parallel.ai' }],
  },
  {
    name: 'Firecrawl',
    hosts: ['mcp.firecrawl.dev'],
    use: t`Free web search for web_search, while ticked in Settings → Tools. Only the words searched are sent.`,
    credit: /* en */ 'Search by Firecrawl, at firecrawl.dev.',
    links: /* en */ [{ href: 'https://www.firecrawl.dev/', text: 'firecrawl.dev' }],
  },
  {
    name: 'Tavily',
    hosts: ['api.tavily.com'],
    use: t`Web search for web_search, with your key, once the Tavily Search plugin is installed.`,
    credit: /* en */ 'Search by Tavily, at tavily.com.',
    links: /* en */ [{ href: 'https://tavily.com/', text: 'tavily.com' }, { href: 'https://app.tavily.com/', text: 'app.tavily.com' }],
  },
  {
    name: 'Serper',
    hosts: ['google.serper.dev'],
    use: t`Web search for web_search, with your key, once the Serper Search plugin is installed.`,
    credit: /* en */ 'Search by Serper, at serper.dev.',
    links: /* en */ [{ href: 'https://serper.dev/', text: 'serper.dev' }],
  },
  {
    name: 'Jina Reader and Jina Search',
    hosts: ['r.jina.ai', 's.jina.ai'],
    use: t`Read pages that don't let web apps read them, and search the web, for Shiori's fetch and web_search tools, as Settings → Tools chooses.`,
    credit: /* en */ 'A service of Jina AI, at jina.ai.',
    links: /* en */ [{ href: 'https://jina.ai/', text: 'jina.ai' }],
  },
];

/**
 * The fonts annai ships (assets/fonts/), each under the SIL Open Font License 1.1, whose text is
 * shipped beside them in OFL.txt. copyright: the font's line in OFL.txt, as written there.
 * @type {{ name: string, file: string, copyright: string }[]}
 */
export const FONTS = [
  { name: 'Zen Maru Gothic', file: 'zen-maru-gothic', copyright: /* en */ 'Copyright 2021 The Zen Maru Gothic Project Authors' },
  { name: 'Zen Kaku Gothic New', file: 'zen-kaku-gothic-new', copyright: /* en */ 'Copyright 2022 The Zen Kaku Gothic Project Authors' },
  { name: 'IBM Plex Mono', file: 'ibm-plex-mono', copyright: /* en */ 'Copyright © 2017 IBM Corp. with Reserved Font Name "Plex"' },
];

/** Shiori's art (assets/shiori.svg, the app icons). */
export const ART = t`Shiori's art: designed for annai with AI image generation, then traced into vector art.`;
