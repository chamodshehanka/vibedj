// The page the audience opens on their phones, from the QR code on the stage screen.
// It can only read the poll, vote and send emoji reactions.
import { applyCss, current } from './themes';
import type { CrowdPoll } from './stage-feed';

const T = current(); applyCss(T);
const $ = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E;
if (T.event?.title) $('title').textContent = T.event.title;
if (T.logo) { const l = $<HTMLImageElement>('logo'); l.src = T.logo; l.hidden = false; }
const note = (t: string) => { $('note').textContent = t; };

let poll: CrowdPoll | null = null, emojis: string[] = [], ends = 0;
async function call<R>(path: string, body?: unknown): Promise<R> {
  const r = await fetch(path, body === undefined ? { cache: 'no-store' } : { method: 'POST', headers: { 'content-type': 'application/json', 'x-vibedj-crowd': '1' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as { error?: string }).error || 'Try again');
  return j as R;
}

function draw() {
  const box = $('opts'), p = poll;
  if (!p || !p.labels.length) { $('ph').textContent = 'No vote right now'; $('pt').textContent = 'When the DJ opens a vote, the choices appear here.'; box.textContent = ''; return; }
  const total = p.counts.reduce((a, b) => a + b, 0), left = Math.max(0, Math.ceil((ends - Date.now()) / 1000));
  $('ph').textContent = p.running ? 'What should the DJ do next?' : p.winner >= 0 ? 'The crowd picked ' + p.labels[p.winner] : 'Vote closed';
  $('pt').textContent = p.running ? left + ' seconds left. ' + (p.voted >= 0 ? 'Tap another to change your vote.' : 'Tap one.') : total + (total === 1 ? ' vote' : ' votes') + '. Watch the big screen.';
  if (box.children.length !== p.labels.length || box.dataset.id !== String(p.id)) {
    box.textContent = ''; box.dataset.id = String(p.id);
    p.labels.forEach((l, i) => {
      const b = document.createElement('button'); b.className = 'opt'; b.style.setProperty('--c', T.palette[i % T.palette.length]);
      const bar = document.createElement('i'); bar.className = 'bar';
      const a = document.createElement('span'); a.textContent = l; const n = document.createElement('span'); n.className = 'n';
      b.append(bar, a, n); b.onclick = () => void vote(i); box.append(b);
    });
  }
  [...box.children].forEach((el, i) => {
    const b = el as HTMLButtonElement, c = p.counts[i] || 0;
    b.disabled = !p.running; b.classList.toggle('mine', p.voted === i);
    b.setAttribute('aria-pressed', String(p.voted === i));
    (b.querySelector('.bar') as HTMLElement).style.width = (total ? (c / total) * 100 : 0) + '%';
    (b.querySelector('.n') as HTMLElement).textContent = total ? Math.round((c / total) * 100) + '%' : '';
  });
}
function take(p: CrowdPoll) { poll = p; ends = Date.now() + p.endsIn * 1000; draw(); }

async function vote(i: number) {
  if (!poll || !poll.running) return;
  try { take(await call<CrowdPoll>('/api/crowd/vote', { id: poll.id, choice: i })); note('Voted for ' + poll!.labels[i] + '.'); navigator.vibrate?.(20); }
  catch (e) { note((e as Error).message); void refresh(); }
}
async function react(i: number, b: HTMLButtonElement) {
  b.animate?.([{ transform: 'scale(1.25)' }, { transform: 'scale(1)' }], { duration: 250 });
  try { await call('/api/crowd/react', { emoji: i }); note('Sent ' + emojis[i] + ' to the big screen.'); navigator.vibrate?.(10); }
  catch (e) { note((e as Error).message === 'slow down' ? 'One at a time, try again in a moment.' : (e as Error).message); }
}
async function refresh() {
  try {
    const r = await call<{ poll: CrowdPoll; emojis: string[] }>('/api/crowd/state');
    if (!emojis.length) {
      emojis = r.emojis; const box = $('react');
      emojis.forEach((e, i) => { const b = document.createElement('button'); b.textContent = e; b.setAttribute('aria-label', 'Send ' + e); b.onclick = () => void react(i, b); box.append(b); });
    }
    take(r.poll);
  } catch { note('Lost the connection. Check you are on the same Wi-Fi as the DJ.'); }
}
void refresh(); setInterval(refresh, 2500); setInterval(draw, 1000);
