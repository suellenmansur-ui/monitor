/* Ponte do Telegram entre a Suellen e o Claude que roda no computador dela.
   O token do bot nunca sai daqui.

   POST {acao:'chave'}  com a senha do painel -> cria a chave do leitor local
                                                 (mostrada uma vez só)
   GET                  com x-chave           -> mensagens novas DO CHAT DELA
   POST {texto}         com x-chave           -> manda mensagem no chat dela  */
const crypto = require('crypto');
const { getJSON, setJSON, json, corpo, senhaOk } = require('./_lib');
const { K } = require('./_motor');

const CHAVE = 'mon:tg:chave';   // hash da chave do leitor local
const OFF = 'mon:tg:offset';     // última mensagem já entregue

const hash = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

async function chaveOk(req) {
  const dada = String(req.headers['x-chave'] || '');
  if (dada.length < 20) return false;
  const guardada = await getJSON(CHAVE, null);
  if (!guardada) return false;
  const a = Buffer.from(hash(dada)), b = Buffer.from(String(guardada));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function bot(cfg, metodo, dados) {
  const r = await fetch('https://api.telegram.org/bot' + cfg.token + '/' + metodo, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(dados || {}),
  });
  return r.json();
}

module.exports = async (req, res) => {
  const b = req.method === 'POST' ? await corpo(req) : {};

  if (b.acao === 'chave') {
    if (!senhaOk(req)) return json(res, 401, { erro: 'senha' });
    const nova = crypto.randomBytes(24).toString('hex');
    await setJSON(CHAVE, hash(nova));
    return json(res, 200, { ok: true, chave: nova });
  }

  if (!(await chaveOk(req))) return json(res, 401, { erro: 'chave' });
  const cfg = await getJSON(K.tg, null);
  if (!cfg || !cfg.token || !cfg.chat) return json(res, 400, { erro: 'telegram não configurado' });

  if (req.method === 'GET') {
    const offset = Number(await getJSON(OFF, 0)) || 0;
    const r = await bot(cfg, 'getUpdates', { offset: offset ? offset + 1 : undefined, timeout: 0, allowed_updates: ['message'] });
    if (!r.ok) return json(res, 502, { erro: 'telegram', detalhe: String(r.description || '').slice(0, 200) });
    let ultimo = offset;
    const msgs = [];
    for (const u of r.result || []) {
      ultimo = Math.max(ultimo, u.update_id);
      const m = u.message;
      /* só o chat dela: mensagem de qualquer outra pessoa é jogada fora */
      if (!m || String(m.chat && m.chat.id) !== String(cfg.chat) || !m.text) continue;
      msgs.push({ id: m.message_id, quando: m.date * 1000, texto: m.text.slice(0, 2000) });
    }
    if (ultimo !== offset) await setJSON(OFF, ultimo);
    return json(res, 200, { ok: true, mensagens: msgs });
  }

  if (req.method === 'POST') {
    const texto = String(b.texto || '').slice(0, 3900);
    if (!texto.trim()) return json(res, 400, { erro: 'texto' });
    const r = await bot(cfg, 'sendMessage', { chat_id: cfg.chat, text: texto, disable_web_page_preview: true });
    if (!r.ok) return json(res, 502, { erro: 'telegram', detalhe: String(r.description || '').slice(0, 200) });
    return json(res, 200, { ok: true });
  }

  return json(res, 405, { erro: 'metodo' });
};
