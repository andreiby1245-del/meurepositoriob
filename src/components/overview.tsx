'use client';
import { Activity, ArrowRight, ArrowUpRight, Blocks, ChevronRight, CodeXml, Cpu, Download, Layers3, QrCode, SquareTerminal, Zap } from 'lucide-react';
import { activeCommands, type Workspace, type PageId, type Mutate } from '@/lib/model';
import { IconTile, TechMark } from './ui';
import { TerminalPanel } from './terminal';

function MetricArt({ type }: { type: string }) {
  if (type === 'status') return <svg className="metric-art pulse-art" width="81" height="32" viewBox="0 0 83 32" fill="none" aria-hidden="true"><path d="M0 23h18l5-6 7 7 9-18 9 22 7-12 6 7h22" stroke="currentColor" strokeWidth="1.65" strokeLinejoin="round"/></svg>;
  if (type === 'commands') return <div className="metric-art mini-bars" aria-hidden="true">{[6,12,8,17,13,21,17,27,22,29,23,32].map((h,i) => <i style={{height:h}} key={i}/>)}</div>;
  if (type === 'modules') return <Layers3 className="metric-art layers-art" size={43} strokeWidth={1.15}/>;
  return <Cpu className="metric-art cpu-art" size={41} strokeWidth={1.1}/>;
}

export function Overview({
  w,
  waConnected,
  nodeVersion,
  go,
  newCommand,
  download,
  mutate,
  busy,
}: {
  w: Workspace;
  waConnected: boolean;
  nodeVersion: string;
  go: (p: PageId) => void;
  newCommand: () => void;
  download: () => void;
  mutate: Mutate;
  busy: boolean;
}) {
  const stats = [
    { key: 'status', label: 'WhatsApp Web', value: waConnected ? 'Conectado' : 'Modo QR', hint: waConnected ? 'Respondendo ao vivo' : 'Sem API da Meta', icon: Activity, tone: 'lime' },
    { key: 'commands', label: 'Comandos ativos', value: String(activeCommands(w).length).padStart(2, '0'), hint: 'Comandos disponíveis', icon: SquareTerminal, tone: 'blue' },
    { key: 'modules', label: 'Módulos ativos', value: String(w.modules.filter(m => m.enabled).length).padStart(2, '0'), hint: 'Figurinhas, vídeo e busca', icon: Blocks, tone: 'purple' },
    { key: 'runtime', label: 'Ambiente PC', value: 'Node.js', hint: `v${nodeVersion} · Local`, icon: Cpu, tone: 'amber' },
  ];

  return (
    <div className="overview">
      <section className="hero">
        <div className="hero-grid" />
        <div className="hero-art">
          <img
            src="/images/forge-core.webp"
            width="1100"
            height="733"
            alt="Mascote do BotForge: robô de metal grafite com olhos verde-lima sobre uma base modular"
          />
        </div>
        <div className="hero-coordinates" aria-hidden="true">
          <span>+</span>
          <i />
          QR—PC
        </div>
        <div className="hero-cross cross-a" aria-hidden="true">+</div>
        <div className="hero-cross cross-b" aria-hidden="true">+</div>
        <div className="hero-content">
          <div className="hero-kicker">
            <span className="kicker-line" />
            WHATSAPP WEB · QR CODE
          </div>
          <h2>
            Escaneou, funcionou<span>.</span>
          </h2>
          <p>
            Conecte pelo QR Code do WhatsApp Web no PC — sem API da Meta. Crie figurinhas com sua autoria e som, baixe vídeos e pesquise no chat.
          </p>
          <div className="hero-buttons">
            <button className="button primary" onClick={() => go('whatsapp')}>
              <QrCode size={15} />
              Conectar QR Code
              <ArrowRight size={15} />
            </button>
            <button className="button hero-secondary" disabled={busy} onClick={download}>
              <Download size={15} />
              Baixar para PC (.zip)
            </button>
          </div>
        </div>
      </section>

      <div className="metrics">
        {stats.map(s => (
          <article className={`metric metric-${s.tone}`} key={s.key}>
            <div className="metric-label">
              <IconTile icon={s.icon} tone={s.tone} size={15} small />
              <span>{s.label}</span>
            </div>
            <div className="metric-value">
              {s.key === 'status' && <i className="value-dot" />}
              {s.value}
            </div>
            <p>{s.hint}</p>
            <MetricArt type={s.key} />
          </article>
        ))}
      </div>

      <div className="overview-columns">
        <TerminalPanel w={w} mutate={mutate} busy={busy} expand={() => go('terminal')} />
        <section className="panel quick-panel">
          <div className="panel-heading">
            <h2>
              <Zap size={16} />
              Acesso rápido
            </h2>
            <span className="section-index">/ 01</span>
          </div>
          <div className="quick-links">
            <button onClick={() => go('whatsapp')}>
              <IconTile icon={QrCode} tone="lime" />
              <span>
                <strong>Escanear QR Code</strong>
                <small>Vincule seu WhatsApp sem tokens</small>
              </span>
              <ChevronRight size={15} />
            </button>
            <button onClick={newCommand}>
              <IconTile icon={CodeXml} tone="purple" />
              <span>
                <strong>Criar comando</strong>
                <small>Adicione uma nova resposta</small>
              </span>
              <ChevronRight size={15} />
            </button>
            <button onClick={download} disabled={busy}>
              <IconTile icon={Download} tone="amber" />
              <span>
                <strong>Baixar bot para PC</strong>
                <small>Inclui INICIAR-WINDOWS.bat (2 cliques)</small>
              </span>
              <ChevronRight size={15} />
            </button>
          </div>
        </section>
      </div>

      <section className="tool-section">
        <div className="section-heading">
          <div className="heading-title">
            <span className="section-eyebrow">TOOLKIT PARA PC</span>
            <h2>O que seu bot usa na máquina</h2>
          </div>
          <button className="text-link" onClick={() => go('extensions')}>
            Ver extensões
            <ArrowUpRight size={14} />
          </button>
        </div>
        <div className="tool-cards">
          {[
            { id: 'node', name: 'Node.js LTS', desc: 'Roda o bot no seu PC', badge: 'Essencial' },
            { id: 'qr', name: 'Baileys (QR Code)', desc: 'Conexão direta WhatsApp Web', badge: 'Incluso' },
            { id: 'ffmpeg', name: 'FFmpeg', desc: 'Figurinhas animadas e som MP3', badge: 'Mídia' },
          ].map(t => (
            <button className="tool-card" key={t.id} onClick={() => go('extensions')}>
              <TechMark id={t.id} />
              <span>
                <strong>{t.name}</strong>
                <small>{t.desc}</small>
              </span>
              <span className={`tiny-tag ${t.id === 'node' || t.id === 'qr' ? 'green-tag' : ''}`}>{t.badge}</span>
            </button>
          ))}
        </div>
      </section>

      <footer className="content-footer">
        <span>
          <span className="footer-cross">✳</span> Bmax 2.0
        </span>
        <span>
          Painel HTML no PC · WhatsApp Web QR <span className="footer-dot">·</span> v2.0.0
        </span>
      </footer>
    </div>
  );
}
