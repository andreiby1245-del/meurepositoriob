/* Bmax 2.0 — Atualização ao vivo, Rank & Jogos, IA gratuita e intervalos. Usa o estado de panel.html. */
let upState = null;
let rankState = null;
let providersState = [];
let knownBootId = null;
let rankRows = null;
let upBusy = false;

PAGE_META.updates = ['Atualizações', 'ATUALIZAÇÃO AO VIVO', 'Importe novas versões do bot sem fechar a janela nem reescanear o QR Code.'];
PAGE_META.rank = ['Rank & Jogos', 'PONTOS INTERNOS', 'Ranking de quem cria figurinhas, baixa vídeos e vence jogos. Ajuste IA, limites e intervalos.'];

(function mountExtraPages(){
  const main = document.getElementById('view-extensions')?.parentElement;
  if (main) {
    for (const id of ['updates', 'rank']) {
      if (!document.getElementById('view-' + id)) {
        const sec = document.createElement('section');
        sec.id = 'view-' + id; sec.style.display = 'none';
        main.appendChild(sec);
      }
    }
  }
  const nav = document.querySelector('.nav');
  const ref = nav?.querySelector('[data-page="terminal"]');
  if (nav && !nav.querySelector('[data-page="updates"]')) {
    const b1 = document.createElement('button');
    b1.className = 'nav-btn'; b1.dataset.page = 'rank'; b1.onclick = () => go('rank');
    b1.innerHTML = '🏆 Rank &amp; Jogos';
    const b2 = document.createElement('button');
    b2.className = 'nav-btn'; b2.dataset.page = 'updates'; b2.onclick = () => go('updates');
    b2.innerHTML = '🔄 Atualizações <span class="nav-pill" id="updPill">OK</span>';
    nav.insertBefore(b1, ref || null);
    nav.insertBefore(b2, ref || null);
  }
  const banner = document.createElement('div');
  banner.id = 'updBanner';
  banner.className = 'upd-banner';
  banner.innerHTML = '<span id="updBannerTxt">Nova atualização disponível!</span><button class="btn pri" onclick="go(\'updates\')">Ver e importar</button><button class="btn" onclick="this.parentElement.classList.remove(\'show\')">×</button>';
  document.body.appendChild(banner);
  const style = document.createElement('style');
  style.textContent = `
  .upd-banner{position:fixed;right:18px;bottom:18px;z-index:60;display:none;gap:10px;align-items:center;background:#1c2a19;border:1px solid #6fa34f;border-radius:10px;padding:10px 12px;box-shadow:0 10px 30px rgba(0,0,0,.4);font-size:13px;color:#d9f5c4}
  .upd-banner.show{display:flex}
  .upd-files{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0}
  .upd-files code{background:#142014;border:1px solid #33502c;border-radius:5px;padding:3px 7px;font-size:11px}
  .rank-table{width:100%;border-collapse:collapse;font-size:13px}
  .rank-table th,.rank-table td{padding:8px 10px;border-bottom:1px solid #263826;text-align:left}
  .rank-table th{color:#9fb79a;font-weight:600;font-size:11px;text-transform:uppercase;letter-spacing:.04em}
  .rank-medal{font-size:18px}
  .cd-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}
  .cd-grid label{font-size:11px;color:#a8bda3;display:grid;gap:4px}
  .cd-grid input{width:100%}
  .prov-row{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}
  .prov-row span{font-size:11px;padding:3px 8px;border-radius:99px;background:#1f3320;border:1px solid #3f6a35;color:#c7f0a8}
  @media (max-width:760px){.cd-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}`;
  document.head.appendChild(style);
})();

function fmtDate(iso){ return iso ? new Date(iso).toLocaleString('pt-BR') : '—'; }

function handleExtraState(data){
  if (!data) return;
  if (data.bootId) {
    if (knownBootId && knownBootId !== data.bootId) {
      toast('Bot reiniciado com a nova versão — recarregando o painel...');
      setTimeout(() => location.reload(), 900);
    }
    knownBootId = data.bootId;
  }
  if (data.updater) upState = data.updater;
  if (data.rank) rankState = data.rank;
  if (Array.isArray(data.providers)) providersState = data.providers;
  const pill = document.getElementById('updPill');
  const banner = document.getElementById('updBanner');
  const pending = upState?.changed?.length || 0;
  if (pill) { pill.textContent = pending ? String(pending).padStart(2, '0') : 'OK'; pill.className = 'nav-pill' + (pending ? ' on' : ''); }
  if (banner) {
    const key = 'bmax-upd-dismiss-' + (upState?.remoteVersion || '');
    if (pending && currentPage !== 'updates' && !sessionStorage.getItem(key)) {
      document.getElementById('updBannerTxt').textContent = `🔄 Atualização ${upState.remoteVersion || ''} disponível (${pending} arquivo${pending > 1 ? 's' : ''})`;
      banner.classList.add('show');
    } else banner.classList.remove('show');
  }
}

const _origApplyLiveState = applyLiveState;
applyLiveState = function(data){
  handleExtraState(data);
  _origApplyLiveState(data);
  if (currentPage === 'updates' && !upBusy) renderUpdates();
};

const _origRenderCurrent = renderCurrent;
renderCurrent = function(){
  if (currentPage === 'updates') return renderUpdates();
  if (currentPage === 'rank') return renderRank();
  _origRenderCurrent();
};

const _origRenderAi = renderAi;
renderAi = function(){
  _origRenderAi();
  renderAiProviders();
};

const _origGo = go;
go = function(page){
  _origGo(page);
  if (page === 'rank') void loadRank();
  if (page === 'updates') document.getElementById('updBanner')?.classList.remove('show');
};

// ---------------- Atualizações ----------------
function renderUpdates(){
  const u = upState || {};
  const pending = u.changed || [];
  const src = u.source || '';
  const isGithub = /github\.com/i.test(src);
  document.getElementById('view-updates').innerHTML = `
    <div class="grid-2">
      <div class="panel">
        <div class="panel-hd"><h2>🔄 Atualização ao vivo</h2><span class="tag">${u.checking ? 'verificando…' : u.applying ? 'importando…' : pending.length ? pending.length + ' pendente(s)' : 'em dia'}</span></div>
        <div class="form-pad">
          ${u.error ? `<div class="note" style="margin:0;border-color:#a0543f;color:#ffc9b8">⚠️ ${esc(u.error)}</div>` : ''}
          ${pending.length ? `
            <p style="margin:0">Nova versão <strong>${esc(u.remoteVersion || '')}</strong> pronta para importar:</p>
            <div class="upd-files">${pending.map(f => `<code>${esc(f)}</code>`).join('')}</div>
            ${u.notes ? `<pre style="white-space:pre-wrap;font-size:12px;background:#111a12;border:1px solid #2c4229;border-radius:8px;padding:10px;margin:0;max-height:180px;overflow:auto">${esc(u.notes)}</pre>` : ''}
            <div class="btn-row"><button class="btn pri" ${u.applying ? 'disabled' : ''} onclick="applyUpdate()">⬇️ Importar agora (sem fechar)</button><button class="btn" onclick="checkUpdate()">Verificar de novo</button></div>
          ` : `
            <p style="margin:0">✅ Seu bot está na versão mais recente${u.remoteVersion ? ' (<code>' + esc(u.remoteVersion) + '</code>)' : ''}.</p>
            <div class="btn-row"><button class="btn pri" ${u.checking ? 'disabled' : ''} onclick="checkUpdate()">🔍 Verificar atualizações</button></div>
          `}
          <small style="color:var(--muted);font-size:11px">Última verificação: ${esc(fmtDate(u.lastCheck))}${u.lastApplied ? ' · Última importação: ' + esc(fmtDate(u.lastApplied.at)) : ''}</small>
          ${u.canRestart ? '' : '<div class="note" style="margin:0">ℹ️ Para reiniciar sozinho após importar, abra o bot pelo <b>INICIAR-WINDOWS.bat</b> ou <b>iniciar.sh</b> (lançador com atualização ao vivo).</div>'}
        </div>
      </div>
      <div style="display:grid;gap:14px;align-content:start">
        <div class="panel">
          <div class="panel-hd"><h2>⚙️ Fonte das atualizações</h2><span class="tag">${isGithub ? 'GitHub' : 'Painel Studio'}</span></div>
          <form class="form-pad" onsubmit="saveUpdateSettings(event)">
            <label class="fld">URL da fonte
              <input id="updSource" value="${esc(src)}" placeholder="https://SEU-PAINEL/api/update ou https://github.com/usuario/repo"/>
            </label>
            <small style="color:var(--muted);font-size:11px">Use o link <b>/api/update</b> mostrado no Painel Studio (botão Exportar) ou o seu repositório GitHub (lê a pasta <code>src/bot</code>).</small>
            <label class="local-check"><input type="checkbox" id="updAutoCheck" ${u.autoCheck !== false ? 'checked' : ''}/> Verificar automaticamente a cada 3 minutos</label>
            <label class="local-check"><input type="checkbox" id="updAutoApply" ${u.autoApply ? 'checked' : ''}/> Importar sozinho quando houver atualização</label>
            <button class="btn pri" type="submit">Salvar fonte</button>
          </form>
        </div>
        <div class="panel">
          <div class="panel-hd"><h2>🛟 Segurança</h2></div>
          <div class="form-pad">
            <p style="margin:0;font-size:13px">Antes de cada importação os arquivos antigos vão para <code>.backup/ultimo</code>. Se a nova versão falhar ao iniciar, o lançador restaura a anterior sozinho. Seu <code>config.json</code>, a sessão do WhatsApp e o rank nunca são substituídos.</p>
            <div class="btn-row"><button class="btn" onclick="rollbackUpdate()">↩️ Desfazer última atualização</button><button class="btn" onclick="restartBot()">♻️ Reiniciar bot</button></div>
          </div>
        </div>
      </div>
    </div>`;
}

async function checkUpdate(){
  try { upBusy = true; upState = { ...(upState || {}), checking: true }; renderUpdates(); upState = await api('/api/update/check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); toast(upState.error ? upState.error : upState.changed.length ? 'Atualização encontrada!' : 'Você já está na versão mais recente.', Boolean(upState.error)); }
  catch (err) { toast(err.message, true); }
  finally { upBusy = false; renderUpdates(); handleExtraState({ updater: upState }); }
}

async function applyUpdate(){
  try {
    upBusy = true; upState = { ...(upState || {}), applying: true }; renderUpdates();
    const d = await api('/api/update/apply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    toast(d.message || 'Atualização importada!');
    if (d.panelOnly) setTimeout(() => location.reload(), 1200);
  } catch (err) { toast(err.message, true); }
  finally { upBusy = false; }
}

async function rollbackUpdate(){
  if (!confirm('Restaurar os arquivos da versão anterior?')) return;
  try { const d = await api('/api/update/rollback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); toast(`Restaurado: ${d.restored.length} arquivo(s).`); if (!d.restarting) setTimeout(() => location.reload(), 1200); }
  catch (err) { toast(err.message, true); }
}

async function restartBot(){
  try { await api('/api/update/restart', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); toast('Reiniciando o bot... a sessão será mantida.'); }
  catch (err) { toast(err.message, true); }
}

async function saveUpdateSettings(e){
  e.preventDefault();
  try {
    upState = await api('/api/update/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      source: document.getElementById('updSource').value,
      autoCheck: document.getElementById('updAutoCheck').checked,
      autoApply: document.getElementById('updAutoApply').checked,
    }) });
    toast('Fonte de atualização salva!');
    renderUpdates();
    void checkUpdate();
  } catch (err) { toast(err.message, true); }
}

// ---------------- Rank & Jogos ----------------
async function loadRank(){
  try { rankRows = await api('/api/rank'); } catch { rankRows = null; }
  if (currentPage === 'rank') renderRank();
}

function renderRank(){
  const s = appConfig.settings || {};
  const p = s.prefix || '!';
  const cd = { f: 5, fs: 10, fst: 10, a: 10, b: 20, p: 5, ia: 4, game: 3, ...(s.cooldowns || {}) };
  const rows = (rankRows?.all || rankRows?.top || rankState?.top || []).slice(0, 50);
  const medals = ['🥇', '🥈', '🥉'];
  const ai = rankRows?.ai || rankState?.ai || {};
  document.getElementById('view-rank').innerHTML = `
    <div class="grid-2">
      <div class="panel">
        <div class="panel-hd"><h2>🏆 Rank geral</h2><span class="tag">${rows.length} jogador(es)</span></div>
        <div style="padding:6px 10px 14px;overflow:auto">
          ${rows.length ? `<table class="rank-table"><thead><tr><th>#</th><th>Nome</th><th>Pontos</th><th>🖼️</th><th>📥</th><th>🎮</th></tr></thead><tbody>
            ${rows.map((u, i) => `<tr><td class="rank-medal">${medals[i] || (i + 1)}</td><td>${esc(u.name || ('+' + String(u.id).slice(0, 4) + '••••'))}</td><td><b>${u.points}</b></td><td>${u.stickers}</td><td>${u.downloads}</td><td>${u.gamesWon}</td></tr>`).join('')}
          </tbody></table>` : `<p style="padding:10px;color:var(--muted)">Ninguém pontuou ainda. No WhatsApp, crie figurinhas (${esc(p)}f, ${esc(p)}fs, ${esc(p)}fst), baixe vídeos (${esc(p)}b) ou jogue (${esc(p)}jogo).</p>`}
          <div class="btn-row" style="margin-top:10px"><button class="btn" onclick="loadRank()">Atualizar</button><button class="btn" onclick="resetRank()">Zerar ranking</button></div>
        </div>
      </div>
      <div style="display:grid;gap:14px;align-content:start">
        <div class="panel">
          <div class="panel-hd"><h2>🎮 Jogos e pontos</h2></div>
          <div class="form-pad" style="font-size:13px">
            <div><code>${esc(p)}quiz facil|medio|dificil</code> — conta contra o tempo (30s/25s/20s)</div>
            <div><code>${esc(p)}adivinha facil|medio|dificil</code> — número de 1-20 / 1-100 / 1-500</div>
            <div><code>${esc(p)}embaralha facil|medio|dificil</code> — palavra embaralhada com dica</div>
            <div><code>${esc(p)}rank</code> (grupo) · <code>${esc(p)}rank geral</code> · <code>${esc(p)}pontos</code> · <code>${esc(p)}limite</code></div>
            <div style="color:var(--muted)">Pontos: figurinha +5 · som/voz +8 · animada +7 · download +6 · jogos +10/+20/+40 (+25% se responder em até 8s)</div>
          </div>
        </div>
        <div class="panel">
          <div class="panel-hd"><h2>⏱️ Intervalos entre comandos</h2><span class="tag">segundos</span></div>
          <form class="form-pad" onsubmit="saveCooldowns(event)">
            <div class="cd-grid">
              ${[['f', 'Figurinha'], ['fs', 'Fig. com som'], ['fst', 'Fig. com voz'], ['a', 'Animada'], ['b', 'Download'], ['p', 'Pesquisa'], ['ia', 'IA'], ['game', 'Jogos']].map(([k, label]) =>
                `<label>${label} (${esc(p)}${k === 'game' ? 'jogo' : k})<input type="number" min="0" max="600" id="cd_${k}" value="${Number(cd[k])}"/></label>`).join('')}
            </div>
            <small style="color:var(--muted);font-size:11px">Cada pessoa espera esse tempo entre usos do mesmo comando. O aviso de espera aparece uma única vez para não poluir o grupo. Você (dono) não tem intervalo.</small>
            <button class="btn pri" type="submit">Salvar intervalos</button>
          </form>
        </div>
        <div class="note" style="margin:0">🧠 Uso de IA hoje (${esc(ai.day || '')}): <b>${ai.calls || 0}</b> pedidos de <b>${ai.users || 0}</b> pessoa(s).</div>
      </div>
    </div>`;
}

async function resetRank(){
  if (!confirm('Zerar todos os pontos do ranking?')) return;
  try { await api('/api/rank/reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); toast('Ranking zerado.'); void loadRank(); }
  catch (err) { toast(err.message, true); }
}

async function saveCooldowns(e){
  e.preventDefault();
  const cooldowns = {};
  for (const k of ['f', 'fs', 'fst', 'a', 'b', 'p', 'ia', 'game']) cooldowns[k] = Number(document.getElementById('cd_' + k).value);
  try {
    const d = await api('/settings-extra', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cooldowns }) });
    appConfig.settings = d.settings; toast('Intervalos aplicados sem reiniciar!');
  } catch (err) { toast(err.message, true); }
}

// ---------------- IA gratuita (injetado na aba Inteligência IA) ----------------
function renderAiProviders(){
  const view = document.getElementById('view-ai');
  if (!view || document.getElementById('aiFreePanel')) return;
  const s = appConfig.settings || {};
  const box = document.createElement('div');
  box.className = 'panel';
  box.id = 'aiFreePanel';
  box.style.marginTop = '14px';
  box.innerHTML = `
    <div class="panel-hd"><h2>🚀 IA gratuita mais inteligente + limite diário</h2><span class="tag">${providersState.length ? esc(providersState.join(' → ')) : 'motor local'}</span></div>
    <form class="form-pad" onsubmit="saveAiProviders(event)">
      <div class="grid-2" style="gap:12px">
        <label class="fld">Chave Google Gemini (grátis · entende imagens)
          <input id="aiGeminiKey" type="password" autocomplete="off" value="${esc(s.geminiKey || '')}" placeholder="AIza... — gere em aistudio.google.com/apikey"/>
        </label>
        <label class="fld">Chave Groq (grátis · Llama 3.3 70B + visão)
          <input id="aiGroqKey" type="password" autocomplete="off" value="${esc(s.groqKey || '')}" placeholder="gsk_... — gere em console.groq.com/keys"/>
        </label>
        <label class="fld">Limite diário de IA por usuário (0 = ilimitado)
          <input id="aiDailyLimit" type="number" min="0" max="1000" value="${Number(s.aiDailyLimit ?? 25)}"/>
        </label>
        <div style="display:grid;gap:6px;align-content:center">
          <label class="local-check"><input type="checkbox" id="aiOwnerUnlimited" ${s.ownerUnlimited !== false ? 'checked' : ''}/> Eu (dono do número) sem limite</label>
          <label class="local-check"><input type="checkbox" id="aiPollinations" ${s.pollinationsEnabled !== false ? 'checked' : ''}/> Usar Pollinations sem chave como reserva</label>
          <label class="local-check"><input type="checkbox" id="aiCommandsOnly" ${s.commandsOnly !== false ? 'checked' : ''}/> Responder <b>somente a comandos</b> (ignora conversa comum)</label>
        </div>
      </div>
      <small style="color:var(--muted);font-size:11px">Ordem automática: Gemini → Groq → OpenAI → Pollinations → motor local. Os usuários recebem o contador “🧠 IA: X/Y usos hoje”, um alerta quando restam 3 e um aviso ao atingir o limite (renova à meia-noite). A visão da IA detecta o que há na foto do <code>!fs</code>/<code>!fst</code> e cria uma fala divertida — sem escrever texto na figurinha.</small>
      <div class="prov-row">${providersState.map(p => `<span>✓ ${esc(p)}</span>`).join('') || '<span>Somente motor local + pesquisa</span>'}</div>
      <button class="btn pri" type="submit">Salvar IA e limite</button>
    </form>`;
  view.appendChild(box);
}

async function saveAiProviders(e){
  e.preventDefault();
  try {
    const d = await api('/settings-extra', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      geminiKey: document.getElementById('aiGeminiKey').value,
      groqKey: document.getElementById('aiGroqKey').value,
      aiDailyLimit: Number(document.getElementById('aiDailyLimit').value),
      ownerUnlimited: document.getElementById('aiOwnerUnlimited').checked,
      pollinationsEnabled: document.getElementById('aiPollinations').checked,
      commandsOnly: document.getElementById('aiCommandsOnly').checked,
    }) });
    appConfig.settings = d.settings;
    providersState = d.providers || [];
    document.getElementById('aiFreePanel')?.remove();
    renderAiProviders();
    toast('IA gratuita e limite diário aplicados sem reiniciar!');
  } catch (err) { toast(err.message, true); }
}

if (currentPage === 'ai') renderAiProviders();
