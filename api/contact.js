// Vercel serverless function: receives the portfolio's project enquiry form
// and emails it to Bahadur through Resend. The API key lives in the
// RESEND_API_KEY environment variable on Vercel, never in this file.

const TO = 'bahaduralihashmi@gmail.com';
const FROM = 'Portfolio enquiry <portfolio@motevra.com>';
const LIMITS = { name: 100, org: 120, email: 160, country: 80, type: 80, budget: 40, timeline: 40, engagement: 40, via: 20, when: 120, tz: 60, message: 5000 };

// Best-effort rate limit per warm instance: 5 enquiries per IP per 10 minutes.
const hits = new Map();
function limited(ip) {
  const now = Date.now(), win = 10 * 60 * 1000;
  const list = (hits.get(ip) || []).filter(t => now - t < win);
  list.push(now);
  hits.set(ip, list);
  return list.length > 5;
}

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};

  // Honeypot: real visitors never fill this hidden field.
  if (body.hp) return res.status(200).json({ ok: true });

  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  if (limited(ip)) return res.status(429).json({ error: 'Too many enquiries. Please try again later or use WhatsApp.' });

  const f = {};
  for (const [k, max] of Object.entries(LIMITS)) f[k] = clean(body[k], max);
  f.nda = body.nda === true;

  if (!f.name || !f.email || !f.message) return res.status(400).json({ error: 'Please fill in your name, email and project description.' });
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/.test(f.email)) return res.status(400).json({ error: 'Please enter a valid email address.' });
  if (f.message.length < 10) return res.status(400).json({ error: 'Please describe your project in a little more detail.' });

  const key = process.env.RESEND_API_KEY;
  if (!key) return res.status(500).json({ error: 'The form is not configured yet. Please email or WhatsApp instead.' });

  const rows = [
    ['Name', f.name], ['Company', f.org], ['Email', f.email], ['Country', f.country],
    ['Project type', f.type], ['Budget (USD)', f.budget], ['Timeline', f.timeline], ['Engagement', f.engagement],
    ['Preferred reply', f.via], ['Call time', f.via === 'Video call' ? `${f.when || 'Flexible'} (${f.tz || 'time zone not given'})` : ''],
    ['NDA', f.nda ? 'Wants to sign an NDA first' : '']
  ].filter(([, v]) => v);

  const text = rows.map(([k, v]) => `${k}: ${v}`).join('\n') + `\n\nProject description:\n${f.message}\n`;
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;color:#111;max-width:620px">
<h2 style="margin:0 0 14px">New project enquiry</h2>
<table style="border-collapse:collapse;width:100%">${rows.map(([k, v]) => `<tr><td style="padding:6px 12px 6px 0;color:#666;white-space:nowrap;vertical-align:top">${esc(k)}</td><td style="padding:6px 0">${esc(v)}</td></tr>`).join('')}</table>
<h3 style="margin:20px 0 8px">Project description</h3>
<p style="white-space:pre-wrap;line-height:1.55;margin:0">${esc(f.message)}</p>
<p style="color:#888;font-size:13px;margin-top:24px">Sent from the contact form on your portfolio. Reply to this email to answer ${esc(f.name)} directly.</p></div>`;

  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: FROM,
        to: [TO],
        reply_to: f.email,
        subject: `Project enquiry: ${f.type || 'New project'} – ${f.name}${f.org ? ' (' + f.org + ')' : ''}`,
        text, html,
        tags: [{ name: 'source', value: 'portfolio' }]
      })
    });
    if (!r.ok) {
      console.error('Resend error', r.status, await r.text());
      return res.status(502).json({ error: 'The message could not be sent right now. Please email or WhatsApp instead.' });
    }
    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error('Send failed', e);
    return res.status(502).json({ error: 'The message could not be sent right now. Please email or WhatsApp instead.' });
  }
};
