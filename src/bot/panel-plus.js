/* Bmax 2.0 — páginas novas do painel local: Ranking & Jogos, Intervalos & IA grátis e Atualizações.
   Usa o estado e os utilitários compartilhados de panel.html (api, esc, toast, appConfig, currentPage). */
let plus = null;
let plusLoading = false;
let plusBootId = null;
let plusRestarting = false;
let plusAiReport = null;
let plusAiTesting = false;
let plusLoadedAt = 0;
const PLUS_PAGES = ['rank', 'limits', 'updates'];
const PLUS_JSON = { method: 'POST', headers: { 'Content-Type': 'application/json' } };

function plusPost(url, body) {
  return api(url, { ...PLUS_JSON, body: JSON.stringify(body) });
}

function plusEditing() {
  const active = document.activeElement;
  return Boolean(active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName) && active.closest('#view-' + currentPage));
}

async function loadPlus(force = false) {
  if (plusLoading || location.protocol === 'file:') return;
  plusLoading = true;
  try { plus = await api('/api/plus'); plusLoadedAt = Date.now(); } catch { /* núcleo reiniciando */ }
  plusLoading = false;
  updatePlusChrome();
  if (PLUS_PAGES.includes(currentPage) && (force || !plusEditing())) renderCurrent();
}

function plusOnPage(page) {
  if (PLUS_PAGES.includes(page)) void loadPlus(true);
}

/* Chamado a cada estado ao vivo (SSE) vindo do núcleo. */
function plusLive(data) {
  if (!data) return;
  if (data.bootId) {
    // O núcleo religou (atualização ou queda): recarrega para usar os arquivos novos do painel.
    if (plusBootId && data.bootId !== plusBootId) { location.reload(); return; }
    plusBootId = data.bootId;
  }
  if (data.version) {
    const el = document.getElementById('sideVersion');
    if (el) el.textContent = 'v' + data.version;
  }
  // Ranking ao vivo: quando chega um evento novo do bot, a tabela se atualiza sozinha.
  if (currentPage === 'rank' && plus && !plusEditing() && Date.now() - plusLoadedAt > 4000) void loadPlus();
  if (data.update) {
    const before = JSON.stringify(plus?.update || null);
    if (!plus) { void loadPlus(); }
    else plus.update = data.update;
    updatePlusChrome(data.update);
    if (plus && before !== JSON.stringify(data.update) && currentPage === 'updates' && !plusEditing()) renderUpdates();
  }
}

function updatePlusChrome(update = plus?.update) {
  const pill = document.getElementById('updatePill');
  if (pill && update) {
    if (update.busy) { pill.textContent = '...'; pill.className = 'nav-pill'; }
    else if (update.available && update.rejected) { pill.textContent = '!'; pill.className = 'nav-pill'; }
    else if (update.available) { pill.textContent = 'NOVA'; pill.className = 'nav-pill new'; }
    else { pill.textContent = 'OK'; pill.className = 'nav-pill on'; }
  }
  let banner = document.getElementById('plusUpdateBanner');
  const show = Boolean(update?.available) && !update.rejected && currentPage !== 'updates' && !plusRestarting;
  if (!show) { if (banner) banner.remove(); return; }
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'plusUpdateBanner';
    banner.className = 'plus-banner';
    const content = document.querySelector('.content');
    if (content) content.prepend(banner);
  }
  const count = (update.changed || []).length;
  banner.innerHTML = `<span>⬇️ <b>Nova atualização disponível</b>${update.remoteVersion ? ' · v' + esc(update.remoteVersion) : ''} — ${count} arquivo${count === 1 ? '' : 's'}. Importe sem fechar o bot.</span>
    <button class="btn pri" onclick="go('updates')">Ver atualização</button>`;
}

function plusWhen(iso) {
  if (!iso) return 'nunca';
  const d = new Date(iso);
  return isNaN(d) ? 'nunca' : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

function plusLoadingHtml() {
  return '<div class="panel form-pad" style="color:var(--muted)">Carregando dados do bot…</div>';
}

/* ───────────────────────── Atualizações ───────────────────────── */
function renderUpdates() {
  const view = document.getElementById('view-updates');
  if (!plus) { view.innerHTML = plusLoadingHtml(); return; }
  const u = plus.update || {};
  const cfg = plus.updateSettings || {};
  const phase = {
    checking: 'Consultando a origem…',
    downloading: 'Baixando arquivos… ' + (u.progress || ''),
    validating: 'Conferindo integridade e sintaxe…',
    installing: 'Trocando os arquivos…',
  }[u.phase] || '';
  const changed = u.changed || [];
  let statusHtml;
  if (u.busy) statusHtml = `<div class="plus-status wait">⏳ ${esc(phase)}</div>`;
  else if (u.available) statusHtml = `<div class="plus-status new">⬇️ <b>Atualização disponível</b>${u.remoteVersion && u.remoteVersion !== plus.version ? ` — versão ${esc(u.remoteVersion)}` : ''}: ${changed.length} arquivo${changed.length === 1 ? '' : 's'} para importar.</div>`;
  else if (u.lastError) statusHtml = `<div class="plus-status err">⚠️ ${esc(u.lastError)}</div>`;
  else if (u.lastCheckAt) statusHtml = '<div class="plus-status ok">✅ Tudo em dia: seu bot está igual à origem.</div>';
  else statusHtml = '<div class="plus-status wait">Ainda não verifiquei. Clique em <b>Verificar agora</b>.</div>';

  view.innerHTML = `
    <div class="grid-2">
      <div style="display:grid;gap:14px;align-content:start">
        <div class="panel">
          <div class="panel-hd"><h2>⬇️ Importar atualização</h2><span class="tag">v${esc(plus.version)}</span></div>
          <div class="form-pad">
            ${statusHtml}
            ${u.available && u.lastError ? `<div class="plus-status err">⚠️ ${esc(u.lastError)}</div>` : ''}
            ${u.available && u.rejected ? '<div class="plus-status err">⚠️ Esta mesma atualização já foi importada, <b>não conseguiu iniciar</b> e foi desfeita automaticamente. Aguarde uma correção na origem — a importação automática não vai tentar de novo. (Você ainda pode importar manualmente se quiser repetir o teste.)</div>' : ''}
            ${u.notes ? `<p class="plus-note">Última alteração na origem: <b>${esc(u.notes)}</b>${u.notesAt ? ' · ' + esc(plusWhen(u.notesAt)) : ''}</p>` : ''}
            ${changed.length ? `<ul class="plus-files">${changed.map(f => `<li><code>${esc(f.name)}</code><span>${esc(f.status)} · ${Math.max(1, Math.round(f.size / 1024))} KB</span></li>`).join('')}</ul>` : ''}
            <div class="btn-row" style="margin-top:12px;flex-wrap:wrap">
              <button class="btn" ${u.busy ? 'disabled' : ''} onclick="updateAct('check')">Verificar agora</button>
              <button class="btn pri" ${u.busy || !u.available ? 'disabled' : ''} onclick="updateAct('apply')">Importar atualização agora</button>
              <button class="btn" ${u.busy || !u.canRollback ? 'disabled' : ''} onclick="updateAct('rollback')">Desfazer última atualização</button>
            </div>
            <p class="plus-note">Origem: <b>${esc(u.sourceLabel || (cfg.source === 'url' ? 'Painel online' : 'GitHub · ' + cfg.repo))}</b><br/>
              Última verificação: ${esc(plusWhen(u.lastCheckAt))}${u.lastAppliedAt ? ' · última importação: ' + esc(plusWhen(u.lastAppliedAt)) + ' (' + u.lastAppliedFiles + ' arquivo(s))' : ''}</p>
            ${plus.supervised ? '' : '<div class="plus-status err">Este bot foi aberto direto pelo <code>nucleo.mjs</code>. A importação funciona, mas para religar sozinho abra pelo <b>INICIAR-WINDOWS.bat</b> ou <code>node main.mjs</code>.</div>'}
          </div>
        </div>
        <div class="panel">
          <div class="panel-hd"><h2>🛡️ Como funciona</h2><span class="tag">seguro</span></div>
          <div class="form-pad plus-help">
            <p><b>1.</b> O bot compara cada arquivo do seu PC com a origem e baixa só o que mudou.</p>
            <p><b>2.</b> Antes de instalar, confere a integridade e a sintaxe de cada arquivo. Se algo estiver quebrado, nada é alterado.</p>
            <p><b>3.</b> Guarda um backup, troca os arquivos e religa só o núcleo — a janela do bot continua aberta e o WhatsApp reconecta em segundos, sem novo QR.</p>
            <p><b>4.</b> Se a versão nova não iniciar, a anterior volta sozinha.</p>
            <p style="color:var(--muted)">Nunca são alterados: <code>config.json</code>, <code>.env</code>, a sessão do WhatsApp e o ranking (<code>dados/</code>).</p>
          </div>
        </div>
      </div>
      <form class="panel form-pad" onsubmit="saveUpdateSettings(event)" style="align-self:start">
        <div class="panel-hd" style="margin:-4px 0 12px;padding:0 0 12px"><h2>⚙️ Origem e modo</h2><span class="tag">salva no PC</span></div>
        <label class="fld">De onde vêm as atualizações
          <select id="updSource" onchange="togglePlusSource()">
            <option value="github" ${cfg.source !== 'url' ? 'selected' : ''}>Repositório no GitHub</option>
            <option value="url" ${cfg.source === 'url' ? 'selected' : ''}>Painel online (endereço /api/update)</option>
          </select>
        </label>
        <div id="updGithubBox" style="display:${cfg.source === 'url' ? 'none' : 'block'}">
          <label class="fld">Repositório (usuario/repositorio)<input id="updRepo" class="mono" maxlength="140" value="${esc(cfg.repo)}"/></label>
          <div class="row-2">
            <label class="fld">Branch<input id="updBranch" class="mono" maxlength="80" value="${esc(cfg.branch)}"/></label>
            <label class="fld">Pasta do bot no repositório<input id="updPath" class="mono" maxlength="120" value="${esc(cfg.path)}"/></label>
          </div>
        </div>
        <div id="updUrlBox" style="display:${cfg.source === 'url' ? 'block' : 'none'}">
          <label class="fld">Endereço do painel online<input id="updUrl" class="mono" maxlength="300" placeholder="https://seu-painel.exemplo.com/api/update" value="${esc(cfg.url)}"/></label>
        </div>
        <div class="row-2">
          <label class="fld">Verificar a cada (minutos)<input id="updMinutes" type="number" min="5" max="720" value="${esc(cfg.checkMinutes)}"/></label>
          <label class="local-check" style="align-self:end;margin-bottom:10px"><input type="checkbox" id="updAuto" ${cfg.auto ? 'checked' : ''}/> Importar sozinho quando houver novidade</label>
        </div>
        <p class="plus-note">Com a importação automática desligada, o painel avisa e você decide a hora. Só use origens em que você confia: o bot executa os arquivos baixados.</p>
        <div style="display:flex;justify-content:flex-end"><button class="btn pri" type="submit">Salvar origem</button></div>
      </form>
    </div>`;
}

function togglePlusSource() {
  const url = document.getElementById('updSource').value === 'url';
  document.getElementById('updGithubBox').style.display = url ? 'none' : 'block';
  document.getElementById('updUrlBox').style.display = url ? 'block' : 'none';
}

async function saveUpdateSettings(e) {
  e.preventDefault();
  try {
    const d = await plusPost('/update', {
      action: 'settings',
      update: {
        source: document.getElementById('updSource').value,
        repo: document.getElementById('updRepo').value,
        branch: document.getElementById('updBranch').value,
        path: document.getElementById('updPath').value,
        url: document.getElementById('updUrl').value,
        checkMinutes: Number(document.getElementById('updMinutes').value),
        auto: document.getElementById('updAuto').checked,
      },
    });
    plus.updateSettings = d.updateSettings;
    plus.update = d.update;
    toast('Origem salva. Clique em "Verificar agora" para testar.');
    document.activeElement?.blur();
    renderUpdates();
  } catch (err) { toast(err.message, true); }
}

async function updateAct(action) {
  if (action === 'rollback' && !confirm('Voltar para os arquivos de antes da última atualização?')) return;
  if (plus?.update) {
    plus.update = { ...plus.update, busy: true, phase: action === 'check' ? 'checking' : action === 'apply' ? 'downloading' : 'installing', progress: '' };
    renderUpdates();
  }
  try {
    const d = await plusPost('/update', { action });
    if (d.update) plus.update = d.update;
    const r = d.result;
    if (action === 'check') {
      toast(d.update.available ? `Atualização encontrada: ${d.update.changed.length} arquivo(s).` : 'Você já está na última versão.');
    } else if (r && r.restarting) {
      showRestartOverlay(action === 'apply' ? 'Atualização importada!' : 'Versão anterior restaurada!');
    } else if (r && action === 'apply' && !r.applied) {
      toast('Nada para importar: já está tudo atualizado.');
    } else if (r && r.restart) {
      toast('Arquivos trocados. Feche e abra o bot uma vez para concluir.', true);
    } else if (r) {
      toast('Painel atualizado. Recarregando…');
      setTimeout(() => location.reload(), 900);
    }
  } catch (err) {
    toast(err.message, true);
    await loadPlus(true);
  }
  updatePlusChrome();
  if (currentPage === 'updates' && !plusRestarting) renderUpdates();
}

function showRestartOverlay(title) {
  plusRestarting = true;
  const overlay = document.createElement('div');
  overlay.className = 'plus-overlay';
  overlay.innerHTML = `<div class="plus-overlay-card"><div class="plus-spinner"></div><h3>${esc(title)}</h3>
    <p id="plusOverlayMsg">Religando o núcleo do bot… esta página volta sozinha. Não precisa fechar nada.</p></div>`;
  document.body.appendChild(overlay);
  const started = Date.now();
  const known = plusBootId;
  const timer = setInterval(async () => {
    try {
      const r = await fetch('/api/state', { cache: 'no-store' });
      if (r.ok) {
        const d = await r.json();
        if (d.bootId && d.bootId !== known) { clearInterval(timer); location.reload(); return; }
      }
    } catch { /* ainda religando */ }
    if (Date.now() - started > 90000) {
      const msg = document.getElementById('plusOverlayMsg');
      if (msg) msg.textContent = 'Está demorando mais que o normal. Confira a janela do bot; se ela mostrar erro, a versão anterior é restaurada sozinha.';
    }
  }, 1200);
}

/* ───────────────────────── Ranking & Jogos ───────────────────────── */
function renderRank() {
  const view = document.getElementById('view-rank');
  if (!plus) { view.innerHTML = plusLoadingHtml(); return; }
  const s = plus.rank.summary;
  const top = plus.rank.top;
  const p = plus.points;
  const prefix = esc(appConfig.settings.prefix || '!');
  const notify = appConfig.settings.pointsNotify || 'smart';
  const gamesOn = (appConfig.modules || []).some(m => m.id === 'games' && m.enabled);
  const card = (label, value) => `<div class="plus-card"><small>${label}</small><strong>${esc(value)}</strong></div>`;
  const num = (id, label, value, max) => `<label class="fld">${label}<input id="${id}" type="number" min="0" max="${max}" value="${esc(value)}"/></label>`;

  view.innerHTML = `
    ${gamesOn ? '' : `<div class="plus-status err" style="margin-bottom:14px">O módulo <b>Jogos e ranking</b> está pausado: ninguém pontua e os jogos não respondem. Ative em <a href="#" onclick="go('modules');return false">Módulos</a>.</div>`}
    <div class="plus-cards">
      ${card('Jogadores com pontos', s.players)}
      ${card('Pontos distribuídos', s.points)}
      ${card('Figurinhas criadas', s.stickers)}
      ${card('Vídeos baixados', s.downloads)}
      ${card('Vitórias em jogos', s.gamesWon)}
    </div>
    <div class="panel" style="margin-top:14px">
      <div class="panel-hd"><h2>🏆 Ranking geral</h2>
        <div class="btn-row"><span class="tag">comando ${prefix}rank</span><button class="btn" onclick="loadPlus(true)">Atualizar</button><button class="btn" onclick="rankReset()">Zerar ranking</button></div>
      </div>
      ${top.length ? `<div class="plus-table-wrap"><table class="plus-table">
        <thead><tr><th>#</th><th>Nome</th><th>Pontos</th><th>Nível</th><th>Figurinhas</th><th>Vídeos</th><th>Vitórias</th><th></th></tr></thead>
        <tbody>${top.map((r, i) => `<tr>
          <td class="mono">${['🥇', '🥈', '🥉'][i] || r.position + 'º'}</td>
          <td><b>${esc(r.name)}</b><br/><small>${esc(r.phone)}</small></td>
          <td class="mono"><b>${r.points}</b></td>
          <td>${r.level} · ${esc(r.title)}</td>
          <td class="mono">${r.stickers}</td><td class="mono">${r.downloads}</td><td class="mono">${r.gamesWon}</td>
          <td style="white-space:nowrap"><button class="btn sm" title="Somar ou tirar pontos" onclick="rankAdjust(${i})">± pts</button> <button class="btn sm" title="Remover do ranking" onclick="rankRemove(${i})">✕</button></td>
        </tr>`).join('')}</tbody></table></div>`
        : `<div class="form-pad" style="color:var(--muted)">Ninguém pontuou ainda. Os pontos aparecem quando alguém cria uma figurinha, baixa um vídeo ou vence um jogo no WhatsApp.</div>`}
    </div>
    <div class="grid-2" style="margin-top:14px">
      <form class="panel form-pad" onsubmit="savePoints(event)">
        <div class="panel-hd" style="margin:-4px 0 12px;padding:0 0 12px"><h2>⭐ Quanto vale cada ação</h2><span class="tag">vale na hora</span></div>
        <div class="row-2">${num('ptSticker', `Figurinha (${prefix}f)`, p.sticker, 500)}${num('ptAnimated', `Figurinha animada (${prefix}a)`, p.animated, 500)}</div>
        <div class="row-2">${num('ptSound', `Figurinha com som (${prefix}fs / ${prefix}fst)`, p.soundSticker, 500)}${num('ptDownload', `Vídeo baixado (${prefix}b)`, p.download, 500)}</div>
        <div class="row-2">${num('ptEasy', 'Jogo fácil', p.gameEasy, 1000)}${num('ptMedium', 'Jogo médio', p.gameMedium, 1000)}</div>
        <div class="row-2">${num('ptHard', 'Jogo difícil', p.gameHard, 1000)}${num('ptCap', 'Teto diário de pontos por mídia (0 = sem teto)', p.dailyMediaCap, 100000)}</div>
        <label class="fld">Aviso de pontos no WhatsApp
          <select id="ptNotify">
            <option value="smart" ${notify === 'smart' ? 'selected' : ''}>Inteligente — 1º ponto do dia e subida de nível (recomendado)</option>
            <option value="always" ${notify === 'always' ? 'selected' : ''}>Sempre — avisa a cada figurinha ou vídeo</option>
            <option value="never" ${notify === 'never' ? 'selected' : ''}>Nunca — só aparece no ${prefix}rank</option>
          </select>
        </label>
        <p class="plus-note">O teto diário evita que alguém dispare figurinhas só para subir no ranking. Jogos não entram no teto.</p>
        <div style="display:flex;justify-content:flex-end"><button class="btn pri" type="submit">Salvar pontuação</button></div>
      </form>
      <div class="panel">
        <div class="panel-hd"><h2>🎮 Jogos no WhatsApp</h2><span class="tag">3 dificuldades</span></div>
        <div class="form-pad plus-help">
          ${(plus.games || []).map(g => `<p><b>${esc(g.emoji)} ${prefix}${esc(g.id)}</b> — ${esc(g.description)}</p>`).join('')}
          <p style="color:var(--muted)">Acrescente <code>facil</code>, <code>medio</code> ou <code>dificil</code> (ex.: <code>${prefix}quiz dificil</code>). Em grupos, quem acerta primeiro leva os pontos. <code>${prefix}parar</code> encerra, <code>${prefix}pontos</code> mostra o perfil.</p>
          <p style="color:var(--muted)"><b>Níveis:</b> ${(plus.levels || []).map((l, i) => `${i + 1} ${esc(l.title)} (${l.min})`).join(' · ')}</p>
        </div>
      </div>
    </div>`;
}

async function savePoints(e) {
  e.preventDefault();
  const v = id => Number(document.getElementById(id).value);
  try {
    const d = await plusPost('/plus-config', {
      points: {
        sticker: v('ptSticker'), animated: v('ptAnimated'), soundSticker: v('ptSound'), download: v('ptDownload'),
        gameEasy: v('ptEasy'), gameMedium: v('ptMedium'), gameHard: v('ptHard'), dailyMediaCap: v('ptCap'),
      },
      pointsNotify: document.getElementById('ptNotify').value,
    });
    appConfig = d.config; plus = d.plus;
    document.activeElement?.blur();
    toast('Pontuação salva. Já vale para as próximas mensagens.');
    renderRank();
  } catch (err) { toast(err.message, true); }
}

async function rankCall(body, okMsg) {
  try {
    plus = await plusPost('/rank', body);
    toast(okMsg);
    renderRank();
  } catch (err) { toast(err.message, true); }
}
function rankReset() {
  if (!confirm('Zerar TODO o ranking? Pontos, níveis e estatísticas de todos serão apagados.')) return;
  void rankCall({ action: 'reset', confirm: 'ZERAR' }, 'Ranking zerado.');
}
function rankAdjust(i) {
  const row = plus.rank.top[i];
  if (!row) return;
  const raw = prompt(`Somar ou tirar pontos de ${row.name} (ex.: 50 ou -20):`, '10');
  if (raw === null) return;
  const delta = Math.round(Number(String(raw).replace(',', '.')));
  if (!Number.isFinite(delta) || !delta) { toast('Digite um número diferente de zero.', true); return; }
  void rankCall({ action: 'adjust', id: row.id, delta }, 'Pontos ajustados.');
}
function rankRemove(i) {
  const row = plus.rank.top[i];
  if (!row || !confirm(`Remover ${row.name} do ranking?`)) return;
  void rankCall({ action: 'remove', id: row.id }, 'Jogador removido.');
}

/* ───────────────────────── Intervalos & IA grátis ───────────────────────── */
function renderLimits() {
  const view = document.getElementById('view-limits');
  if (!plus) { view.innerHTML = plusLoadingHtml(); return; }
  const t = plus.intervals;
  const l = plus.limits;
  const s = appConfig.settings || {};
  const keys = s.aiKeys || {};
  const prefix = esc(s.prefix || '!');
  const providers = plus.ai?.providers || [];
  const strict = s.strictCommands !== false;
  const voices = { fun: 'Divertida (recomendada)', natural: 'Natural', bright: 'Clara e animada', warm: 'Grave e acolhedora', calm: 'Calma e suave' };
  const num = (id, label, value, min, max) => `<label class="fld">${label}<input id="${id}" type="number" min="${min}" max="${max}" value="${esc(value)}"/></label>`;
  const keyField = (id, label, masked, link, hint) => `<label class="fld">${label}
      <input id="${id}" type="password" class="mono" maxlength="240" autocomplete="off" placeholder="${masked ? 'Salva: ' + esc(masked) + ' — cole outra para trocar' : 'Cole a chave aqui'}"/>
      <small class="plus-note" style="margin:4px 0 0">${hint} <a href="${link}" target="_blank" rel="noopener noreferrer">Criar chave gratuita ↗</a>${masked ? ` · <a href="#" onclick="removeAiKey('${id}');return false">remover</a>` : ''}</small>
    </label>`;

  view.innerHTML = `
    <div class="grid-2">
      <div style="display:grid;gap:14px;align-content:start">
        <form class="panel form-pad" onsubmit="saveRecognition(event)">
          <div class="panel-hd" style="margin:-4px 0 12px;padding:0 0 12px"><h2>🎯 O que o bot reconhece</h2><span class="tag">${strict ? 'só comandos' : 'comandos + natural'}</span></div>
          <label class="local-check"><input type="checkbox" id="rcStrict" ${strict ? 'checked' : ''}/> <b>Só comandos</b> — o bot só age quando a mensagem começa com <code>${prefix}</code> e é um comando ativo da lista</label>
          <p class="plus-note">Ligado (padrão): conversa comum, pedidos em linguagem natural, textos como <code>${prefix}${prefix}${prefix}</code> e comandos desconhecidos ou pausados são <b>ignorados em silêncio</b>. A IA continua disponível pelo comando <code>${prefix}ia</code>. Desligado: o bot volta a entender pedidos escritos naturalmente e a conversar no privado.</p>
          <label class="local-check"><input type="checkbox" id="rcWelcomeImg" ${s.welcomeImage !== false ? 'checked' : ''}/> Enviar um <b>cartão de boas-vindas</b> (imagem) junto com a saudação a quem entra no grupo</label>
          <div class="row-2" style="margin-top:10px">
            <label class="fld">Chave Tavily (pesquisa ${prefix}p — opcional)<input id="skTavily" type="password" class="mono" maxlength="240" autocomplete="off" placeholder="${s.tavilyKey ? 'Salva — cole outra para trocar' : 'Cole a chave aqui'}"/><small class="plus-note" style="margin:4px 0 0">Gratuita em <a href="https://app.tavily.com" target="_blank" rel="noopener noreferrer">app.tavily.com ↗</a></small></label>
            <label class="fld">Chave Serper (pesquisa ${prefix}p — opcional)<input id="skSerper" type="password" class="mono" maxlength="240" autocomplete="off" placeholder="${s.serperKey ? 'Salva — cole outra para trocar' : 'Cole a chave aqui'}"/><small class="plus-note" style="margin:4px 0 0">Gratuita (2.500 buscas) em <a href="https://serper.dev" target="_blank" rel="noopener noreferrer">serper.dev ↗</a></small></label>
          </div>
          <p class="plus-note">Desligado (padrão): nos jogos responde-se com <code>${prefix}r resposta</code>. Ligado: enquanto houver jogo ativo naquela conversa, letras, números e palavras soltas contam como resposta.</p>
          <div style="display:flex;justify-content:flex-end"><button class="btn pri" type="submit">Salvar reconhecimento</button></div>
        </form>
        <form class="panel form-pad" onsubmit="saveIntervals(event)">
        <div class="panel-hd" style="margin:-4px 0 12px;padding:0 0 12px"><h2>⏱️ Intervalos entre comandos</h2><span class="tag">por pessoa</span></div>
        <p class="plus-note" style="margin-top:0">Tempo mínimo (em segundos) para a mesma pessoa repetir cada tipo de comando. O bot avisa uma vez quanto falta e não fica repetindo. 0 desliga a espera.</p>
        <div class="row-2">${num('ivSticker', `Figurinha (${prefix}f)`, t.sticker, 0, 600)}${num('ivSound', `Animada / com som (${prefix}a ${prefix}fs ${prefix}fst)`, t.soundSticker, 0, 600)}</div>
        <div class="row-2">${num('ivDownload', `Download (${prefix}b)`, t.download, 0, 1800)}${num('ivSearch', `Pesquisa (${prefix}p)`, t.search, 0, 600)}</div>
        <div class="row-2">${num('ivAi', `IA (${prefix}ia e conversa)`, t.ai, 0, 600)}${num('ivGame', 'Iniciar jogo', t.game, 0, 600)}</div>
        <div class="row-2">${num('ivBurst', 'Máximo de comandos por minuto', t.burstPerMinute, 3, 120)}${num('ivWindow', 'Usar a última mídia enviada por até (s)', t.mediaWindow, 30, 1800)}</div>
        <div class="row-2">${num('ivDelayMin', 'Pausa "digitando…" mínima (ms)', t.replyDelayMin, 0, 5000)}${num('ivDelayMax', 'Pausa "digitando…" máxima (ms)', t.replyDelayMax, 0, 8000)}</div>
        <p class="plus-note">A pausa "digitando…" dá ritmo humano às respostas de texto e reduz risco de bloqueio. Coloque 0 e 0 para responder na hora. Conversas diferentes são atendidas em paralelo: um download demorado não segura os outros chats.</p>
        <div style="display:flex;justify-content:flex-end"><button class="btn pri" type="submit">Salvar intervalos</button></div>
        </form>
      </div>
      <div style="display:grid;gap:14px;align-content:start">
        <form class="panel form-pad" onsubmit="saveAiPlus(event)">
          <div class="panel-hd" style="margin:-4px 0 12px;padding:0 0 12px"><h2>🤖 IA gratuita mais inteligente</h2>
            <span class="tag">${providers.length ? esc(providers.map(p => p.label).join(' + ')) : (plus.ai?.keyless ? 'só reserva sem chave' : 'sem chave')}</span></div>
          ${providers.length ? '' : `<div class="plus-status wait">Sem chave, o bot responde pela <b>reserva sem chave</b> (texto, mais lenta) ou pelo motor local + pesquisa. Cole ao menos uma chave gratuita abaixo — para a <b>voz que enxerga a imagem</b> e o <code>${prefix}fsa</code> inteligente, use Gemini, OpenRouter ou Mistral (a Groq não tem mais modelo gratuito com visão).</div>`}
          <p class="plus-note" style="margin-top:0">Os modelos são descobertos automaticamente na sua conta (lista renovada a cada 6 h); quando um provedor aposenta um modelo, o bot troca sozinho. Pode cadastrar várias chaves: o bot usa a primeira que responder, na ordem abaixo.</p>
          ${(plus.ai?.catalog || []).map(p => keyField('aiKey_' + p.id, `Chave ${esc(p.label)} (${p.vision ? 'texto e imagem' : 'só texto'})`, keys[p.id], p.signup, esc(p.note || (p.id === 'openai' ? 'Paga (opcional).' : 'Gratuita, sem cartão.')))).join('')}
          <label class="local-check"><input type="checkbox" id="aiKeyless" ${plus.ai?.keyless !== false ? 'checked' : ''}/> Reserva sem chave (Pollinations) quando nenhuma chave responder — só texto, mais lenta, e as perguntas passam por um serviço público</label>
          <div class="row-2">
            ${num('lmAi', 'Perguntas de IA por pessoa/dia (0 = sem limite)', l.aiDaily, 0, 1000)}
            ${num('lmVision', 'Narrações inteligentes por pessoa/dia (0 = sem limite)', l.visionDaily, 0, 1000)}
          </div>
          <p class="plus-note">Cada resposta mostra o contador (ex.: <i>IA 7/20 hoje</i>), avisa quando faltam 3 e informa quando o limite renova (meia-noite no fuso do bot). Você, dono do bot, não tem limite.</p>
          <label class="local-check"><input type="checkbox" id="svOn" ${s.smartVoice !== false ? 'checked' : ''}/> Voz inteligente: em <code>${prefix}fs</code> com foto, a IA olha a imagem e narra uma fala divertida</label>
          <label class="local-check"><input type="checkbox" id="aiLearn" ${s.aiGroupLearning !== false ? 'checked' : ''}/> <b>IA aprende com o grupo</b> — guarda lembranças (<code>${prefix}ia lembre que …</code>) e resume os assuntos de cada grupo para responder no tom da turma</label>
          <p class="plus-note">Tudo fica só no seu PC (<code>dados/memoria-ia.json</code>); as mensagens em si não são gravadas, apenas um resumo feito pela IA a cada ~25 mensagens novas (no máximo a cada 6 h). Telefones, links e senhas nunca entram. <code>${prefix}ia esqueça</code> apaga a memória do grupo (só administradores). ${plus.memory ? `Hoje: <b>${plus.memory.chats}</b> conversa(s) com memória, <b>${plus.memory.facts}</b> lembrança(s), <b>${plus.memory.profiles}</b> perfil(is) de grupo.` : ''}</p>
          <label class="fld" style="margin-top:10px">Voz da narração
            <select id="svPreset">${Object.entries(voices).map(([id, name]) => `<option value="${id}" ${(s.smartVoicePreset || 'fun') === id ? 'selected' : ''}>${name}</option>`).join('')}</select>
          </label>
          <label class="local-check"><input type="checkbox" id="svOverlay" ${s.stickerTextOverlay === true ? 'checked' : ''}/> Escrever o texto por cima da figurinha (desligado = figurinha limpa)</label>
          <label class="fld" style="margin-top:10px">Enquadramento das figurinhas (fotos e vídeos, sempre 512×512)
            <select id="svFit">
              <option value="contain" ${s.stickerFit !== 'cover' ? 'selected' : ''}>Inteira — mostra a foto/vídeo completo, sobras transparentes (padrão do WhatsApp)</option>
              <option value="cover" ${s.stickerFit === 'cover' ? 'selected' : ''}>Cheia — preenche o quadro todo, recortando as pontas de retratos e paisagens</option>
            </select>
          </label>
          <div class="btn-row" style="justify-content:flex-end;margin-top:12px">
            <button class="btn" type="button" ${plusAiTesting ? 'disabled' : ''} onclick="testAiPlus()">${plusAiTesting ? 'Testando…' : 'Testar IA'}</button>
            <button class="btn pri" type="submit">Salvar IA e limites</button>
          </div>
          ${plusAiReport ? `<ul class="plus-files" style="margin-top:12px">${plusAiReport.length
            ? plusAiReport.map(r => `<li style="flex-direction:column;align-items:flex-start"><div style="display:flex;justify-content:space-between;width:100%;gap:12px"><code>${esc(r.label)}</code><span>${r.ok ? '✅ texto em ' + r.ms + ' ms · ' + esc(r.model) : '⚠️ ' + esc(r.error)}</span></div>${r.vision ? `<small class="plus-note" style="margin:2px 0 0">${r.vision.ok ? '👁️ visão ok (' + esc(r.vision.model) + ')' : '👁️ sem visão: ' + esc(r.vision.error)}</small>` : ''}${r.network ? `<small class="plus-note" style="margin:2px 0 0;color:${r.network.ok ? 'var(--muted)' : '#f1c1ba'}">🌐 ${esc(r.network.message)}</small>` : ''}${!r.ok && r.hint ? `<small class="plus-note" style="margin:2px 0 0;color:#e3dcb4">💡 ${esc(r.hint)}</small>` : ''}${!r.ok && r.tried && r.tried.length > 1 ? `<small class="plus-note" style="margin:2px 0 0">Tentativas: ${esc(r.tried.join(' · '))}</small>` : ''}</li>`).join('')
            : '<li><span>Nenhuma chave configurada ainda.</span></li>'}</ul>` : ''}
        </form>
        <div class="panel">
          <div class="panel-hd"><h2>📊 Uso de hoje</h2><span class="tag">renova à meia-noite</span></div>
          <div class="form-pad plus-help">
            <p>Perguntas de IA respondidas hoje: <b>${plus.rank.summary.aiToday}</b></p>
            <p>Figurinhas narradas pela IA hoje: <b>${plus.rank.summary.visionToday}</b></p>
            ${plus.taste ? `<p>Gosto dos grupos (${prefix}fsa/${prefix}fsw): <b>${plus.taste.likes}</b> 👍 · <b>${plus.taste.dislikes}</b> 👎 em ${plus.taste.chats} conversa(s)</p>` : ''}
            <p>Áudios de meme para <code>${prefix}fsa</code>/<code>${prefix}fsw</code>: <b>${plus.memes ? plus.memes.count || plus.memes.fallbackCount : '…'}</b>${plus.memes?.sources && Object.keys(plus.memes.sources).length ? ' (' + Object.entries(plus.memes.sources).map(([id, n]) => (id === 'melhoresmemes' ? 'Melhores Memes' : 'Myinstants') + ' ' + n).join(' + ') + ')' : ''}${plus.memes && plus.memes.fetchedAt ? ' (lista do Myinstants de ' + esc(plusWhen(plus.memes.fetchedAt)) + ')' : plus.memes ? ' (lista reserva; a lista completa é baixada no primeiro uso)' : ''}</p>
            <p style="color:var(--muted)">As camadas gratuitas têm limite próprio por dia (definido pela Groq e pelo Google e sujeito a mudança). O limite por pessoa acima serve para dividir essa cota entre todos.</p>
          </div>
        </div>
      </div>
    </div>`;
}

async function saveIntervals(e) {
  e.preventDefault();
  const v = id => Number(document.getElementById(id).value);
  try {
    const d = await plusPost('/plus-config', {
      intervals: {
        sticker: v('ivSticker'), soundSticker: v('ivSound'), download: v('ivDownload'), search: v('ivSearch'), ai: v('ivAi'), game: v('ivGame'),
        burstPerMinute: v('ivBurst'), mediaWindow: v('ivWindow'), replyDelayMin: v('ivDelayMin'), replyDelayMax: v('ivDelayMax'),
      },
    });
    appConfig = d.config; plus = d.plus;
    document.activeElement?.blur();
    toast('Intervalos salvos. Já estão valendo.');
    renderLimits();
  } catch (err) { toast(err.message, true); }
}

async function saveRecognition(e) {
  e.preventDefault();
  try {
    const d = await plusPost('/plus-config', {
      strictCommands: document.getElementById('rcStrict').checked,
      gameAnswersWithoutPrefix: document.getElementById('rcGames').checked,
      welcomeImage: document.getElementById('rcWelcomeImg').checked,
      tavilyKey: document.getElementById('skTavily').value.trim() || null,
      serperKey: document.getElementById('skSerper').value.trim() || null,
    });
    appConfig = d.config; plus = d.plus;
    document.activeElement?.blur();
    toast(appConfig.settings.strictCommands !== false ? 'Salvo: o bot reconhece só comandos.' : 'Salvo: comandos e linguagem natural.');
    renderLimits();
  } catch (err) { toast(err.message, true); }
}
async function saveAiPlus(e) {
  e.preventDefault();
  const body = {
    limits: { aiDaily: Number(document.getElementById('lmAi').value), visionDaily: Number(document.getElementById('lmVision').value) },
    smartVoice: document.getElementById('svOn').checked,
    smartVoicePreset: document.getElementById('svPreset').value,
    stickerTextOverlay: document.getElementById('svOverlay').checked,
    stickerFit: document.getElementById('svFit').value,
    aiGroupLearning: document.getElementById('aiLearn').checked,
  };
  body.aiKeylessFallback = document.getElementById('aiKeyless').checked;
  for (const p of (plus.ai?.catalog || [])) {
    const value = document.getElementById('aiKey_' + p.id)?.value.trim();
    if (value) body[p.setting] = value;
  }
  try {
    const d = await plusPost('/plus-config', body);
    appConfig = d.config; plus = d.plus;
    document.activeElement?.blur();
    toast('IA e limites salvos. Use "Testar IA" para conferir a chave.');
    renderLimits();
  } catch (err) { toast(err.message, true); }
}

async function removeAiKey(inputId) {
  const field = (plus.ai?.catalog || []).find(p => 'aiKey_' + p.id === inputId)?.setting;
  if (!field) return;
  if (!confirm('Remover esta chave do PC?')) return;
  try {
    const d = await plusPost('/plus-config', { [field]: null });
    appConfig = d.config; plus = d.plus;
    plusAiReport = null;
    toast('Chave removida.');
    renderLimits();
  } catch (err) { toast(err.message, true); }
}

async function testAiPlus() {
  plusAiTesting = true;
  renderLimits();
  try {
    plusAiReport = (await plusPost('/ai-test', {})).report;
  } catch (err) { toast(err.message, true); }
  plusAiTesting = false;
  renderLimits();
}

if (location.protocol !== 'file:') void loadPlus();
