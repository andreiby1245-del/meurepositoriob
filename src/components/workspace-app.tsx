'use client';
import { useState, useRef, useEffect } from 'react';
import {
  ArrowUpRight,
  Blocks,
  BookOpen,
  Bot,
  Braces,
  Brain,
  CheckCircle2,
  Download,
  LayoutDashboard,
  Megaphone,
  Menu,
  Monitor,
  PanelLeft,
  Plus,
  Puzzle,
  QrCode,
  Search,
  SearchX,
  Settings2,
  SquareTerminal,
  Terminal,
  Trash2,
  TriangleAlert,
  Trophy,
  X,
  type LucideIcon,
} from 'lucide-react';
import { Github } from './github-mark';
import { pageLabels, pageSlugs, pageDescriptions, type Workspace, type PageId, type BotCommand, type Action } from '@/lib/model';
import type { WhatsAppStateSnapshot } from '@/bot/wa-client.mjs';
import { ForgeMark, Modal, Status } from './ui';
import { Overview } from './overview';
import { WhatsAppQrPage } from './whatsapp-qr';
import { AiPage } from './ai-page';
import { ChannelsPage } from './channels-page';
import { TerminalPanel } from './terminal';
import { BotSettingsPage } from './bot-settings';
import { CommandsPage, CommandEditor } from './commands';
import { ModulesPage } from './modules';
import { ExtensionsPage, GuidePage } from './resources';
import { ExportModal } from './export-modal';
import { UpdatesPage } from './updates-page';

const icons: Record<PageId, LucideIcon> = {
  overview: LayoutDashboard,
  whatsapp: QrCode,
  ai: Brain,
  channels: Megaphone,
  bot: Bot,
  commands: SquareTerminal,
  modules: Blocks,
  terminal: Terminal,
  extensions: Puzzle,
  guide: BookOpen,
  updates: Trophy,
};

const groups: { title: string; pages: PageId[] }[] = [
  { title: 'WORKSPACE', pages: ['overview', 'whatsapp', 'ai', 'channels', 'bot', 'commands', 'modules'] },
  { title: 'DESENVOLVIMENTO', pages: ['terminal', 'extensions', 'guide'] },
  { title: 'NOVIDADES 2.2', pages: ['updates'] },
];

const refUrl = 'https://github.com/NuevaGeneracionALB/aleatory-md';

const initialWaState: WhatsAppStateSnapshot = {
  status: 'disconnected',
  qr: null,
  qrDataUrl: null,
  qrUpdatedAt: null,
  pairingCode: null,
  pairingPhone: null,
  pairingError: null,
  phone: null,
  userName: null,
  connectedAt: null,
  messagesHandled: 0,
  lastError: null,
  recentEvents: [],
};

export function WorkspaceApp({ initial, nodeVersion }: { initial: Workspace; nodeVersion: string }) {
  const [w, setW] = useState(initial);
  const [wa, setWa] = useState<WhatsAppStateSnapshot>(initialWaState);
  const [waBusy, setWaBusy] = useState(false);
  const [page, setPage] = useState<PageId>('overview');
  const [collapsed, setCollapsed] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [editor, setEditor] = useState<BotCommand | 'new' | null>(null);
  const [deleting, setDeleting] = useState<BotCommand | null>(null);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [filter, setFilter] = useState('all');
  const [online, setOnline] = useState(true);
  const [guideInitial, setGuideInitial] = useState('runtime');
  const [toast, setToast] = useState<{ message: string; error: boolean; id: number } | null>(null);

  const pending = useRef(false);
  const revision = useRef(0);
  const exportPending = useRef(false);

  const notify = (message: string, error = false) => setToast({ message, error, id: Date.now() });

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    const sync = () => {
      const s = window.location.hash.slice(1);
      const p = (Object.keys(pageSlugs) as PageId[]).find(k => pageSlugs[k] === s) ?? 'overview';
      setPage(p);
      setMobile(false);
    };
    sync();
    window.addEventListener('hashchange', sync);
    const keys = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(v => !v);
      }
      if (e.key === 'Escape') setMobile(false);
    };
    window.addEventListener('keydown', keys);
    return () => {
      window.removeEventListener('hashchange', sync);
      window.removeEventListener('keydown', keys);
    };
  }, []);

  useEffect(() => {
    document.title = pageLabels[page] + ' · Bmax 2.0';
  }, [page]);

  useEffect(() => {
    let disposed = false;
    const fetchWa = async () => {
      if (document.hidden) return;
      try {
        const r = await fetch('/api/whatsapp', { cache: 'no-store' });
        if (!r.ok) return;
        const d = await r.json();
        if (!disposed && d.state) setWa(d.state);
      } catch {}
    };
    void fetchWa();
    const fast = page === 'whatsapp' || wa.status === 'qr' || wa.status === 'connecting';
    const interval = setInterval(fetchWa, fast ? 2200 : 7500);
    return () => {
      disposed = true;
      clearInterval(interval);
    };
  }, [page, wa.status]);

  useEffect(() => {
    if (page !== 'overview' && page !== 'terminal') return;
    let disposed = false;
    const interval = setInterval(async () => {
      if (document.hidden || pending.current) return;
      const version = revision.current;
      try {
        const r = await fetch('/api/workspace', { cache: 'no-store' });
        if (!r.ok) throw new Error();
        const result = await r.json();
        if (!disposed && version === revision.current && !pending.current) {
          setW(result.workspace);
          setOnline(true);
        }
      } catch {
        if (!disposed) setOnline(false);
      }
    }, 6500);
    return () => {
      disposed = true;
      clearInterval(interval);
    };
  }, [page]);

  function go(p: PageId) {
    setEditor(null);
    setSearchOpen(false);
    setMobile(false);
    setPage(p);
    if (p === 'guide') setGuideInitial('runtime');
    window.location.hash = pageSlugs[p];
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  async function handleWaAction(action: 'connect' | 'disconnect' | 'reset' | 'pair', phone?: string) {
    if (waBusy) return;
    setWaBusy(true);
    try {
      const r = await fetch('/api/whatsapp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, phone }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Não foi possível comunicar com o WhatsApp Web.');
      if (d.state) setWa(d.state);
      if (action === 'connect') notify(phone ? 'QR em preparação; o código será exibido assim que o WhatsApp responder.' : 'QR em preparação. Informe o número se também quiser código.');
      else if (action === 'disconnect') notify('Conexão WhatsApp pausada.');
      else if (action === 'reset') notify('Sessão limpa. Gerando novo QR e código para o número configurado.');
      else if (action === 'pair') notify('Solicitação de código enviada ao WhatsApp.');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Falha na conexão com o WhatsApp Web.', true);
    } finally {
      setWaBusy(false);
    }
  }

  async function mutate(action: Action) {
    if (pending.current) return false;
    pending.current = true;
    revision.current++;
    setBusy(true);
    try {
      const r = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(action),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Não foi possível salvar.');
      setW(d.workspace);
      setOnline(true);
      const messages: Partial<Record<Action['type'], string>> = {
        settings: 'Configurações e autoria salvas.',
        'command.save': action.type === 'command.save' && action.command.id ? 'Comando atualizado.' : 'Novo comando criado.',
        'command.delete': 'Comando excluído.',
        'command.toggle': 'Status do comando atualizado.',
        'module.toggle': 'Módulo atualizado.',
        'guide.check': 'Progresso salvo.',
      };
      if (messages[action.type]) notify(messages[action.type]!);
      return true;
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Falha de conexão com o workspace.', true);
      return false;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function triggerZipBlobDownload() {
    if (exportPending.current) return;
    exportPending.current = true;
    setExporting(true);
    try {
      const r = await fetch('/api/export?dl=' + Date.now(), { cache: 'no-store' });
      if (!r.ok) throw new Error();
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'bmax-2.0-whatsapp-pc.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      notify('Download de bmax-2.0-whatsapp-pc.zip iniciado!');
    } catch {
      notify('Se o navegador bloqueou o .zip, use a Opção 2 (1 comando no Bash/PowerShell)!', true);
    } finally {
      exportPending.current = false;
      setExporting(false);
    }
  }

  function download() {
    setExportModalOpen(true);
    void triggerZipBlobDownload();
  }

  const blocked = busy || exporting;

  return (
    <div className={`app-shell ${collapsed ? 'is-collapsed' : ''} ${mobile ? 'mobile-open' : ''}`}>
      {mobile && <button className="sidebar-backdrop" aria-label="Fechar navegação" onClick={() => setMobile(false)} />}
      <aside className="sidebar">
        <a
          href="#visao-geral"
          className="brand"
          aria-label="Bmax 2.0 — Visão geral"
          onClick={e => {
            e.preventDefault();
            go('overview');
          }}
        >
          <span className="brand-mark">
            <ForgeMark size={35} />
          </span>
          <div className="brand-type">
            <span>
              Bmax 2.0<span className="brand-stop">.</span>
            </span>
            <small>WHATSAPP BOT STUDIO</small>
          </div>
        </a>
        <div className="workspace-selector">
          <span className="workspace-icon">
            <LayersIcon />
          </span>
          <div>
            <strong>Workspace pessoal</strong>
            <small>Modo WhatsApp QR · PC</small>
          </div>
          <span className="workspace-label">01</span>
        </div>
        <nav className="main-nav" aria-label="Navegação principal">
          {groups.map(group => (
            <div className="nav-group" key={group.title}>
              <p className="nav-caption">{group.title}</p>
              {group.pages.map(p => {
                const Icon = icons[p];
                return (
                  <a
                    key={p}
                    href={'#' + pageSlugs[p]}
                    title={pageLabels[p]}
                    aria-current={page === p ? 'page' : undefined}
                    className={`nav-link ${page === p ? 'active' : ''}`}
                    onClick={e => {
                      e.preventDefault();
                      if (p === 'commands') setFilter('all');
                      go(p);
                    }}
                  >
                    <Icon size={17.5} strokeWidth={1.7} />
                    <span>{pageLabels[p]}</span>
                    {p === 'commands' && <small className="nav-count">{String(w.commands.length).padStart(2, '0')}</small>}
                    {p === 'whatsapp' && (
                      <small className={`nav-count ${wa.status === 'connected' ? 'green-tag' : ''}`}>
                        {wa.status === 'connected' ? 'ON' : 'QR'}
                      </small>
                    )}
                    {p === 'terminal' && <i className="nav-online" />}
                  </a>
                );
              })}
            </div>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="host-card">
            <div className="host-title">
              <i className="status-dot" />
              <span>MODO PRÁTICO PC</span>
              <Monitor size={13} />
            </div>
            <div className="host-name">
              QR Code<span className="host-cursor">_</span>
            </div>
            <div className="host-detail">
              Node.js <span>v{nodeVersion}</span>
            </div>
          </div>
          <button className="profile" onClick={() => go('bot')} title="Editar autoria do bot">
            <span className="avatar">{w.settings.author.slice(0, 2).toUpperCase()}</span>
            <span className="profile-text">
              <strong>{w.settings.author}</strong>
              <small>Autoria nas figurinhas</small>
            </span>
            <Settings2 size={16} />
          </button>
        </div>
      </aside>

      <div className="main-shell">
        <header className="topbar">
          <div className="breadcrumbs">
            <button
              className="icon-button desktop-menu"
              onClick={() => setCollapsed(v => !v)}
              aria-label={collapsed ? 'Expandir menu lateral' : 'Recolher menu lateral'}
            >
              <PanelLeft size={17} />
            </button>
            <button
              className="icon-button mobile-menu"
              onClick={() => setMobile(v => !v)}
              aria-label="Abrir menu de navegação"
            >
              <Menu size={20} />
            </button>
            <span className="crumb-separator" />
            <span>Workspace</span>
            <span className="slash">/</span>
            <strong>{pageLabels[page]}</strong>
          </div>
          <div className="header-right">
            <button className="global-search" aria-label="Buscar no painel" onClick={() => setSearchOpen(true)}>
              <Search size={14} />
              <span>Buscar no painel...</span>
              <kbd>⌘ K</kbd>
            </button>
            <span className="header-separator" />
            <a
              className="github-header"
              href={refUrl}
              target="_blank"
              rel="noreferrer"
              title="Abrir repositório de referência"
              aria-label="Abrir repositório de referência no GitHub"
            >
              <Github size={18} />
            </a>
          </div>
        </header>

        <main className="main-content" id="conteudo">
          <div className="page-heading">
            <div>
              <div className="page-overline">
                <span className="overline-square" />
                {page === 'overview'
                  ? 'DASHBOARD'
                  : page === 'whatsapp'
                  ? 'WHATSAPP WEB · QR CODE'
                  : page === 'ai'
                  ? 'INTELIGÊNCIA ARTIFICIAL'
                  : page === 'channels'
                  ? 'ENCAMINHAMENTO AUTOMÁTICO'
                  : page === 'updates'
                  ? 'ATUALIZAÇÕES · RANKING · JOGOS'
                  : page === 'guide' || page === 'extensions'
                  ? 'EXECUÇÃO NO PC'
                  : 'WORKSPACE'}
              </div>
              <h1>{pageLabels[page]}</h1>
              <p>{pageDescriptions[page]}</p>
            </div>
            <div className="page-heading-action">
              {page === 'overview' ? (
                <Status muted={!online}>{online ? (wa.status === 'connected' ? 'WhatsApp conectado' : 'Pronto para QR Code') : 'Sem conexão'}</Status>
              ) : page === 'commands' ? (
                <button className="button primary" onClick={() => setEditor('new')}>
                  <Plus size={16} />
                  Novo comando
                </button>
              ) : page === 'ai' ? (
                <Status muted={w.settings.aiEnabled === false}>
                  {w.settings.aiEnabled === false ? 'IA pausada' : 'IA entendendo linguagem natural'}
                </Status>
              ) : page === 'channels' ? (
                <Status muted={(w.channels?.filter(c => c.enabled).length ?? 0) === 0}>
                  {(w.channels?.filter(c => c.enabled).length ?? 0) === 0
                    ? 'Nenhum canal ativo'
                    : `${w.channels.filter(c => c.enabled).length} canal(is) recebendo`}
                </Status>
              ) : page === 'guide' || page === 'bot' || page === 'whatsapp' ? (
                <button className="button secondary" disabled={exporting} onClick={download}>
                  <Download size={15} />
                  {exporting ? 'Exportando...' : 'Baixar para PC (.zip)'}
                </button>
              ) : page === 'terminal' ? (
                <Status>Motor local</Status>
              ) : null}
            </div>
          </div>

          <div className="page-view" key={page}>
            {page === 'overview' && (
              <Overview
                w={w}
                waConnected={wa.status === 'connected'}
                nodeVersion={nodeVersion}
                go={go}
                newCommand={() => setEditor('new')}
                download={download}
                mutate={mutate}
                busy={blocked}
              />
            )}
            {page === 'whatsapp' && (
              <WhatsAppQrPage
                w={w}
                wa={wa}
                waBusy={waBusy}
                onAction={handleWaAction}
                download={download}
                exporting={exporting}
              />
            )}
            {page === 'ai' && <AiPage w={w} mutate={mutate} busy={blocked} />}
            {page === 'channels' && <ChannelsPage w={w} mutate={mutate} busy={blocked} />}
            {page === 'bot' && (
              <BotSettingsPage
                w={w}
                wa={wa}
                mutate={mutate}
                busy={blocked}
                openQr={() => go('whatsapp')}
              />
            )}
            {page === 'commands' && (
              <CommandsPage
                w={w}
                mutate={mutate}
                busy={blocked}
                edit={setEditor}
                remove={setDeleting}
                filter={filter}
                setFilter={setFilter}
                create={() => setEditor('new')}
              />
            )}
            {page === 'modules' && (
              <ModulesPage
                w={w}
                mutate={mutate}
                busy={blocked}
                commands={id => {
                  setFilter(id);
                  go('commands');
                }}
              />
            )}
            {page === 'terminal' && <TerminalPanel w={w} mutate={mutate} busy={blocked} full />}
            {page === 'extensions' && <ExtensionsPage />}
            {page === 'updates' && <UpdatesPage w={w} mutate={mutate} busy={blocked} />}
            {page === 'guide' && (
              <GuidePage w={w} mutate={mutate} busy={blocked} download={download} initial={guideInitial} />
            )}
          </div>
        </main>
      </div>

      {editor && (
        <CommandEditor
          key={editor === 'new' ? 'new' : editor.id}
          w={w}
          command={editor === 'new' ? null : editor}
          close={() => setEditor(null)}
          mutate={mutate}
          busy={blocked}
        />
      )}
      {deleting && (
        <Modal
          title="Excluir comando?"
          subtitle={'O comando ' + w.settings.prefix + deleting.name + ' será removido do seu workspace.'}
          close={() => {
            if (!busy) setDeleting(null);
          }}
        >
          <div className="delete-note">
            <TriangleAlert size={18} />
            <p>Esta ação não pode ser desfeita. Se quiser apenas interromper a resposta, pause o comando.</p>
          </div>
          <div className="modal-footer">
            <button className="button secondary" disabled={busy} onClick={() => setDeleting(null)}>
              Cancelar
            </button>
            <button
              className="button danger"
              disabled={busy}
              onClick={async () => {
                if (await mutate({ type: 'command.delete', id: deleting.id })) setDeleting(null);
              }}
            >
              <Trash2 size={14} />
              Excluir comando
            </button>
          </div>
        </Modal>
      )}
      {exportModalOpen && (
        <ExportModal
          close={() => setExportModalOpen(false)}
          onZipBlobDownload={triggerZipBlobDownload}
        />
      )}
      {searchOpen && (
        <SearchPalette
          w={w}
          close={() => setSearchOpen(false)}
          go={go}
          edit={c => {
            go('commands');
            setEditor(c);
          }}
        />
      )}
      {toast && (
        <div className={`toast ${toast.error ? 'error' : ''}`} role={toast.error ? 'alert' : 'status'} key={toast.id}>
          {toast.error ? <TriangleAlert size={18} /> : <CheckCircle2 size={18} />}
          <span>{toast.message}</span>
          <button className="icon-button" onClick={() => setToast(null)} aria-label="Dispensar notificação">
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
}

function LayersIcon() {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true">
      <path d="m12 3 9 5-9 5-9-5 9-5Z" />
      <path d="m3 12 9 5 9-5M3 16l9 5 9-5" />
    </svg>
  );
}

function SearchPalette({ w, close, go, edit }: { w: Workspace; close: () => void; go: (p: PageId) => void; edit: (c: BotCommand) => void }) {
  const [q, setQ] = useState('');
  const [index, setIndex] = useState(0);
  const normalize = (v: string) => v.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const options = [
    ...(Object.keys(pageLabels) as PageId[]).map(p => ({ id: p, label: pageLabels[p], type: 'Página', icon: icons[p], run: () => go(p) })),
    ...w.commands.map(c => ({ id: 'c-' + c.id, label: w.settings.prefix + c.name, type: 'Comando', icon: Braces, run: () => edit(c) })),
  ].filter(x => normalize(x.label + ' ' + x.type).includes(normalize(q.trim())));

  return (
    <Modal title="Buscar no workspace" close={close}>
      <div className="palette-input">
        <Search size={18} />
        <input
          data-autofocus
          value={q}
          onChange={e => {
            setQ(e.target.value);
            setIndex(0);
          }}
          placeholder="Busque uma página ou comando..."
          aria-label="Busca no workspace"
          role="combobox"
          aria-expanded="true"
          aria-controls="search-results"
          aria-activedescendant={options[index] ? 'result-' + options[index].id : undefined}
          onKeyDown={e => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              const next = Math.max(0, Math.min(options.length - 1, index + (e.key === 'ArrowDown' ? 1 : -1)));
              setIndex(next);
              document.getElementById('result-' + options[next]?.id)?.scrollIntoView({ block: 'nearest' });
            }
            if (e.key === 'Enter') options[index]?.run();
          }}
        />
      </div>
      <div className="palette-results" role="listbox" id="search-results">
        {options.map((item, i) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              id={'result-' + item.id}
              role="option"
              aria-selected={index === i}
              className={index === i ? 'selected' : ''}
              onMouseEnter={() => setIndex(i)}
              onClick={item.run}
            >
              <Icon size={16} />
              <span>{item.label}</span>
              <small>{item.type}</small>
              <ArrowUpRight size={13} />
            </button>
          );
        })}
        {!options.length && (
          <div className="empty-state">
            <SearchX size={26} />
            <p>Nenhum resultado para “{q}”.</p>
          </div>
        )}
      </div>
      <div className="palette-footer">
        <span>
          <kbd>↑</kbd>
          <kbd>↓</kbd> navegar
        </span>
        <span>
          <kbd>↵</kbd> abrir
        </span>
        <span>
          <kbd>esc</kbd> fechar
        </span>
      </div>
    </Modal>
  );
}
