// Enriches directory.json: full description from each insken.gov.my profile page, the business's own website
// (if the profile or description names one), and a short text summary of that website. Run: node crawl-directory.mjs
// Re-runnable: entries already crawled are skipped unless you pass --force.
import fs from 'node:fs';

const ORIGIN = 'https://www.insken.gov.my';
const FORCE = process.argv.includes('--force');
const dir = JSON.parse(fs.readFileSync('directory.json', 'utf8'));
const UA = { 'user-agent': 'Mozilla/5.0 (INSKEN directory enrichment)' };

const text = h => h.replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#8217;|&rsquo;/g, "'").replace(/&#8211;|&ndash;/g, '–').replace(/&#\d+;|&\w+;/g, ' ')
  .replace(/\s+/g, ' ').trim();
// links that are not the business's own site
const NOT_OWN = /insken\.gov\.my|forms\.gle|google\.|wa\.me|wasap\.my|whatsapp|facebook\.com\/sharer|twitter\.com\/intent|x\.com\/intent|linkedin\.com\/share|pinterest\.com\/pin|t\.me\/share|gov\.my|wordpress|gravatar|w\.org|schema\.org|youtube\.com\/embed|fonts\./i;
const SOCIAL = /facebook\.com|instagram\.com|tiktok\.com|shopee\.|lazada\.|linktr\.ee|youtube\.com|x\.com|twitter\.com/i;

async function get(url, ms = 15000) {
  const r = await fetch(url, { headers: UA, redirect: 'follow', signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`${r.status}`);
  return { html: await r.text(), url: r.url };
}

async function profile(d) {
  const { html } = await get(ORIGIN + d.path);
  // the post body sits between the date line and the "Share" block
  const body = html.match(/class="eltdf-post-text-main">([\s\S]*?)class="eltdf-post-info-bottom/i)?.[1];
  if (!body) throw new Error('post body not found');
  const about = text(body.replace(/<div\s*$/, ''));
  const links = [...body.matchAll(/href="(https?:\/\/[^"#]+)"/gi)].map(m => m[1]).filter(u => !NOT_OWN.test(u));
  // bare domains written in the description, e.g. "www.mariamkitchen.com.my"
  const written = [...about.matchAll(/\b((?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|my|net|org|biz|shop|store|co)(?:\.[a-z]{2})?(?:\/[^\s,)]*)?)/gi)].map(m => m[1])
    .filter(u => !NOT_OWN.test(u) && !/@/.test(u)).map(u => /^https?:/i.test(u) ? u : 'https://' + u);
  const all = [...new Set([...links, ...written].map(u => u.replace(/^(https?:\/\/[^/]+)/i, h => h.toLowerCase())))];
  return { about, site: all.find(u => !SOCIAL.test(u)) || null, social: all.filter(u => SOCIAL.test(u)).slice(0, 3) };
}

async function siteSummary(url) {
  const { html } = await get(url, 12000);
  const pick = re => (html.match(re)?.[1] || '').trim();
  const title = text(pick(/<title[^>]*>([\s\S]*?)<\/title>/i));
  const meta = text(pick(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)/i) || pick(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']*)/i));
  const heads = [...html.matchAll(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi)].map(m => text(m[1])).filter(t => t.length > 2 && t.length < 80);
  return [title, meta, [...new Set(heads)].slice(0, 8).join('; ')].filter(Boolean).join(' | ').slice(0, 500);
}

// small worker pool: be gentle with the government server
async function pool(items, n, fn) {
  let i = 0, done = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) { const it = items[i++]; await fn(it); if (++done % 25 === 0) console.log(`${done}/${items.length}`); }
  }));
}

const todo = dir.filter(d => FORCE || d.about === undefined);
console.log(`crawling ${todo.length} of ${dir.length} profiles`);
await pool(todo, 3, async d => {
  try { Object.assign(d, await profile(d)); } catch (e) { console.warn('profile', d.path, e.message); return; }
  if (d.site) try { d.siteText = await siteSummary(d.site); } catch (e) { d.siteText = ''; console.warn('site', d.site, e.message); }
});
fs.writeFileSync('directory.json', JSON.stringify(dir));
const n = k => dir.filter(d => d[k] && d[k].length).length;
console.log(`done: ${n('about')} full descriptions, ${n('site')} own websites (${n('siteText')} summarised), ${n('social')} with social links`);
