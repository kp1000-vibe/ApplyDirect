process.env.PREMIUM = '1'; // these tests expect every job
import test from 'node:test';
import assert from 'node:assert/strict';
const { placeNote, placesNote, placeTest, resolve, splitPlaces, suggest } = await import('../server/places.js');
const at = (typed, location, workplace) => placeTest(typed)({ location, workplace });
test('any US city or state can be typed in the usual ways', () => {
  for (const [typed, label] of [['Raleigh', 'Raleigh, NC'], ['austin tx', 'Austin, TX'], ['Boise, Idaho', 'Boise, ID'], ['st louis', 'St. Louis, MO'], ['Saint Paul', 'St. Paul, MN'], ['Nashville', 'Nashville, TN'], ['Louisville, KY', 'Louisville, KY'], ['Portland, ME', 'Portland, ME'], ['winston-salem', 'Winston-Salem, NC'], ['Ft Worth', 'Fort Worth, TX'], ['Honolulu', 'Honolulu, HI'], ['washington dc', 'Washington, DC'], ['NYC', 'New York'], ['Washington', 'Washington, DC'], ['D.C.', 'Washington, DC'], ['Washington state', 'Washington'], ['la', 'Los Angeles'], ['new york, ny', 'New York'], ['Texas', 'Texas'], ['tx', 'Texas'], ['Bay Area', 'Bay Area'], ['Salt Lake City, UT, USA', 'Salt Lake City, UT']]) assert.equal(resolve(typed).label, label, typed);
});
test('small typos are fixed, and other text is left alone', () => {
  assert.equal(resolve('Raliegh').label, 'Raleigh, NC'); assert.equal(resolve('Pittsburg, PA').label, 'Pittsburgh, PA'); assert.equal(resolve('bay aera').label, 'Bay Area');
  for (const t of ['London', 'Toronto', 'Dublin', 'Zzqwxy']) assert.equal(resolve(t).kind, 'text', t); assert.equal(resolve('Dublin, OH').label, 'Dublin, OH'); assert.equal(resolve('Toronto, Canada').kind, 'text');
});
test('jobs match by city and state, including nearby towns', () => {
  for (const [p, l] of [['Raleigh', 'Raleigh, NC'], ['Raleigh', 'Remote United States • Raleigh Office • San Francisco HQ'], ['Raleigh', 'Durham, North Carolina'], ['Raleigh', 'Cary, NC, United States'], ['Bellevue, WA', 'US-WA-Bellevue • US-IL-Chicago'], ['St Louis', 'Saint Louis, MO'], ['Portland', 'Portland or Seattle'], ['Dallas', 'Plano, TX'], ['Texas', 'Austin, TX; Denver, CO'], ['Texas', 'Remote - Texas'], ['Philadelphia', 'Camden, NJ'], ['Columbus', 'Columbus, Ohio']]) assert.ok(at(p, l), `${p} / ${l}`);
  for (const [p, l] of [['Portland', 'Portland, ME'], ['Portland, ME', 'Portland, OR'], ['Raleigh', 'Durham, UK'], ['Birmingham', 'Birmingham, UK'], ['Dublin, OH', 'Dublin, Ireland'], ['Dallas', 'Houston, TX'], ['Virginia', 'Charleston, West Virginia'], ['Washington state', 'Washington, DC'], ['Georgia', 'Tbilisi'], ['Raleigh', null]]) assert.ok(!at(p, l), `${p} / ${l}`);
});
test('the page says how a location was read', () => {
  assert.equal(placeNote('Raleigh, NC'), 'Showing jobs within 25 miles of Raleigh, NC.'); assert.match(placeNote('Portland'), /Portland, OR\. For another Portland/); assert.match(placeNote('Springfield'), /Several states.*Springfield, MO/); assert.equal(placeNote('Bay Area'), null); assert.equal(placeNote(''), null);
});
test('cities are suggested while typing, best known first', () => {
  for (const [q, want] of [['balt', 'Baltimore, MD'], ['frem', 'Fremont, CA'], ['Fremont', 'Fremont, CA'], ['new y', 'New York, NY'], ['san f', 'San Francisco, CA'], ['nyc', 'New York, NY'], ['sf', 'San Francisco, CA'], ['dc', 'Washington, DC'], ['st lou', 'St. Louis, MO'], ['portland, m', 'Portland, ME'], ['fremont ne', 'Fremont, NE'], ['tex', 'Texas'], ['rem', 'Remote (US)'], ['bay', 'Bay Area'], ['baltimroe', 'Baltimore, MD'], ['hono', 'Honolulu, HI']]) assert.equal(suggest(q)[0], want, q);
  assert.equal(suggest('new york')[1], 'New York state'); assert.equal(resolve('New York state').kind, 'state'); assert.equal(suggest('washington')[1], 'Washington state'); assert.equal(suggest('washington s').length, 1);
  assert.deepEqual(suggest(''), []); assert.deepEqual(suggest('zzqwxy'), []); assert.ok(suggest('s').length === 6); assert.ok(suggest('fremont').includes('Fremont, NE'));
  for (const q of ['balt', 'frem', 'san', 'tex', 'rem']) for (const s of suggest(q)) assert.notEqual(resolve(s).kind, 'text', s);
});
test('several locations can be searched together', () => {
  assert.deepEqual(splitPlaces(' Baltimore, MD ; fremont, ca;Baltimore, md;; '), ['Baltimore, md', 'fremont, ca']); assert.equal(splitPlaces('a;b;c;d;e;f;g').length, 5);
  assert.equal(placesNote(['Baltimore, MD', 'Texas']), 'Showing jobs in Baltimore, MD or Texas, including places within 25 miles of each city.');
  assert.match(placesNote(['Baltimore', 'Springfield', 'Zzqwxy']), /Springfield; or Zzqwxy.*Several states have a Springfield.*"Zzqwxy" is not/); assert.equal(placesNote([]), null);
});
test('grades treat nearby towns and spelled-out states as inside the chosen location', async () => {
  const { score } = await import('../server/score.js'), { DEFAULT_WEIGHTS } = await import('../server/score.js'), { ruleProfile, emptyPrefs } = await import('../server/profile.js');
  const p = { ...ruleProfile('Jane Doe\nProduct Manager\nAcme\n2016 - Present\nSQL'), prefs: { ...emptyPrefs(), locations: ['Baltimore, MD', 'Fremont, CA'] } }, of = location => score(p, { title: 'Product Manager', company: 'A', location, description: '', family: 'Product Management', level: 'Mid' }, DEFAULT_WEIGHTS).factors.location;
  assert.equal(of('Baltimore, Maryland').score, of('Baltimore, MD').score); assert.equal(of('Newark, CA').score, of('Fremont, CA').score); assert.ok(of('Dallas, TX').score < of('Fremont, CA').score);
});
