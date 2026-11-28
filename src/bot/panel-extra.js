/* Bmax 2.0 — abas locais IA + Canais; usa o estado compartilhado de panel.html. */
let aiMessages = [];
let selectedVoiceAudio = null;
let localGroups = [];
let channelDraftId = null;

function boolChecked(value){ return value ? 'checked' : ''; }
function safeAttr(value){ return esc(value ?? ''); }

function renderAi(){
  const s = appConfig.settings || {};
  const voiceNames = {
    natural: 'Natural',
    warm: 'Grave e acolhedora',
    bright: 'Clara e animada',
    calm: 'Calma e suave',
    fun: 'Divertida',
  };
  document.getElementById('view-ai').innerHTML = `
    <div class="grid-2">
      <div class="panel">
        <div class="panel-hd"><h2>🧠 Converse com a IA do ${esc(s.name || 'Bmax 2.0')}</h2><span class="tag">${s.aiEnabled === false ? 'Pausada' : 'Ativa'}</span></div>
        <div class="local-ai-messages" id="localAiMessages">
          ${aiMessages.length ? aiMessages.map(m => `<div class="local-ai-bubble ${m.role}"><small>${m.role === 'bot' ? esc(s.name) : 'Você'}</small><p>${esc(m.text)}</p></div>`).join('') : `
          <div class="local-ai-welcome"><span style="font-size:32px">✨</span><h3>Pergunte em linguagem natural</h3>
            <p>"faz figurinha dessa foto", "baixa esse reel", "o que é energia solar?". A IA entende a intenção, pesquisa e responde com fontes.</p>
          </div>`}
        </div>
        <form class="local-ai-form" onsubmit="askLocalAi(event)">
          <input id="localAiInput" maxlength="400" placeholder="Escreva uma pergunta ou pedido para a IA..." aria-label="Pergunta para a IA"/>
          <button class="btn pri" type="submit">Enviar ↗</button>
        </form>
      </div>
      <div style="display:grid;gap:14px;align-content:start">
        <div class="panel">
          <div class="panel-hd"><h2>⚙️ Ajustes da IA</h2><span class="tag">salva no PC</span></div>
          <form class="form-pad" onsubmit="saveAiConfig(event)">
            <label class="local-check"><input type="checkbox" id="aiEnabled" ${boolChecked(s.aiEnabled !== false)}/> IA ativa — entende pedidos e responde</label>
            <label class="local-check"><input type="checkbox" id="aiNatural" ${boolChecked(s.aiNaturalLanguage !== false)}/> Linguagem natural sem prefixo <small style="color:var(--muted)">(só vale com “Só comandos” desligado em Intervalos &amp; IA grátis)</small></label>
            <label class="local-check"><input type="checkbox" id="aiAutoSearch" ${boolChecked(s.aiAutoSearch !== false)}/> Pesquisar quando não souber responder</label>
            <label class="fld">Chave OpenAI (opcional, sem chave usa IA local + pesquisa)
              <input id="aiOpenaiKey" type="password" autocomplete="off" value="${safeAttr(s.openaiKey || '')}" placeholder="sk-... (opcional)"/>
            </label>
            <button class="btn pri" type="submit">Aplicar ajustes sem reiniciar</button>
          </form>
        </div>
        <div class="panel">
          <div class="panel-hd"><h2>🎙️ Voz do !fst</h2><span class="tag">humanizada</span></div>
          <form class="form-pad" onsubmit="saveAiConfig(event)">
            <label class="local-check"><input type="checkbox" id="voiceHumanized" ${boolChecked(s.voiceHumanized !== false)}/> Humanizar voz (ritmo, timbre, pausas)</label>
            <label class="fld">Estilo de voz
              <select id="voicePreset">${Object.entries(voiceNames).map(([id,name]) => `<option value="${id}" ${s.voicePreset === id ? 'selected' : ''}>${name}</option>`).join('')}</select>
            </label>
            <div class="btn-row"><button class="btn" type="button" onclick="previewLocalVoice()">▶ Ouvir prévia</button><button class="btn pri" type="submit">Salvar voz</button></div>
            <small style="color:var(--muted);font-size:11px">A prévia usa o mesmo processamento do áudio enviado pelo WhatsApp.</small>
          </form>
        </div>
        <div class="note" style="margin:0"><strong>Exemplos no WhatsApp:</strong><br/>"faz figurinha com essa foto" · "baixa esse vídeo: &lt;link&gt;" · "me explica o que é IA" · <code>${esc(s.prefix || '!')}fst Bom dia</code></div>
      </div>
    </div>`;
  const box = document.getElementById('localAiMessages');
  if (box) box.scrollTop = box.scrollHeight;
}

async function askLocalAi(e){
  e.preventDefault();
  const input = document.getElementById('localAiInput');
  const text = input.value.trim();
  if (!text) return;
  aiMessages.push({ role: 'user', text });
  input.value = '';
  aiMessages.push({ role: 'bot', text: 'Pensando e pesquisando...' });
  renderAi();
  try {
    const d = await api('/ai', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ input: text }) });
    aiMessages[aiMessages.length - 1].text = d.reply || 'Sem resposta.';
  } catch (err) {
    aiMessages[aiMessages.length - 1].text = 'Erro: ' + err.message;
  }
  if (aiMessages.length > 50) aiMessages = aiMessages.slice(-50);
  renderAi();
}

async function saveAiConfig(e){
  e.preventDefault();
  const s = appConfig.settings;
  const enabled = document.getElementById('aiEnabled');
  const natural = document.getElementById('aiNatural');
  const autoSearch = document.getElementById('aiAutoSearch');
  const voice = document.getElementById('voicePreset');
  const humanized = document.getElementById('voiceHumanized');
  const keyInput = document.getElementById('aiOpenaiKey');
  const body = {
    ...s,
    aiEnabled: enabled ? enabled.checked : s.aiEnabled !== false,
    aiNaturalLanguage: natural ? natural.checked : s.aiNaturalLanguage !== false,
    aiAutoSearch: autoSearch ? autoSearch.checked : s.aiAutoSearch !== false,
    voicePreset: voice ? voice.value : s.voicePreset || 'natural',
    voiceHumanized: humanized ? humanized.checked : s.voiceHumanized !== false,
    openaiKey: keyInput ? keyInput.value : s.openaiKey || '',
  };
  try {
    const d = await api('/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    appConfig.settings = d.settings;
    renderAi();
    toast('IA e voz atualizadas no bot sem reiniciar!');
  } catch (err) { toast(err.message, true); }
}

async function previewLocalVoice(){
  const voice = document.getElementById('voicePreset');
  const preset = voice ? voice.value : appConfig.settings.voicePreset || 'natural';
  try {
    if (selectedVoiceAudio) { selectedVoiceAudio.pause(); selectedVoiceAudio = null; }
    toast('Gerando prévia de voz...');
    const r = await fetch('/voice', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ preset, text: `Olá! Sou o ${appConfig.settings.name}, criado por ${appConfig.settings.author}. Essa é minha voz humanizada.` }),
    });
    if (!r.ok) { const d = await r.json(); throw new Error(d.error || 'Erro na voz'); }
    const url = URL.createObjectURL(await r.blob());
    selectedVoiceAudio = new Audio(url);
    selectedVoiceAudio.onended = () => { URL.revokeObjectURL(url); selectedVoiceAudio = null; };
    await selectedVoiceAudio.play();
  } catch (err) { toast(err.message, true); }
}

async function loadLocalGroups(){
  try {
    const d = await api('/groups');
    localGroups = d.groups || [];
    if (currentPage === 'channels' && !document.activeElement?.closest('#view-channels')) renderChannels();
  } catch {}
}

function renderChannels(){
  const s = appConfig.settings || {};
  const channels = appConfig.channels || [];
  const selected = s.primaryGroupJid || '';
  const groupOptions = localGroups.map(g => `<option value="${safeAttr(g.id)}" ${g.id === selected ? 'selected' : ''}>${esc(g.subject)} (${esc(g.id)})</option>`).join('');
  const mainGroupName = localGroups.find(g => g.id === selected)?.subject;
  const current = channelDraftId ? channels.find(c => c.id === channelDraftId) : null;

  document.getElementById('view-channels').innerHTML = `
    <div class="grid-2">
      <div style="display:grid;gap:15px;align-content:start">
        <div class="panel">
          <div class="panel-hd"><h2>👥 Grupo principal (origem)</h2><span class="tag">${selected ? 'configurado' : 'obrigatório'}</span></div>
          <form class="form-pad" onsubmit="savePrimaryGroup(event)">
            <p style="margin:0;color:var(--muted);font-size:12px;line-height:1.6">Para proteger seu canal, somente figurinhas com som criadas neste grupo serão encaminhadas. Sem Grupo principal selecionado, <b>nada é publicado automaticamente</b>.</p>
            <label class="fld">Escolha o grupo no WhatsApp conectado
              <select id="primaryGroupSelect" onchange="document.getElementById('primaryGroupJid').value=this.value">
                <option value="">${localGroups.length ? 'Selecione o grupo…' : 'Conecte o WhatsApp primeiro para listar grupos'}</option>
                ${groupOptions}
              </select>
            </label>
            <label class="fld">Ou cole o JID do grupo (termina em @g.us)
              <input id="primaryGroupJid" value="${safeAttr(selected)}" placeholder="120363...@g.us" maxlength="80"/>
            </label>
            <div class="btn-row"><button class="btn pri" type="submit">Salvar Grupo principal</button><button class="btn" type="button" onclick="loadLocalGroups()">↻ Atualizar lista</button></div>
            ${selected ? `<small style="color:#b6ed85">Ativo: ${esc(mainGroupName || selected)}</small>` : ''}
          </form>
        </div>
        <div class="panel">
          <div class="panel-hd"><h2>📢 Canais de destino</h2><span class="tag">${channels.filter(c => c.enabled).length} ativo(s)</span></div>
          <div class="local-channel-list">
            ${channels.length ? channels.map(c => `
              <div class="local-channel-row">
                <div><strong>${esc(c.label)}</strong><small>${esc(c.target)}</small><span class="tag" style="margin-top:5px">${c.enabled ? 'Ativo' : 'Pausado'} · ${Number(c.forwardCount || 0)} envios${c.onlyFromGroups ? ' · Grupo principal' : ' · qualquer chat'}</span></div>
                <div class="btn-row"><button class="btn" onclick="editLocalChannel('${safeAttr(c.id)}')">Editar</button><button class="btn" onclick="toggleLocalChannel('${safeAttr(c.id)}')">${c.enabled ? 'Pausar' : 'Ativar'}</button><button class="btn danger" onclick="deleteLocalChannel('${safeAttr(c.id)}')">Excluir</button></div>
              </div>`).join('') : `<p style="color:var(--muted);font-size:12px;line-height:1.65;padding:16px">Nenhum canal configurado. Adicione um link de Canal do WhatsApp ou um JID @newsletter abaixo.</p>`}
          </div>
        </div>
      </div>
      <div style="display:grid;gap:15px;align-content:start">
        <div class="panel">
          <div class="panel-hd"><h2>${current ? '✏️ Editar canal' : '➕ Adicionar canal'}</h2></div>
          <form class="form-pad" id="localChannelForm" onsubmit="saveLocalChannel(event)">
            <label class="fld">Nome do canal<input id="channelLabel" value="${safeAttr(current?.label || '')}" maxlength="60" placeholder="Ex.: Figurinhas do Andrey" required/></label>
            <label class="fld">Link ou JID do destino
              <input id="channelTarget" value="${safeAttr(current?.target || '')}" maxlength="300" placeholder="https://whatsapp.com/channel/0029Va…" required/>
            </label>
            <label class="local-check"><input id="channelSound" type="checkbox" ${boolChecked(current?.forwardSoundStickers !== false)}/> Encaminhar figurinhas com som (!fs, !fst)</label>
            <label class="local-check"><input id="channelSimple" type="checkbox" ${boolChecked(current?.forwardStickers === true)}/> Encaminhar figurinhas simples (!f, !a)</label>
            <label class="local-check"><input id="channelVideo" type="checkbox" ${boolChecked(current?.forwardVideos === true)}/> Encaminhar vídeos baixados (!b)</label>
            <label class="local-check"><input id="channelGroupOnly" type="checkbox" ${boolChecked(current?.onlyFromGroups !== false)}/> Somente do Grupo principal (recomendado)</label>
            <label class="local-check"><input id="channelCredit" type="checkbox" ${boolChecked(current?.credit !== false)}/> Incluir crédito de quem criou</label>
            <div class="btn-row"><button class="btn pri" type="submit">${current ? 'Salvar canal' : 'Adicionar canal'}</button>${current ? '<button class="btn" type="button" onclick="channelDraftId=null;renderChannels()">Cancelar</button>' : ''}</div>
          </form>
        </div>
        <div class="note" style="margin:0"><strong>Como funciona:</strong><br/>1. Um membro cria figurinha com som no Grupo principal.<br/>2. O bot responde no grupo.<br/>3. O bot publica a mesma figurinha nos canais ativos.<br/><br/>O número do bot deve ter permissão para publicar no Canal.</div>
      </div>
    </div>`;
}

async function savePrimaryGroup(e){
  e.preventDefault();
  const jid = document.getElementById('primaryGroupJid').value.trim();
  try {
    const d = await api('/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...appConfig.settings, primaryGroupJid: jid }) });
    appConfig.settings = d.settings;
    renderChannels();
    toast(jid ? 'Grupo principal salvo! Encaminhamento ativo quando houver canal.' : 'Grupo principal removido. Encaminhamento pausado.');
  } catch (err) { toast(err.message, true); }
}

function editLocalChannel(id){ channelDraftId = id; renderChannels(); document.getElementById('channelLabel')?.focus(); }

async function saveLocalChannel(e){
  e.preventDefault();
  const channel = {
    id: channelDraftId || undefined,
    label: document.getElementById('channelLabel').value.trim(),
    target: document.getElementById('channelTarget').value.trim(),
    forwardSoundStickers: document.getElementById('channelSound').checked,
    forwardStickers: document.getElementById('channelSimple').checked,
    forwardVideos: document.getElementById('channelVideo').checked,
    onlyFromGroups: document.getElementById('channelGroupOnly').checked,
    credit: document.getElementById('channelCredit').checked,
    enabled: true,
  };
  try {
    const d = await api('/channels', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'save', channel }) });
    appConfig = d.config;
    channelDraftId = null;
    renderChannels(); updateChrome();
    toast('Canal salvo no PC — vale no próximo comando, sem reiniciar!');
  } catch (err) { toast(err.message, true); }
}

async function toggleLocalChannel(id){
  try {
    const d = await api('/channels', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'toggle', id }) });
    appConfig = d.config; renderChannels(); updateChrome(); toast('Canal atualizado.');
  } catch (err) { toast(err.message, true); }
}

async function deleteLocalChannel(id){
  if (!confirm('Remover este canal?')) return;
  try {
    const d = await api('/channels', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'delete', id }) });
    appConfig = d.config; channelDraftId = null; renderChannels(); updateChrome(); toast('Canal removido.');
  } catch (err) { toast(err.message, true); }
}
