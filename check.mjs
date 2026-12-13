// Star Cineplex ticket monitor: Avengers: Doomsday, Bashundhara City + Centrepoint, 2D or 3D, 19-20 Dec 2026
// Sends a Telegram message when bookable shows appear. Never buys anything.
import { chromium } from 'playwright';
import fs from 'node:fs';

const MOVIE_URL = 'https://starcineplex.com/movies/avengers-doomsday';
const DATES = ['2026-12-19', '2026-12-20'];
const WANT_BRANCHES = ['Bashundhara City', 'Centrepoint'];
const WANT_2D_ONLY = false; // 2D ar 3D duto-i dekhbe
const STOP_AFTER = new Date('2026-12-20T21:00:00+06:00'); // stops checking after this
const STATE_FILE = 'state.json';

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const CHAT_ID = process.env.TELEGRAM_CHAT_ID;
const TEST_MODE = process.env.TEST_MODE === 'true';

const BRANCHES = ['Bali Arcade', 'Bangladesh Military Museum', 'Bashundhara City', 'Centrepoint',
  'Finlay Square', 'Shimanto Shambhar', 'Shimanto Tower', 'SKS Tower', 'Sony Square'];

async function telegram(text) {
  if (!TOKEN || !CHAT_ID) throw new Error('TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID secret missing');
  const r = await fetch(`https://api.telegram.org/bot${TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: CHAT_ID, text, disable_web_page_preview: true }),
  });
  if (!r.ok) throw new Error(`Telegram error ${r.status}: ${await r.text()}`);
}

function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { return { seen: [], bookingOpenNotified: false, errorNotified: false }; }
}
function saveState(s) { fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2) + '\n'); }

async function readShows(page, date) {
  await page.goto(MOVIE_URL, { waitUntil: 'networkidle', timeout: 60000 });
   try { await page.waitForSelector('main', { timeout: 30000 }); }
  catch { throw new Error('Title: ' + (await page.title()) + ' | Text: ' + (await page.locator('body').innerText().catch(() => '')).slice(0, 100)); }
  const pageText = await page.locator('main').innerText();
  const comingSoon = /closer to release/i.test(pageText);

  const input = page.locator('input[aria-label="Pick a custom date"]');
  if (await input.count() === 0) return { comingSoon, shows: [], note: 'date picker not found' };
  await input.fill(date);
  await page.waitForTimeout(3500);

  const shows = await page.evaluate((BRANCHES) => {
    const main = document.querySelector('main');
    const out = [];
    for (const b of main.querySelectorAll('button')) {
      const txt = b.innerText.replace(/\s+/g, ' ').trim();
      const tm = txt.match(/^(\d{1,2}:\d{2}\s*[AP]M)/);
      if (!tm) continue;
      let el = b.parentElement, branch = null;
      while (el && el !== main) {
        const hits = BRANCHES.filter(n => el.innerText.includes(n));
        if (hits.length === 1) { branch = hits[0]; break; }
        if (hits.length > 1) break;
        el = el.parentElement;
      }
      out.push({
        branch,
        time: tm[1],
        is2D: /FORMAT:\s*2D/i.test(txt),
        format: (txt.match(/FORMAT:\s*([0-9A-Z][\w-]*)/i) || [null, '?'])[1],
        price: (txt.match(/from\s*৳\s*[\d,]+/) || [null])[0],
        bookable: !b.disabled && /from\s*৳/.test(txt) && !/sold\s*out|booking closed|started|house\s*full/i.test(txt),
      });
    }
    return out;
  }, BRANCHES);
  return { comingSoon, shows };
}

async function main() {
  if (new Date() > STOP_AFTER && !TEST_MODE) { console.log('Past stop date, nothing to do.'); return; }
  const state = loadState();
  const browser = await chromium.launch();
  const page = await browser.newPage({ locale: 'en-US', timezoneId: 'Asia/Dhaka' });

  let comingSoon = true;
  const found = [];
  try {
    for (const date of DATES) {
      const r = await readShows(page, date);
      comingSoon = comingSoon && r.comingSoon;
      for (const s of r.shows) {
        if (!s.bookable || !WANT_BRANCHES.includes(s.branch)) continue;
        if (WANT_2D_ONLY && !s.is2D) continue;
        found.push({ date, ...s, key: `${date}|${s.branch}|${s.time}` });
      }
      console.log(date, JSON.stringify(r));
    }
  } catch (e) {
    await browser.close();
    console.error(e);
     if (!state.errorNotified || TEST_MODE) {
      await telegram(`⚠️ Doomsday monitor: site check e error hocche (${String(e.message).slice(0, 150)}). Ekbar nije check kore nin: ${MOVIE_URL}`);
      state.errorNotified = true; saveState(state);
    }
    process.exitCode = 1;
    return;
  }
  await browser.close();
  state.errorNotified = false;

  const fmt = d => (d === '2026-12-19' ? '19 Dec (Sat)' : '20 Dec (Sun)');
  const lines = found.map(s => `• ${fmt(s.date)} · ${s.branch} · ${s.time} · ${s.format} · ${s.price || ''}`);

  if (TEST_MODE) {
    await telegram(`✅ Doomsday monitor test OK.\nBooking status: ${comingSoon ? 'ekhono khole nai (coming soon)' : 'page e booking open dekhacche'}\nApnar pochonder bookable show: ${found.length ? '\n' + lines.join('\n') : 'ekhono nai'}`);
  }

  if (!comingSoon && !state.bookingOpenNotified && found.length === 0) {
    await telegram(`🎬 Star Cineplex e Avengers: Doomsday er booking page khulse, kintu Bashundhara/Centrepoint e 19-20 Dec er show ekhono dekhay nai. Nojor rakhchi.\n${MOVIE_URL}`);
    state.bookingOpenNotified = true;
  }

  const newOnes = found.filter(s => !state.seen.includes(s.key));
  if (newOnes.length) {
    const newLines = newOnes.map(s => `• ${fmt(s.date)} · ${s.branch} · ${s.time} · ${s.format} · ${s.price || ''}`);
    await telegram(`🚨 DOOMSDAY TICKET AVAILABLE!\n${newLines.join('\n')}\n\nEkhoni kinun: ${MOVIE_URL}`);
    state.seen.push(...newOnes.map(s => s.key));
    state.bookingOpenNotified = true;
  }
  saveState(state);
}

main();
