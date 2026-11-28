'use client';
import { ArrowRight, Brain, CodeXml, Cpu, Film, Gamepad2, Image, Info, MessageSquareText, Search, Wrench, type LucideIcon } from 'lucide-react';
import type { ModuleId, Mutate, Workspace } from '@/lib/model';
import { IconTile, Toggle } from './ui';

const art: Record<ModuleId, { icon: LucideIcon; tone: string }> = {
  core: { icon: Cpu, tone: 'lime' },
  utilities: { icon: Wrench, tone: 'blue' },
  replies: { icon: MessageSquareText, tone: 'purple' },
  multimedia: { icon: Image, tone: 'purple' },
  download: { icon: Film, tone: 'blue' },
  search: { icon: Search, tone: 'lime' },
  ai: { icon: Brain, tone: 'lime' },
  games: { icon: Gamepad2, tone: 'purple' },
};

export function ModulesPage({ w, mutate, busy, commands }: { w: Workspace; mutate: Mutate; busy: boolean; commands: (id: ModuleId) => void }) {
  return (
    <div>
      <div className="subsection-line">
        <span className="section-eyebrow">BIBLIOTECA DE MÓDULOS</span>
        <span className="counter-pill">
          {w.modules.filter(m => m.enabled).length} de {w.modules.length} ativos
        </span>
      </div>
      <div className="module-grid">
        {w.modules.map((m, i) => (
          <article className={`panel module-card ${m.enabled ? '' : 'module-muted'}`} key={m.id}>
            <div className="module-card-top">
              <IconTile icon={art[m.id].icon} tone={art[m.id].tone} size={23} />
              <span className="module-id">MOD / {String(i + 1).padStart(2, '0')}</span>
            </div>
            <h2>{m.name}</h2>
            <p>{m.description}</p>
            <div className="module-commands">
              {w.commands
                .filter(c => c.module === m.id)
                .slice(0, 5)
                .map(c => (
                  <code key={c.id}>
                    {w.settings.prefix}
                    {c.name}
                  </code>
                ))}
            </div>
            <div className="module-toggle">
              <span>
                <i className={`status-dot ${m.enabled ? '' : 'off'}`} />
                {m.enabled ? 'Módulo ativo' : 'Módulo pausado'}
              </span>
              <Toggle
                checked={m.enabled}
                disabled={busy}
                label={`${m.enabled ? 'Pausar' : 'Ativar'} módulo ${m.name}`}
                onChange={() => void mutate({ type: 'module.toggle', id: m.id })}
              />
            </div>
            <button className="module-detail" onClick={() => commands(m.id)}>
              <CodeXml size={15} />
              {w.commands.filter(c => c.module === m.id).length} comandos
              <ArrowRight size={14} />
            </button>
          </article>
        ))}
      </div>
      <div className="note">
        <Info size={17} />
        <div>
          <strong>Figurinhas com autoria, resposta no chat e som</strong>
          <p>
            Atalhos: <code>{w.settings.prefix}f</code> figurinha · <code>{w.settings.prefix}a</code> animar ·{' '}
            <code>{w.settings.prefix}b</code> baixar Instagram/TikTok/YouTube · <code>{w.settings.prefix}p</code> Google ·{' '}
            <code>{w.settings.prefix}fs</code> / <code>{w.settings.prefix}fst</code> figurinha com som nativo. Pacote <b>{w.settings.name}</b> · autoria <b>{w.settings.author}</b>. Mudanças no Painel sincronizam no bot automaticamente.
          </p>
        </div>
      </div>
    </div>
  );
}
