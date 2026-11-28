'use client';
import { useState } from 'react';
import { ArrowRight, Fingerprint, Globe2, Hash, MessageSquare, QrCode, Save, SlidersHorizontal, UserRound } from 'lucide-react';
import { zones, type Workspace, type Mutate, type BotSettings } from '@/lib/model';
import type { WhatsAppStateSnapshot } from '@/bot/wa-client.mjs';
import { ForgeMark } from './ui';

export function BotSettingsPage({
  w,
  wa,
  mutate,
  busy,
  openQr,
}: {
  w: Workspace;
  wa: WhatsAppStateSnapshot;
  mutate: Mutate;
  busy: boolean;
  openQr: () => void;
}) {
  const [draft, setDraft] = useState<BotSettings>({ ...w.settings });
  const changed = JSON.stringify(draft) !== JSON.stringify(w.settings);
  const set = (key: keyof BotSettings, value: string) => setDraft(v => ({ ...v, [key]: value }));

  return (
    <div className="settings-layout">
      <form
        className="panel settings-form"
        onSubmit={async e => {
          e.preventDefault();
          await mutate({ type: 'settings', settings: draft });
        }}
      >
        <div className="panel-heading">
          <h2>
            <SlidersHorizontal size={17} />
            Configurações do bot
          </h2>
          {changed && <span className="tiny-tag amber-tag">Não salvo</span>}
        </div>
        <div className="form-body">
          <div className="form-section-label">
            <Fingerprint size={15} />
            IDENTIDADE E AUTORIA NAS FIGURINHAS
          </div>
          <div className="field-row">
            <label className="field">
              Nome do bot (Pacote de figurinhas)
              <input data-autofocus value={draft.name} onChange={e => set('name', e.target.value)} maxLength={40} required placeholder="Nome do seu bot" />
            </label>
            <label className="field">
              Sua autoria (Criador da figurinha)
              <input value={draft.author} onChange={e => set('author', e.target.value)} maxLength={60} required placeholder="Seu nome ou apelido" />
            </label>
          </div>
          <p className="field-help standalone">
            Toda figurinha gerada com <code>{draft.prefix || '!'}f</code>, <code>{draft.prefix || '!'}fs</code> ou{' '}
            <code>{draft.prefix || '!'}a</code> grava o nome do seu bot e a sua autoria nos metadados do WhatsApp.
            Qualquer mudança salva aqui <strong>sincroniza automaticamente</strong> na estrutura do bot.
          </p>
          <div className="form-divider" />
          <div className="form-section-label">
            <MessageSquare size={15} />
            COMPORTAMENTO
          </div>
          <div className="field-row prefix-row">
            <label className="field">
              Prefixo
              <input className="mono" value={draft.prefix} onChange={e => set('prefix', e.target.value)} maxLength={3} required aria-describedby="prefix-help" />
            </label>
            <label className="field">
              Fuso horário
              <select value={draft.timezone} onChange={e => set('timezone', e.target.value)}>
                {zones.map(z => (
                  <option key={z}>{z}</option>
                ))}
              </select>
            </label>
          </div>
          <p className="field-help standalone" id="prefix-help">
            Use de 1 a 3 símbolos. Por exemplo: <code>!</code>, <code>/</code> ou <code>.</code>
          </p>
          <label className="field greeting-field">
            Mensagem de saudação
            <textarea rows={3} value={draft.greeting} onChange={e => set('greeting', e.target.value)} maxLength={500} required />
            <small>
              Disponível nas respostas por meio de <code>{'{{saudacao}}'}</code>.
            </small>
          </label>
          <div className="form-divider" />
          <div className="form-section-label">
            <Globe2 size={15} />
            CHAVES OPCIONAIS (avançado)
          </div>
          <label className="field">
            Brave Search API Key (opcional — melhora !p)
            <input
              type="password"
              autoComplete="off"
              placeholder="Deixe vazio para busca Google/Web sem chave"
              value={draft.braveKey || ''}
              onChange={e => set('braveKey', e.target.value)}
              maxLength={200}
            />
            <small>Sem chave, <code>{draft.prefix || '!'}p</code> já busca na web estilo Google + Wikipédia + notícias.</small>
          </label>
          <label className="field">
            Caminho do cookies.txt do yt-dlp (opcional — Instagram privado)
            <input
              placeholder="Ex.: C:\\Users\\voce\\cookies.txt"
              value={draft.cookiesFile || ''}
              onChange={e => set('cookiesFile', e.target.value)}
              maxLength={300}
            />
            <small>Só necessário se o Instagram pedir login. Reels/TikTok/YouTube públicos funcionam sem cookies.</small>
          </label>
        </div>
        <div className="form-footer">
          <span>{changed ? 'Alterações pendentes' : 'Configurações salvas'}</span>
          <button className="button primary" disabled={!changed || busy}>
            <Save size={15} />
            {busy ? 'Salvando...' : 'Salvar alterações'}
          </button>
        </div>
      </form>

      <aside className="settings-aside">
        <section className="panel identity-card">
          <div className="identity-banner">
            <div className="identity-grid" />
            <ForgeMark size={54} />
            <span className="tiny-tag">PRÉVIA</span>
          </div>
          <div className="identity-body">
            <span className="section-eyebrow">BOT IDENTITY</span>
            <h2>{draft.name || 'Seu bot'}</h2>
            <p>
              <UserRound size={14} />
              {draft.author || 'Sua autoria'}
            </p>
            <div className="identity-details">
              <span>
                <Hash size={13} />
                Prefixo <code>{draft.prefix || '—'}</code>
              </span>
              <span>
                <Globe2 size={13} />
                WhatsApp QR
              </span>
            </div>
            <div className="chat-preview">
              <MessageSquare size={14} />
              <p>{draft.greeting || 'Sua mensagem de saudação'}</p>
            </div>
          </div>
        </section>

        <section className="panel connection-card">
          <div className="connection-title">
            <QrCode size={17} />
            <h3>WhatsApp Web</h3>
            <span className={`tiny-tag ${wa.status === 'connected' ? 'green-tag' : ''}`}>
              {wa.status === 'connected' ? 'Conectado' : 'Via QR Code'}
            </span>
          </div>
          <p>
            {wa.status === 'connected'
              ? `Aparelho ativo${wa.phone ? ' (' + wa.phone + ')' : ''}. Suas alterações aqui valem na hora!`
              : 'Sem cadastro na API Meta: conecte escaneando o QR Code aqui no painel ou no pacote para PC.'}
          </p>
          <button type="button" className="text-link" onClick={openQr}>
            {wa.status === 'connected' ? 'Gerenciar sessão QR' : 'Gerar QR Code agora'}
            <ArrowRight size={14} />
          </button>
        </section>
      </aside>
    </div>
  );
}
