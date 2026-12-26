// Vercel runs this file for every request. On your own computer, use `npm start` instead.
import { waitUntil } from '@vercel/functions';
import { gate } from '../server/hosted.js';
import { handle } from '../server/index.js';
import { syncAll } from '../server/jobs.js';

export default async function (req, res) {
  const no = gate(req);
  if (no) {
    res.writeHead(no.status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...(no.ask && { 'www-authenticate': 'Basic realm="ApplyDirect", charset="UTF-8"' }) });
    return res.end(no.text);
  }
  waitUntil(syncAll().catch(console.error)); // only boards that are out of date are fetched
  return handle(req, res);
}
