'use client';
import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  CircleDot,
  Hash,
  Info,
  Link2,
  Megaphone,
  Pencil,
  Plus,
  Radio,
  Send,
  Trash2,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import type { BotChannel, Mutate, Workspace } from '@/lib/model';
import { IconTile, Modal, Status, Toggle } from './ui';

const KIND_LABEL: Record<BotChannel['type'], string> = {
  newsletter: 'Canal do WhatsApp',
  group: 'Grupo',
  user: 'Conversa privada',
  invite: 'Link de convite',
  name: 'Nome do canal',
};

type Draft = {
  id?: string;
  label: string;
  target: string;
  forwardSoundStickers: boolean;
  forwardStickers: boolean;
  forwardVideos: boolean;
  onlyFromGroups: boolean;
  credit: boolean;
  enabled: boolean;
};

const emptyDraft: Draft = {
  label: '',
  target: '',
  forwardSoundStickers: true,
  forwardStickers: false,
  forwardVideos: false,
  onlyFromGroups: true,
  credit: true,
  enabled: true,
};

function guessKind(target: string): BotChannel['type'] {
  const value = target.trim();
  if (/@newsletter$/i.test(value)) return 'newsletter';
  if (/@g\.us$/i.test(value)) return 'group';
  if (/@s\.whatsapp\.net$/i.test(value)) return 'user';
  if (/chat\.whatsapp\.com|whatsapp\.com\/channel/i.test(value)) return 'invite';
  return 'name';
}

export function ChannelsPage({
  w,
  mutate,
  busy,
}: {
  w: Workspace;
  mutate: Mutate;
  busy: boolean;
}) {
  const [editing, setEditing] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<BotChannel | null>(null);
  const [error, setError] = useState('');
  const [groupDraft, setGroupDraft] = useState(w.settings.primaryGroupJid || '');
  const [groups, setGroups] = useState<Array<{ id: string; subject: string }>>([]);
  const [groupsLoading, setGroupsLoading] = useState(false);

  async function refreshGroups() {
    setGroupsLoading(true);
    try {
      const res = await fetch('/api/whatsapp?groups=1', { cache: 'no-store' });
      const data = await res.json();
      if (res.ok && Array.isArray(data.groups)) setGroups(data.groups);
    } catch {} finally { setGroupsLoading(false); }
  }

  useEffect(() => { void refreshGroups(); }, []);

  const channels = w.channels ?? [];
  const activeCount = channels.filter(c => c.enabled).length;
  const totalForwards = channels.reduce((sum, c) => sum + (c.forwardCount || 0), 0);
  const guessed = useMemo(() => (editing ? guessKind(editing.target) : null), [editing]);

  async function save() {
    if (!editing) return;
    setError('');
    if (!editing.label.trim()) { setError('Dê um nome para identificar o canal.'); return; }
    if (!editing.target.trim()) { setError('Informe o link do canal, o JID ou o nome exato.'); return; }
    const ok = await mutate({
      type: 'channel.save',
      channel: {
        id: editing.id,
        label: editing.label.trim(),
        target: editing.target.trim(),
        forwardSoundStickers: editing.forwardSoundStickers,
        forwardStickers: editing.forwardStickers,
        forwardVideos: editing.forwardVideos,
        onlyFromGroups: editing.onlyFromGroups,
        credit: editing.credit,
        enabled: editing.enabled,
      },
    });
    if (ok) setEditing(null);
  }

  return (
    <div className="channels-layout">
      <section className="channels-main">
        <div className="channels-hero">
          <div className="channels-hero-text">
            <span className="section-eyebrow">ENCAMINHAMENTO AUTOMÁTICO</span>
            <h2>
              Figurinha com som criada em grupo <ArrowRight size={18} /> direto no seu Canal
            </h2>
            <p>
              Quando alguém do <strong>Grupo principal</strong> criar uma figurinha com som usando <code>{w.settings.prefix}fs</code> ou{' '}
              <code>{w.settings.prefix}fst</code>, o bot tenta publicar nos destinos ativos abaixo — com crédito de quem criou.
            </p>
          </div>
          <div className="channels-hero-stats">
            <div>
              <span>Canais ativos</span>
              <strong>{String(activeCount).padStart(2, '0')}</strong>
            </div>
            <div>
              <span>Encaminhamentos</span>
              <strong>{String(totalForwards).padStart(2, '0')}</strong>
            </div>
          </div>
        </div>

        <section className="panel channel-source-panel">
          <div className="panel-heading"><h2><Users size={17}/>Grupo principal (origem)</h2>
            <span className={`tiny-tag ${w.settings.primaryGroupJid ? 'green-tag' : 'amber-tag'}`}>
              {w.settings.primaryGroupJid ? 'Configurado' : 'Pendente'}
            </span>
          </div>
          <div className="form-body compact">
            <p className="field-help">Somente figurinhas com som criadas neste grupo serão encaminhadas. Sem Grupo principal, nada é publicado automaticamente.</p>
            <div className="field-row">
              <label className="field">Escolha um grupo conectado
                <select value={groups.some(g => g.id === groupDraft) ? groupDraft : ''} onChange={e => setGroupDraft(e.target.value)}>
                  <option value="">{groupsLoading ? 'Carregando grupos...' : groups.length ? 'Selecione o grupo...' : 'Conecte o WhatsApp para listar grupos'}</option>
                  {groups.map(g => <option key={g.id} value={g.id}>{g.subject}</option>)}
                </select>
              </label>
              <label className="field">Ou informe o JID manualmente
                <input value={groupDraft} onChange={e => setGroupDraft(e.target.value)} placeholder="120363...@g.us" maxLength={80}/>
              </label>
            </div>
            <div className="btn-row" style={{ display: 'flex', gap: 9, flexWrap: 'wrap' }}>
              <button type="button" className="button primary" disabled={busy || groupDraft === (w.settings.primaryGroupJid || '')} onClick={() => void mutate({ type: 'settings', settings: { ...w.settings, primaryGroupJid: groupDraft } })}>Salvar Grupo principal</button>
              <button type="button" className="button secondary" disabled={groupsLoading} onClick={() => void refreshGroups()}>Atualizar lista de grupos</button>
            </div>
            {w.settings.primaryGroupJid && <small className="field-help">Ativo: {groups.find(g => g.id === w.settings.primaryGroupJid)?.subject || w.settings.primaryGroupJid}</small>}
          </div>
        </section>

        <div className="panel channels-list-panel">
          <div className="panel-heading">
            <h2>
              <Megaphone size={17} />
              Meus canais
            </h2>
            <button className="button primary" onClick={() => { setError(''); setEditing({ ...emptyDraft }); }}>
              <Plus size={15} />
              Adicionar canal
            </button>
          </div>

          {channels.length === 0 ? (
            <div className="channels-empty">
              <span className="channels-empty-icon">
                <Radio size={26} />
              </span>
              <h3>Nenhum canal configurado ainda</h3>
              <p>
                Adicione o primeiro destino para começar. Você pode colar o link do canal do WhatsApp
                (<code>https://whatsapp.com/channel/…</code>), o convite de um grupo, o JID ou apenas o nome.
              </p>
              <button className="button primary" onClick={() => { setError(''); setEditing({ ...emptyDraft }); }}>
                <Plus size={15} />
                Adicionar meu primeiro canal
              </button>
            </div>
          ) : (
            <ul className="channel-rows">
              {channels.map(channel => (
                <li key={channel.id} className={`channel-row ${channel.enabled ? '' : 'muted'}`}>
                  <span className="channel-avatar" aria-hidden="true">
                    {channel.type === 'group' ? <Users size={16} /> : channel.type === 'user' ? <CircleDot size={16} /> : <Megaphone size={16} />}
                  </span>
                  <div className="channel-info">
                    <div className="channel-title">
                      <strong>{channel.label}</strong>
                      <span className="tiny-tag">{KIND_LABEL[channel.type]}</span>
                      {channel.resolvedJid && <span className="tiny-tag green-tag">Pronto</span>}
                    </div>
                    <code className="channel-target">{channel.target}</code>
                    <div className="channel-flags">
                      {channel.forwardSoundStickers && (
                        <span className="channel-flag">
                          <Volume2 size={11} /> Figurinha com som
                        </span>
                      )}
                      {channel.forwardStickers && <span className="channel-flag">Figurinha simples</span>}
                      {channel.forwardVideos && <span className="channel-flag">Vídeos baixados</span>}
                      <span className="channel-flag ghost">
                        {channel.onlyFromGroups ? 'Somente grupos' : 'Grupos e conversas'}
                      </span>
                      {channel.forwardCount > 0 && (
                        <span className="channel-flag ghost">
                          <Send size={11} /> {channel.forwardCount} enviados
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="channel-actions">
                    <Toggle
                      checked={channel.enabled}
                      disabled={busy}
                      label={`${channel.enabled ? 'Pausar' : 'Ativar'} canal ${channel.label}`}
                      onChange={() => void mutate({ type: 'channel.toggle', id: channel.id })}
                    />
                    <button
                      className="icon-button"
                      aria-label={`Editar ${channel.label}`}
                      title="Editar canal"
                      onClick={() => {
                        setError('');
                        setEditing({
                          id: channel.id,
                          label: channel.label,
                          target: channel.target,
                          forwardSoundStickers: channel.forwardSoundStickers,
                          forwardStickers: channel.forwardStickers,
                          forwardVideos: channel.forwardVideos,
                          onlyFromGroups: channel.onlyFromGroups,
                          credit: channel.credit,
                          enabled: channel.enabled,
                        });
                      }}
                    >
                      <Pencil size={15} />
                    </button>
                    <button
                      className="icon-button danger-hover"
                      aria-label={`Remover ${channel.label}`}
                      title="Remover canal"
                      onClick={() => setRemoving(channel)}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <aside className="channels-aside">
        <section className="panel channel-flow">
          <div className="panel-heading">
            <h2>
              <Send size={16} />
              Como funciona
            </h2>
          </div>
          <ol className="flow-steps">
            <li>
              <span className="flow-num">1</span>
              <div>
                <strong>Alguém cria no grupo</strong>
                <small>
                  Membro envia <code>{w.settings.prefix}fs</code> com um vídeo curto ou <code>{w.settings.prefix}fst texto</code>.
                </small>
              </div>
            </li>
            <li>
              <span className="flow-num">2</span>
              <div>
                <strong>O bot gera a figurinha</strong>
                <small>WebP animado + áudio Opus com sua autoria nos metadados.</small>
              </div>
            </li>
            <li>
              <span className="flow-num">3</span>
              <div>
                <strong>Responde no grupo</strong>
                <small>Quem pediu recebe a figurinha com som na hora.</small>
              </div>
            </li>
            <li>
              <span className="flow-num">4</span>
              <div>
                <strong>Publica no canal</strong>
                <small>O mesmo conteúdo é encaminhado para cada canal ativo, com crédito.</small>
              </div>
            </li>
          </ol>
        </section>

        <section className="panel channel-help">
          <div className="panel-heading">
            <h2>
              <Info size={16} />
              Onde pegar o destino
            </h2>
          </div>
          <ul className="help-list">
            <li>
              <IconTile icon={Megaphone} tone="lime" size={14} small />
              <div>
                <strong>Canal do WhatsApp</strong>
                <small>Abra o canal → toque no nome → “Compartilhar” → copie o link <code>whatsapp.com/channel/…</code></small>
              </div>
            </li>
            <li>
              <IconTile icon={Users} tone="blue" size={14} small />
              <div>
                <strong>Grupo</strong>
                <small>Use o link de convite <code>chat.whatsapp.com/…</code> ou o JID <code>…@g.us</code>.</small>
              </div>
            </li>
            <li>
              <IconTile icon={Hash} tone="purple" size={14} small />
              <div>
                <strong>JID direto</strong>
                <small>Formato <code>120363…@newsletter</code> — o bot envia direto, sem convite.</small>
              </div>
            </li>
          </ul>
          <p className="help-foot">
            O número do bot precisa ser <strong>admin do canal</strong> (ou membro do grupo) para publicar.
          </p>
        </section>
      </aside>

      {editing && (
        <Modal
          title={editing.id ? 'Editar canal' : 'Adicionar canal'}
          subtitle="Escolha para onde as figurinhas com som serão encaminhadas automaticamente."
          close={() => setEditing(null)}
        >
          <div className="form-body compact">
            <label className="field">
              Nome de identificação
              <input
                data-autofocus
                value={editing.label}
                onChange={e => setEditing(d => (d ? { ...d, label: e.target.value } : d))}
                placeholder="Ex.: Canal de Figurinhas"
                maxLength={60}
              />
            </label>

            <label className="field">
              Destino (link, JID ou nome do canal)
              <input
                value={editing.target}
                onChange={e => setEditing(d => (d ? { ...d, target: e.target.value } : d))}
                placeholder="https://whatsapp.com/channel/0029Va…"
                maxLength={300}
              />
              {editing.target.trim() && guessed && (
                <small>
                  <Link2 size={11} style={{ verticalAlign: -1 }} /> Detectado: <strong>{KIND_LABEL[guessed]}</strong>
                </small>
              )}
            </label>

            <div className="channel-modal-flags">
              <span className="field-legend">O que encaminhar</span>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={editing.forwardSoundStickers}
                  onChange={e => setEditing(d => (d ? { ...d, forwardSoundStickers: e.target.checked } : d))}
                />
                <span>
                  Figurinhas com som <code>{w.settings.prefix}fs</code> <code>{w.settings.prefix}fst</code>
                </span>
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={editing.forwardStickers}
                  onChange={e => setEditing(d => (d ? { ...d, forwardStickers: e.target.checked } : d))}
                />
                <span>
                  Figurinhas simples <code>{w.settings.prefix}f</code> <code>{w.settings.prefix}a</code>
                </span>
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={editing.forwardVideos}
                  onChange={e => setEditing(d => (d ? { ...d, forwardVideos: e.target.checked } : d))}
                />
                <span>
                  Vídeos baixados <code>{w.settings.prefix}b</code>
                </span>
              </label>

              <span className="field-legend">Regras</span>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={editing.onlyFromGroups}
                  onChange={e => setEditing(d => (d ? { ...d, onlyFromGroups: e.target.checked } : d))}
                />
                <span>Só encaminhar quando criado em <strong>grupo</strong></span>
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={editing.credit}
                  onChange={e => setEditing(d => (d ? { ...d, credit: e.target.checked } : d))}
                />
                <span>Enviar legenda com crédito de quem criou</span>
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={editing.enabled}
                  onChange={e => setEditing(d => (d ? { ...d, enabled: e.target.checked } : d))}
                />
                <span>Canal ativo</span>
              </label>
            </div>

            {error && <div className="form-error">{error}</div>}
          </div>

          <div className="modal-footer">
            <button className="button secondary" onClick={() => setEditing(null)} disabled={busy}>
              Cancelar
            </button>
            <button className="button primary" onClick={() => void save()} disabled={busy}>
              {busy ? 'Salvando…' : editing.id ? 'Salvar canal' : 'Adicionar canal'}
            </button>
          </div>
        </Modal>
      )}

      {removing && (
        <Modal
          title="Remover canal?"
          subtitle={`“${removing.label}” deixará de receber os encaminhamentos automáticos.`}
          close={() => setRemoving(null)}
        >
          <div className="delete-note">
            <X size={18} />
            <p>Você pode adicionar o canal de novo depois. Se quiser apenas pausar, use o botão de ativar/desativar na lista.</p>
          </div>
          <div className="modal-footer">
            <button className="button secondary" onClick={() => setRemoving(null)} disabled={busy}>
              Cancelar
            </button>
            <button
              className="button danger"
              disabled={busy}
              onClick={async () => {
                const ok = await mutate({ type: 'channel.delete', id: removing.id });
                if (ok) setRemoving(null);
              }}
            >
              <Trash2 size={14} />
              Remover canal
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
