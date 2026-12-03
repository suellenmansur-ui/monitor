/* Monitor — biblioteca comum.
   Guarda tudo no Upstash Redis (o mesmo que o Radar usa, com outro prefixo).
   Nenhuma chave sai daqui pro navegador. */

/* Aceita os dois nomes: os que a integracao Upstash/KV da Vercel cria sozinha
   (KV_REST_API_URL / KV_REST_API_TOKEN, que e o que o Radar usa) e os nomes
   avulsos do painel da Upstash. Assim basta conectar o banco no projeto. */
const U = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
const T = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';

async function redis(comando) {
  if (!U || !T) throw new Error('Banco nao conectado: falta KV_REST_API_URL / KV_REST_API_TOKEN (conecte o Upstash no projeto, em Storage)');
  const r = await fetch(U, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + T, 'Content-Type': 'application/json' },
    body: JSON.stringify(comando),
  });
  if (!r.ok) throw new Error('redis ' + r.status + ' ' + (await r.text()).slice(0, 150));
  const j = await r.json();
  return j.result;
}

async function getJSON(chave, padrao) {
  try {
    const v = await redis(['GET', chave]);
    if (v == null) return padrao;
    return typeof v === 'string' ? JSON.parse(v) : v;
  } catch (e) { return padrao; }
}
async function setJSON(chave, valor) {
  return redis(['SET', chave, JSON.stringify(valor)]);
}

function json(res, code, obj) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(obj));
}

async function corpo(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  let s = '';
  for await (const p of req) s += p;
  try { return JSON.parse(s || '{}'); } catch (e) { return {}; }
}

/* A senha é opcional. Sem SENHA no ambiente, o painel abre pra qualquer um
   que tenha o link — então defina uma. */
function senhaOk(req) {
  const s = process.env.SENHA || '';
  if (!s) return true;
  const dada = req.headers['x-senha'] || '';
  return String(dada) === s;
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

/* Uma busca que nunca trava a função: tem relógio próprio. */
async function pega(url, opt) {
  opt = opt || {};
  const ms = opt.ms || 15000;
  const ac = new AbortController();
  const t = setTimeout(() => { try { ac.abort(); } catch (e) {} }, ms);
  const t0 = Date.now();
  try {
    const r = await fetch(url, {
      redirect: 'follow',
      signal: ac.signal,
      headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,*/*', 'Accept-Language': 'en-US,en;q=0.9' },
    });
    const txt = opt.corpo === false ? '' : (await r.text().catch(() => ''));
    return { ok: r.ok, status: r.status, txt, final: r.url || url, ms: Date.now() - t0, bytes: txt.length };
  } catch (e) {
    const codigo = String((e && e.cause && e.cause.code) || '');
    /* domínio que não existe mais (NXDOMAIN) ou site sem certificado
       (o navegador também mostra erro) = link morto de verdade */
    const semDominio = codigo === 'ENOTFOUND';
    const semSsl = /^(ERR_SSL|ERR_TLS|CERT_|UNABLE_TO_VERIFY|DEPTH_ZERO|SELF_SIGNED)/.test(codigo);
    return { ok: false, status: 0, txt: '', final: url, ms: Date.now() - t0, bytes: 0, semDominio: semDominio || semSsl, erro: semDominio ? 'o domínio não existe mais' : semSsl ? 'o site do produtor não abre (erro de segurança/SSL)' : String((e && e.name === 'AbortError') ? 'demorou demais' : (e && e.message) || e).slice(0, 90) };
  } finally { clearTimeout(t); }
}

function espera(ms) { return new Promise((ok) => setTimeout(ok, ms)); }

function host(u) { try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch (e) { return ''; } }
function limpaDominio(d) {
  let s = String(d || '').trim().toLowerCase();
  s = s.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '').replace(/\s/g, '');
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(s) ? s : '';
}

/* Hosts que NUNCA são link de afiliado: redes sociais, CDNs, fontes, analytics.
   Se um link aponta pra cá, ele não entra na conta de "link de saída". */
const NEUTROS = /(^|\.)(google|googletagmanager|google-analytics|gstatic|googleapis|doubleclick|facebook|fb|instagram|twitter|x|t|linkedin|pinterest|youtube|youtu|tiktok|whatsapp|wa|telegram|cloudflare|jsdelivr|unpkg|cdnjs|bootstrapcdn|fontawesome|gravatar|wp|wordpress|w3|schema|paypal|stripe|trustpilot|bbb|archive|wikipedia)\.(com|net|org|io|be|me|br|co)$/i;

/* Hosts que sao CITACAO, nao link de afiliado. As paginas dela terminam com
   uma secao Sources, com link pra estudo. Esses sites ainda por cima respondem
   403 pra robo — era isso que fazia o Monitor gritar "link de afiliado
   quebrado" numa pagina que estava perfeita. */
const CITACAO = /(^|\.)(nih|ncbi|nlm|who|wiley|onlinelibrary|sciencedirect|elsevier|springer|nature|frontiersin|tandfonline|jamanetwork|bmj|cochrane|researchgate|academia|doi|semanticscholar|plos|mdpi|pubmed|ieee|ieeexplore|books|scholar|jstor|mayoclinic|clevelandclinic|healthline|webmd|medicalnewstoday|examine|gimitec)\.[a-z.]+$/i;

/* Cara de link de afiliado: o dominio das redes que ela roda, ou os parametros
   que toda rede poe na URL. */
const REDE = /(^|\.)(buygoods|maxweb|mweb[a-z]{2,}|digistore24|checkout-ds24|clickbank|treejammer|primesavingslink|diginear|hotmart|monetizze)\.[a-z.]+$/i;
const PARAM = /[?&](aff_id|affid|affiliate_id|affiliate_slug|aff|a_aid|hop|subid|sub1|cid|clickid|_ef_transaction_id|oid)=/i;

/* Tira do HTML os links que saem do proprio dominio e fica so com os que tem
   cara de link de afiliado. O desempate e simples e vale pra qualquer rede:
   o botao de comprar aparece 5, 10 vezes na pagina; uma citacao aparece uma
   vez so. Antes isto pegava os 4 primeiros hosts e testava os 2 primeiros —
   e o segundo quase sempre era uma citacao da secao Sources. */
function linksDeSaida(html, dominioDaPagina) {
  const porHost = new Map();
  const re = /<a\b[^>]*href\s*=\s*["']([^"']+)["']/gi;
  let m;
  while ((m = re.exec(html))) {
    const bruto = m[1].trim();
    if (!/^https?:\/\//i.test(bruto)) continue;
    const h = host(bruto);
    if (!h || h === dominioDaPagina || h.endsWith('.' + dominioDaPagina)) continue;
    if (NEUTROS.test(h) || CITACAO.test(h)) continue;
    const ja = porHost.get(h);
    if (ja) ja.n++;
    else porHost.set(h, { url: bruto, n: 1, marca: REDE.test(h) || PARAM.test(bruto) });
  }
  const bons = [...porHost.values()]
    .filter((x) => x.marca || x.n >= 2)
    .sort((a, b) => (b.marca ? 1 : 0) - (a.marca ? 1 : 0) || b.n - a.n);
  if (bons.length) return bons.slice(0, 3).map((x) => x.url);
  /* nenhum com cara de afiliado: fica com o que mais se repete, pra regra do
     "a pagina perdeu o link" continuar funcionando */
  return [...porHost.values()].sort((a, b) => b.n - a.n).slice(0, 1).map((x) => x.url);
}

/* A página de destino existe mas a oferta acabou? */
/* Só frases fortes. "not available" e "esgotado" saíram: apareciam em
   "not available on Amazon", no relógio "Tempo Esgotado!" e nas traduções
   escondidas da JVZoo — páginas que estavam vendendo normalmente. */
const MORTA = /(this product is no longer available|out of stock|sold out|offer (?:has )?(?:ended|expired)|campaign (?:has )?ended|this offer is closed|page not found|404 not found|oferta encerrada)/i;
/* Lê só o texto que a pessoa vê: sem script, style e tags. */
function textoVisivel(html) {
  return String(html || '')
    .replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');
}
function ofertaMorta(r) {
  if (!r || !r.ok) return false;
  const corpo = textoVisivel(r.txt);
  /* Corpo vazio ou curto demais NÃO é prova de oferta morta: quase sempre é
     leitura que falhou no meio (hospedagem estrangulando, conexão cortada).
     Só acusa quando a própria página diz, com todas as letras, que acabou. */
  if (corpo.replace(/\s/g, '').length < 500) return false;
  return MORTA.test(corpo.slice(0, 60000));
}

/* Lê um sitemap (inclusive sitemap de sitemaps) e devolve as URLs. */
async function urlsDoSitemap(url, profundidade) {
  const saida = [];
  const r = await pega(url, { ms: 15000 });
  if (!r.ok || !r.txt) return saida;
  const locs = [...r.txt.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1]);
  const ehIndice = /<sitemapindex/i.test(r.txt);
  if (ehIndice && (profundidade || 0) < 2) {
    for (const l of locs.slice(0, 25)) {
      const sub = await urlsDoSitemap(l, (profundidade || 0) + 1);
      for (const u of sub) saida.push(u);
      if (saida.length > 3000) break;
    }
    return saida;
  }
  for (const l of locs) saida.push(l);
  return saida;
}

/* Descobre as páginas de um domínio: primeiro pelo sitemap (é o certo),
   e se não houver sitemap, lendo os links da home. */
async function descobrePaginas(dominio) {
  const base = 'https://' + dominio;
  let urls = [];

  /* 1) o robots.txt costuma dizer onde fica o sitemap */
  const doRobots = [];
  try {
    const rb = await pega(base + '/robots.txt', { ms: 10000 });
    if (rb.ok && rb.txt) {
      for (const m of rb.txt.matchAll(/^\s*sitemap:\s*(\S+)/gim)) doRobots.push(m[1]);
    }
  } catch (e) { /* sem robots, segue */ }

  /* 2) os caminhos de sitemap mais usados, inclusive os do WordPress e do Yoast */
  const tentativas = [
    ...doRobots,
    base + '/sitemap.xml', base + '/sitemap_index.xml', base + '/sitemap-index.xml',
    base + '/wp-sitemap.xml', base + '/wp-sitemap-posts-page-1.xml', base + '/wp-sitemap-posts-post-1.xml',
    base + '/page-sitemap.xml', base + '/post-sitemap.xml',
  ];
  for (const cam of tentativas) {
    const achou = await urlsDoSitemap(cam, 0);
    if (achou.length) { urls = achou; break; }
  }

  /* 3) a lista de páginas do próprio WordPress, quando ele deixa ler */
  if (!urls.length) {
    for (const cam of ['/wp-json/wp/v2/pages?per_page=100&_fields=link', '/wp-json/wp/v2/posts?per_page=100&_fields=link']) {
      try {
        const r = await pega(base + cam, { ms: 15000 });
        if (!r.ok || !r.txt || r.txt[0] !== '[') continue;
        const lista = JSON.parse(r.txt);
        if (Array.isArray(lista) && lista.length) {
          for (const it of lista) if (it && it.link) urls.push(it.link);
        }
      } catch (e) { /* bloqueado ou desligado: segue */ }
    }
  }
  if (!urls.length) {
    /* Sem sitemap: anda pelos links do site. Visita ate 15 paginas, mas
       recolhe TODOS os endereços que encontrar no caminho — assim acha
       tambem o que esta a dois cliques da home, nao so o menu. */
    const vistos = new Set();
    const fila = [base + '/'];
    for (let i = 0; i < fila.length && i < 15 && vistos.size < 600; i++) {
      const r = await pega(fila[i], { ms: 15000 });
      vistos.add(fila[i]);
      if (!r.ok || !r.txt) continue;
      const re = /<a\b[^>]*href\s*=\s*["']([^"']+)["']/gi;
      let m;
      while ((m = re.exec(r.txt)) && vistos.size < 600) {
        let u = m[1].trim();
        if (/^(#|mailto:|tel:|javascript:)/i.test(u)) continue;
        if (!/^https?:\/\//i.test(u)) { try { u = new URL(u, fila[i]).href; } catch (e) { continue; } }
        if (host(u) !== dominio) continue;
        u = u.split('#')[0];
        if (vistos.has(u)) continue;
        vistos.add(u);
        if (fila.length < 15) fila.push(u);
      }
    }
    urls = [...vistos];
  }
  const fora = /\.(jpg|jpeg|png|gif|webp|svg|css|js|pdf|zip|mp4|webm|ico|woff2?|ttf)(\?|$)/i;
  const limpas = new Set();
  for (const u of urls) {
    if (host(u) !== dominio) continue;
    if (fora.test(u)) continue;
    limpas.add(u.split('#')[0].replace(/\/$/, '') || u);
    if (limpas.size >= 1200) break;
  }
  return [...limpas];
}

/* ---- os 4 problemas que quebram a venda ---- */
const NOMES = {
  fora_do_ar: 'Página fora do ar',
  sem_link: 'Página perdeu o link de afiliado',
  link_quebrado: 'Link de afiliado quebrado',
  oferta_pausada: 'Oferta parece pausada',
};

/* Confere UMA página. 'antes' é como ela estava na última varredura:
   é por isso que o monitor sabe que a página PERDEU o link. */
async function confere(url, antes) {
  const dom = host(url);
  const probs = [];
  let r = await pega(url, { ms: 20000 });

  /* Falhou? Espera uns segundos e tenta de novo antes de acusar.
     Assim um soluço de 1 minuto da hospedagem não vira alarme falso. */
  if (r.erro || !(r.status >= 200 && r.status < 400)) {
    await espera(8000);
    r = await pega(url, { ms: 25000 });
  }

  /* Terceira e última chance: pergunta só se a página responde, SEM baixar o
     corpo. Página pesada (meio mega) que demora pra baixar deixa de virar
     alarme falso — o que importa aqui é se ela está de pé. */
  if (r.erro || !(r.status >= 200 && r.status < 400)) {
    await espera(15000);
    const leve = await pega(url, { ms: 30000, corpo: false });
    if (!leve.erro && leve.status >= 200 && leve.status < 400) {
      return { probs: [], saidas: (antes && antes.saidas) || [], ms: leve.ms };
    }
    r = (!leve.erro || r.erro) ? leve : r;
  }

  if (r.erro || !(r.status >= 200 && r.status < 400)) {
    /* 403, 429 e 503 não são página fora do ar: é a hospedagem barrando o
       nosso verificador. Não é problema que ela possa resolver, então não
       vira alerta. */
    if (!r.erro && (r.status === 403 || r.status === 429 || r.status === 503)) {
      return { probs: [], saidas: (antes && antes.saidas) || [], ms: r.ms };
    }
    probs.push({ c: 'fora_do_ar', t: r.erro ? ('não respondeu: ' + r.erro) : ('respondeu ' + r.status) });
    return { probs, saidas: (antes && antes.saidas) || [], ms: r.ms };
  }

  /* Chegou 200, mas o corpo veio vazio ou bem menor do que da última vez?
     Isso é leitura que falhou no meio, não página que mudou. Corpo truncado
     faz a página "perder" um link de afiliado que ela tem — então aqui a
     gente não conclui nada e não avisa. */
  const lido = String(r.txt || '').length;
  const antesLido = (antes && antes.bytes) || 0;
  if (lido < 2000 || (antesLido > 20000 && lido < antesLido * 0.3)) {
    return { probs: [], saidas: (antes && antes.saidas) || [], ms: r.ms, bytes: antesLido };
  }

  const saidas = linksDeSaida(r.txt, dom);
  const tinhaAntes = !!(antes && antes.saidas && antes.saidas.length);

  if (!saidas.length && tinhaAntes) {
    probs.push({ c: 'sem_link', t: 'ontem a página tinha link de saída (' + host(antes.saidas[0]) + ') e hoje não tem mais' });
  }

  for (const link of saidas.slice(0, 2)) {
    let a = await pega(link, { ms: 15000 });
    if (a.erro || !(a.status >= 200 && a.status < 400)) { await espera(8000); a = await pega(link, { ms: 20000 }); }
    /* 401, 403 e 429 NAO sao link quebrado: e o site recusando robo. So acusa
       quando o endereco some de verdade (404/410), quando da erro no servidor
       de destino ou quando nao responde. */
    /* Só é link quebrado o que a compradora também veria quebrado:
       endereço que sumiu (404/410) ou domínio que não existe mais.
       401/403/429, erro 5xx (o 520 da Cloudflare do produtor barrando o
       servidor da Vercel) e demora NÃO viram aviso: no clique de verdade
       esses links abrem normal. */
    /* Tem produtor que responde 404 mas MOSTRA a página de venda inteira
       (Quietum Plus /text). Só é sumiço se a página também tem cara de erro. */
    const titulo = (String(a.txt || '').match(/<title[^>]*>([^<]*)/i) || [])[1] || '';
    const paginaDeVenda = textoVisivel(a.txt).length > 3000 && !/not found|404|does not exist|doesn.t exist|error/i.test(titulo);
    const sumiu = (a.status === 404 || a.status === 410) && !paginaDeVenda;
    if (sumiu || a.semDominio) {
      probs.push({ c: 'link_quebrado', t: 'o link de afiliado (' + host(link) + ')' + (a.semDominio ? ': ' + a.erro :' cai numa página que não existe (' + a.status + ')') });
    } else if (a.ok && ofertaMorta(a)) {
      probs.push({ c: 'oferta_pausada', t: 'o destino (' + host(link) + ') abre, mas parece pausado ou esgotado' });
    }
  }

  return { probs, saidas, ms: r.ms, bytes: lido };
}

/* ---- Telegram ---- */
async function telegram(cfg, texto) {
  if (!cfg || !cfg.token || !cfg.chat) return { pulou: 'telegram não configurado' };
  try {
    const r = await fetch('https://api.telegram.org/bot' + cfg.token + '/sendMessage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: cfg.chat, text: texto, parse_mode: 'HTML', disable_web_page_preview: true }),
    });
    if (!r.ok) return { erro: (await r.text()).slice(0, 180) };
    return { ok: true };
  } catch (e) { return { erro: String((e && e.message) || e).slice(0, 120) }; }
}

module.exports = {
  redis, getJSON, setJSON, json, corpo, senhaOk,
  pega, host, limpaDominio, linksDeSaida, ofertaMorta,
  descobrePaginas, confere, telegram, NOMES,
};
