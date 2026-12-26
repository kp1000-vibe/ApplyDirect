process.env.WARMPATH_DB = ':memory:'; process.env.PREMIUM = '1';
import test from 'node:test';
import assert from 'node:assert/strict';
const { levelsFor, titlesFor, family, level } = await import('../server/text.js'), { run, now } = await import('../server/db.js'), J = await import('../server/jobs.js');
const pm = years => ({ family: 'Product Management', years });

test('years of experience decide which other levels are included', () => {
  assert.deepEqual(levelsFor('head of product', pm(15)), ['Senior', 'Staff', 'Principal', 'Director']);
  assert.deepEqual(levelsFor('Head of Product', pm(9)), ['Senior', 'Staff', 'Principal']); assert.deepEqual(levelsFor('Staff PM', pm(9)), ['Senior', 'Principal']);
  assert.deepEqual(levelsFor('Director of Product', pm(5)), ['Senior', 'Staff']); assert.deepEqual(levelsFor('Senior Product Manager', pm(3)), ['Mid']);
  for (const [q, who] of [['Head of Product', null], ['Head of Product', pm(0)], ['Product Manager', pm(15)], ['Chief of Staff', { family: null, years: 9 }]]) assert.deepEqual(levelsFor(q, who), [], q);
  assert.deepEqual(titlesFor('Head of Product', pm(15)), ['Senior Product Manager', 'Staff Product Manager', 'Principal Product Manager', 'Director of Product Management']);
});
test('Head of Product finds Senior, Staff and Principal roles, exact titles first', () => {
  for (const [id, t] of [['a', 'Senior Product Manager'], ['b', 'Staff Product Manager, Ads'], ['c', 'Principal Product Manager'], ['d', 'Head of Product'], ['e', 'Associate Product Manager'], ['f', 'Staff Software Engineer'], ['g', 'Senior Product Marketing Manager'], ['h', 'Product Manager']])
    run("INSERT INTO jobs VALUES(?,'lever:t','lever',?,'t',?,?,?,'Austin, TX',NULL,'Full-time',NULL,?,?,'x','verified',?)", id, `Co ${id}`, t, family(t), level(t), now(), `https://jobs.lever.co/t/${id}`, now());
  const ids = who => J.find({ titles: ['head of product'], who }).map(j => j.id);
  assert.equal(ids(pm(15))[0], 'd'); assert.deepEqual(ids(pm(15)).sort(), ['a', 'b', 'c', 'd']); assert.deepEqual(ids(null), ['d']);
  assert.deepEqual(J.find({ titles: ['head of product'], levels: ['Staff'], who: pm(15) }).map(j => j.id), ['b']);
});
test('other fields widen the same way', () => {
  const swe = { family: 'Software Engineering', years: 9, total: 11 }, job = (t, q, who) => J.titleFit(t, family(t), level(t), q, false, levelsFor(q, who));
  assert.deepEqual(levelsFor('Principal SWE', swe), ['Senior', 'Staff']); assert.deepEqual(levelsFor('Senior Data Scientist', { ...swe, total: 13 }), ['Staff', 'Principal', 'Director']);
  assert.ok(job('Senior Software Engineer, Payments', 'Staff SWE', swe)); assert.ok(job('Principal Engineer', 'Staff Software Engineer', swe)); assert.ok(!job('Junior Software Engineer', 'Staff SWE', swe)); assert.ok(!job('Senior Data Scientist', 'Staff SWE', swe));
  for (const t of ['Staff Software Engineer', 'Principal Engineer', 'Senior Engineering Manager']) assert.ok(job(t, 'Head of Engineering', swe), t);
  assert.ok(!job('Senior Software Engineer', 'Head of Engineering', swe)); assert.ok(!job('Staff Software Engineer', 'Senior Engineering Manager', swe));
  assert.deepEqual(titlesFor('Head of Engineering', swe), ['Senior Engineering Manager', 'Staff Software Engineer', 'Principal Software Engineer']);
});
