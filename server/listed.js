// Companies on Nasdaq, NYSE and NYSE American, without penny stocks (under $5 a share). listed.json is rebuilt by update-listed.js.
import { readFileSync } from 'node:fs';
import { isSp500, SP500_NAMES } from './sp500.js';

const { names: NAMES, asOf } = JSON.parse(readFileSync(new URL('./listed.json', import.meta.url), 'utf8'));
export const LISTED_AS_OF = asOf;
// Brands whose stock market name differs. Each counts only while its listed name is in the list, so the price rule still applies.
const BRANDS = { 'Palantir Technologies': 'Palantir', 'Robinhood Markets': 'Robinhood', 'Affirm Holdings': 'Affirm', 'SoFi Technologies': 'SoFi', 'Coinbase Global': 'Coinbase', 'Maplebear': 'Instacart', 'Chime Financial': 'Chime', 'Zoom Communications': 'Zoom', 'Unity Software': 'Unity Technologies', 'Rivian Automotive': 'Rivian', 'Lucid Group': 'Lucid Motors', 'Arm Holdings': 'Arm', 'Spotify Technology': 'Spotify', 'Uber Technologies': 'Uber', 'Snap': 'Snapchat', 'Circle Internet Group': 'Circle', 'Tempus AI': 'Tempus', 'Marqeta': 'Marqeta', 'Bill Holdings': 'BILL', 'Bill.com Holdings': 'BILL', 'Toast': 'Toast', 'Nu Holdings': 'Nubank', 'MercadoLibre': 'Mercado Libre', 'Sea': 'Shopee', 'Alibaba Group Holding': 'Alibaba|Alibaba Group', 'Toyota Motor': 'Toyota', 'Sony Group': 'Sony', 'Novo Nordisk A/S': 'Novo Nordisk', 'Taiwan Semiconductor Manufacturing Company': 'TSMC', 'Shift4 Payments': 'Shift4', 'Remitly Global': 'Remitly', 'Dave': 'Dave', 'SharkNinja': 'SharkNinja', 'Birkenstock Holding': 'Birkenstock', 'On Holding': 'On Running', 'Ferrari': 'Ferrari', 'Hims & Hers Health': 'Hims & Hers', 'Oscar Health': 'Oscar', 'Clover Health Investments': 'Clover Health', 'Doximity': 'Doximity', 'Lemonade': 'Lemonade', 'Root': 'Root Insurance', 'Upstart Holdings': 'Upstart', 'Opendoor Technologies': 'Opendoor', 'Compass': 'Compass Real Estate', 'Zillow Group': 'Zillow', 'Redfin': 'Redfin', 'CoreWeave': 'CoreWeave', 'Nebius Group': 'Nebius', 'Dynatrace': 'Dynatrace', 'JFrog': 'JFrog', 'SentinelOne': 'SentinelOne', 'Confluent': 'Confluent', 'UiPath': 'UiPath', 'C3.ai': 'C3 AI', 'SoundHound AI': 'SoundHound', 'Rocket Lab': 'Rocket Lab USA', 'Rocket Companies': 'Rocket Mortgage', 'Flutter Entertainment': 'FanDuel|Flutter', 'Liberty Media': 'Formula 1', 'Rush Street Interactive': 'BetRivers', 'Navan': 'Navan', 'Netskope': 'Netskope', 'StubHub Holdings': 'StubHub', 'Klarna Group': 'Klarna', 'Hinge Health': 'Hinge Health', 'Omada Health': 'Omada Health', 'Grab Holdings': 'Grab', 'Wix.com': 'Wix', 'monday.com': 'monday.com', 'Check Point Software Technologies': 'Check Point Software', 'Telefonaktiebolaget LM Ericsson': 'Ericsson', 'Logitech International': 'Logitech', 'Mobileye Global': 'Mobileye', 'Aurora Innovation': 'Aurora' };

export const light = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\(.*?\)/g, ' ').replace(/&/g, ' and ').replace(/['’.]/g, '').replace(/[^a-z0-9]+/g, ' ').trim().replace(/^the /, '').replace(/( (inc|incorporated|corp|corporation|co|company|plc|ltd|limited|llc|lp|nv|sa|se|ag|pbc))+$/, '').replace(/ and$/, '');
const short = s => light(s).replace(/ (companies|group|holdings?|international|technolog(y|ies)|software|platforms|automotive|global)$/, '');
const full = new Set(NAMES.map(light)), brands = Object.entries(BRANDS).filter(([k]) => full.has(light(k))).flatMap(([, v]) => v.split('|'));
// A shortened name must keep two words. One-word leftovers such as "Sierra" or "Mercury" are also names of private companies.
const VAGUE = new Set(['public', 'principal', 'southern', 'citizens', 'chase', 'progress', 'compass', 'root', 'sea', 'on']);
const KEYS = new Set([...NAMES.flatMap(n => [light(n), short(n)].filter((k, i) => k && !VAGUE.has(k) && (!i || k.includes(' ')))), ...brands.map(light)]);
const known = new Map();
export function isListed(company) {
  const c = company ?? ''; if (!known.has(c)) known.set(c, !!c && (KEYS.has(light(c)) || isSp500(c)));
  return known.get(c);
}
/** Spellings to ask a job service for. It matches whole names, ignoring case. */
export const LISTED_NAMES = [...new Map([...SP500_NAMES, ...NAMES.map(n => n.replace(/(,? (Inc|Incorporated|Corporation|Corp|Company|Co|plc|Ltd|Limited|LLC|L\.P|LP|N\.V|S\.A|SE|AG|PBC)\.?)+$/i, '')), ...brands].filter(n => !VAGUE.has(n.toLowerCase())).map(n => [n.toLowerCase(), n])).values()];
