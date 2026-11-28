'use client';
import { useState } from 'react';
import {
  CheckCircle2,
  Download,
  Info,
  KeyRound,
  LogOut,
  Power,
  QrCode,
  RefreshCw,
  Smartphone,
  Sparkles,
  Wifi,
} from 'lucide-react';
import type { Workspace } from '@/lib/model';
import type { WhatsAppStateSnapshot } from '@/bot/wa-client.mjs';
import { Status } from './ui';

export function WhatsAppQrPage({
  w,
  wa,
  waBusy,
  onAction,
  download,
  exporting,
}: {
  w: Workspace;
  wa: WhatsAppStateSnapshot;
  waBusy: boolean;
  onAction: (action: 'connect' | 'disconnect' | 'reset' | 'pair', phone?: string) => Promise<void>;
  download: () => void;
  exporting: boolean;
}) {
  const [phoneInput, setPhoneInput] = useState(w.settings.pairingPhone || '');
  const digits = phoneInput.replace(/\D/g, '');
  const phoneValid = /^\d{10,15}$/.test(digits);

  const isConnected = wa.status === 'connected';
  const isQr = wa.status === 'qr' && Boolean(wa.qrDataUrl);
  const isConnecting = wa.status === 'connecting';

  return (
    <div className="wa-layout">
      <section className="panel wa-qr-panel">
        <div className="panel-heading">
          <h2>
            <QrCode size={17} />
            WhatsApp Web via QR Code
          </h2>
          <Status muted={!isConnected}>
            {isConnected
              ? 'Conectado'
              : isQr
              ? 'Aguardando leitura'
              : isConnecting
              ? 'Gerando QR...'
              : 'Desconectado'}
          </Status>
        </div>

        <div className="wa-qr-body">
          <div className={`wa-stage ${isConnected ? 'is-connected' : ''}`}>
            {isConnected ? (
              <div className="wa-connected-box">
                <span className="wa-connected-icon">
                  <CheckCircle2 size={34} />
                </span>
                <h3>Aparelho vinculado com sucesso!</h3>
                <p>
                  {wa.phone ? (
                    <>
                      Número conectado: <strong>{wa.phone}</strong>
                    </>
                  ) : (
                    'Sessão ativa via WhatsApp Web.'
                  )}
                  {wa.userName ? ` · ${wa.userName}` : ''}
                </p>
                <div className="wa-stats-inline">
                  <span>
                    <b>{wa.messagesHandled}</b> comandos respondidos
                  </span>
                  <span>
                    Prefixo ativo: <code>{w.settings.prefix}</code>
                  </span>
                </div>
              </div>
            ) : isQr && wa.qrDataUrl ? (
              <div className="wa-qr-frame-wrap">
                <div className="wa-qr-frame">
                  <img
                    src={wa.qrDataUrl}
                    width={256}
                    height={256}
                    alt="QR Code do WhatsApp Web pronto para escanear"
                  />
                </div>
                <span className="wa-qr-caption">
                  Aponte a câmera do WhatsApp em <b>Aparelhos conectados</b>. O código renova sozinho se expirar.
                </span>
              </div>
            ) : isConnecting ? (
              <div className="wa-empty-box">
                <RefreshCw size={28} className="spin-icon" />
                <h3>Conectando ao WhatsApp Web...</h3>
                <p>Preparando o QR Code seguro para o seu aparelho (leva cerca de 1 a 2 segundos).</p>
              </div>
            ) : (
              <div className="wa-empty-box">
                <QrCode size={36} />
                <h3>Pronto para gerar seu QR Code</h3>
                <p>
                  {wa.lastError ||
                    'Clique no botão abaixo para gerar o QR Code na hora — sem API da Meta, sem tokens e sem webhook.'}
                </p>
                <button
                  type="button"
                  className="button primary"
                  disabled={waBusy}
                  onClick={() => void onAction('connect', digits || undefined)}
                >
                  <QrCode size={15} />
                  {waBusy ? 'Iniciando...' : phoneValid ? 'Gerar QR + código' : 'Gerar QR Code agora'}
                </button>
              </div>
            )}
          </div>

          <div className="wa-actions-bar">
            {!isConnected && (
              <button
                type="button"
                className="button primary"
                disabled={waBusy}
                onClick={() => void onAction('connect', digits || undefined)}
              >
                <RefreshCw size={14} />
                {isQr ? 'Conectar com o número' : phoneValid ? 'Gerar QR + código' : 'Gerar QR Code'}
              </button>
            )}
            {(isConnected || isQr || isConnecting) && (
              <button
                type="button"
                className="button secondary"
                disabled={waBusy}
                onClick={() => void onAction('disconnect')}
              >
                <Power size={14} />
                Pausar conexão
              </button>
            )}
            <button
              type="button"
              className="button secondary"
              disabled={waBusy}
              onClick={() => void onAction('reset', digits || undefined)}
            >
              <LogOut size={14} />
              Trocar número / Novo QR
            </button>
          </div>

          {!isConnected && (
            <div className="wa-pairing-box">
              <div className="wa-pairing-heading">
                <KeyRound size={17} />
                <div>
                  <strong>Código de pareamento: alternativa ao QR</strong>
                  <p>Digite seu número uma vez (DDI + DDD). Quando o QR aparecer, o bot solicitará automaticamente seu código de 8 caracteres.</p>
                </div>
              </div>
              <form
                className="wa-pairing-form"
                onSubmit={e => {
                  e.preventDefault();
                  if (phoneValid) void onAction('pair', digits);
                }}
              >
                <input
                  type="tel"
                  inputMode="numeric"
                  value={phoneInput}
                  onChange={e => setPhoneInput(e.target.value)}
                  placeholder="DDI + DDD + número (ex: 5511999999999)"
                  aria-label="Número para gerar código com DDI e DDD"
                  maxLength={20}
                />
                <button type="submit" className="button secondary" disabled={waBusy || !phoneValid}>
                  {wa.pairingCode ? 'Renovar código' : 'Gerar código'}
                </button>
              </form>
              {!phoneValid && (
                <p className="wa-pairing-hint">O QR funciona sem número. O código só pode ser solicitado ao WhatsApp quando você informar DDI + DDD + telefone.</p>
              )}
              {wa.pairingCode && (
                <div className="wa-pairing-code" role="status">
                  <span>CÓDIGO PARA DIGITAR NO CELULAR</span>
                  <strong>{wa.pairingCode}</strong>
                  <small>WhatsApp → Aparelhos conectados → Conectar um aparelho → Conectar com número</small>
                </div>
              )}
              {wa.pairingError && <p className="wa-pairing-error" role="alert">{wa.pairingError} O QR continua disponível.</p>}
            </div>
          )}
        </div>
      </section>

      <aside className="wa-aside">
        <section className="panel wa-steps-card">
          <div className="panel-heading">
            <h2>
              <Smartphone size={16} />
              Como escanear e testar
            </h2>
            <span className="section-index">3 PASSOS</span>
          </div>
          <ol className="wa-step-list">
            <li>
              <strong>Abra os Aparelhos conectados</strong>
              <span>No WhatsApp do celular, toque no menu (⋮ ou Configurações) → Aparelhos conectados → Conectar aparelho.</span>
            </li>
            <li>
              <strong>Escaneie o QR Code</strong>
              <span>Aponte para o código ao lado. A sessão fica salva para reconectar automaticamente.</span>
            </li>
            <li>
              <strong>Teste até na conversa com você mesmo</strong>
              <span>
                Envie <code>{w.settings.prefix}menu</code>, foto com <code>{w.settings.prefix}f</code>, vídeo curto com{' '}
                <code>{w.settings.prefix}fs</code> ou <code>{w.settings.prefix}fst texto</code>, link de Reels/TikTok/YouTube com{' '}
                <code>{w.settings.prefix}b</code>, e pesquise com <code>{w.settings.prefix}p</code>.
              </span>
            </li>
          </ol>
        </section>

        <section className="panel wa-pc-card">
          <div className="wa-pc-top">
            <Sparkles size={17} />
            <div>
              <h3>Deixar rodando direto no seu PC</h3>
              <p>
                Baixe o pacote independente com <code>INICIAR-WINDOWS.bat</code>: dê 2 cliques no Windows, escaneie o QR Code em{' '}
                <code>127.0.0.1:3001</code> e pronto — sem precisar de PostgreSQL nem da API Meta.
              </p>
            </div>
          </div>
          <button type="button" className="button primary full-btn" disabled={exporting} onClick={download}>
            <Download size={15} />
            {exporting ? 'Gerando pacote...' : 'Baixar bot pronto para PC (.zip)'}
          </button>
          <a
            href="/api/export"
            download="bmax-2.0-whatsapp-pc.zip"
            className="text-link"
            style={{ justifyContent: 'center', fontSize: '11.5px' }}
          >
            Ou clique aqui para baixar pelo link direto (.zip)
          </a>
        </section>

        <section className="panel wa-events-card">
          <div className="panel-heading">
            <h2>
              <Wifi size={15} />
              Atividade do WhatsApp
            </h2>
            <span className="section-index">{wa.recentEvents.length}</span>
          </div>
          <div className="wa-event-list">
            {wa.recentEvents.length === 0 ? (
              <p className="wa-event-empty">Gere o QR Code acima para acompanhar a conexão e os comandos recebidos.</p>
            ) : (
              wa.recentEvents.slice(-6).reverse().map(ev => (
                <div className="wa-event-row" key={ev.id}>
                  <span className={`wa-level level-${ev.level}`}>{ev.level}</span>
                  <span>{ev.text}</span>
                </div>
              ))
            )}
          </div>
        </section>

        <div className="note compact-note">
          <Info size={16} />
          <div>
            <strong>Uso recomendado no WhatsApp Web</strong>
            <p>
              Funciona como um aparelho conectado (Baileys), igual ao estilo do Aleatory MD. Use de forma pessoal/moderada e evite disparos em massa (spam) para proteger seu número.
            </p>
          </div>
        </div>
      </aside>
    </div>
  );
}
