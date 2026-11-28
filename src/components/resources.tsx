'use client';
import { useState } from 'react';
import { ArrowRight, ArrowUpRight, Check, CheckCircle2, ChevronDown, Circle, Download, Info, Package, ShieldCheck } from 'lucide-react';
import { Github } from './github-mark';
import type { Mutate, Workspace } from '@/lib/model';
import { CopyCode, Modal, TechMark } from './ui';

const tools = [
  {
    id: 'node',
    name: 'Node.js LTS + npm',
    kind: 'Essencial',
    description: 'O único programa obrigatório para rodar o seu bot no PC.',
    detail: 'Instale o Node.js LTS (versão 20 ou 22+) pelo instalador oficial para Windows, Linux ou macOS. O npm já vem incluído. Depois disso, basta clicar duas vezes em INICIAR-WINDOWS.bat na pasta do bot — ele instala todos os pacotes sozinho na primeira abertura!',
    command: 'node --version',
    url: 'https://nodejs.org/pt/download',
    link: 'Baixar Node.js LTS',
  },
  {
    id: 'qr',
    name: 'Baileys (WhatsApp Web QR)',
    kind: 'Incluso',
    description: 'Conecta direto ao WhatsApp escaneando o QR Code — sem API da Meta.',
    detail: 'Já vem configurado dentro do seu bot! Quando o INICIAR-WINDOWS.bat roda o npm install na primeira vez, o Baileys e o gerador de QR Code são baixados automaticamente. Não precisa criar conta de desenvolvedor, nem token, nem webhook HTTPS.',
    command: 'npm install',
    url: 'https://github.com/WhiskeySockets/Baileys',
    link: 'Ver biblioteca Baileys',
  },
  {
    id: 'sharp',
    name: 'Sharp + WebPMux (Figurinhas)',
    kind: 'Incluso',
    description: 'Gera figurinhas WebP 512×512 e grava sua autoria no pacote.',
    detail: 'Também já vêm declarados no package.json do seu bot e são instalados automaticamente pelo INICIAR-WINDOWS.bat. Convertem fotos enviadas ou respondidas na conversa em figurinhas com o nome do seu bot e a sua autoria.',
    command: 'npm install',
    url: 'https://sharp.pixelplumbing.com/',
    link: 'Documentação do Sharp',
  },
  {
    id: 'ffmpeg',
    name: 'FFmpeg ( no PC )',
    kind: 'Mídia',
    description: 'Habilita figurinhas animadas (!animar) e o som MP3 (!figsom).',
    detail: 'No Windows, abra o PowerShell ou CMD e rode o comando abaixo para instalar em 1 passo (o bot detecta automaticamente o FFmpeg do WinGet!). Sem o FFmpeg, comandos de texto, pesquisa, download de vídeos MP4 e figurinhas estáticas (!figurinha) já funcionam normalmente.',
    command: 'winget install --id Gyan.FFmpeg.Shared --exact',
    url: 'https://ffmpeg.org/download.html',
    link: 'Site oficial do FFmpeg',
  },
  {
    id: 'vscode',
    name: 'Visual Studio Code',
    kind: 'Opcional',
    description: 'Editor opcional caso queira mexer no código ou no config.json.',
    detail: 'Não é necessário instalar VS Code nem nenhuma extensão para o bot funcionar no PC. Se quiser editar o código manualmente com conforto, o suporte a JavaScript e JSON já vem nativo no VS Code.',
    command: 'code .',
    url: 'https://code.visualstudio.com/download',
    link: 'Baixar VS Code',
  },
  {
    id: 'prettier',
    name: 'Extensão Prettier (VS Code)',
    kind: 'Opcional',
    description: 'Extensão opcional no VS Code apenas para formatar arquivos.',
    detail: 'Nenhuma extensão de VS Code ou do navegador Chrome/Edge é obrigatória! O Prettier serve apenas para organizar a indentação se você editar os arquivos manualmente.',
    command: 'code --install-extension esbenp.prettier-vscode',
    url: 'https://marketplace.visualstudio.com/items?itemName=esbenp.prettier-vscode',
    link: 'Ver extensão opcional',
  },
];

const filters = ['Todas', 'Essencial', 'Incluso', 'Mídia', 'Opcional'];

export function ExtensionsPage() {
  const [filter, setFilter] = useState('Todas');
  const [selected, setSelected] = useState<(typeof tools)[number] | null>(null);
  const filtered = tools.filter(t => filter === 'Todas' || t.kind === filter);

  return (
    <div>
      <div className="resource-intro">
        <div className="resource-intro-icon">
          <Package size={25} />
        </div>
        <div>
          <span className="section-eyebrow">PROGRAMAS E EXTENSÕES NO PC</span>
          <h2>Prático e sem burocracia.</h2>
          <p>No seu PC você só precisa do Node.js (e do FFmpeg para animações e sons). Nenhuma extensão de navegador ou VS Code é obrigatória.</p>
        </div>
      </div>

      <div className="filter-tabs" aria-label="Filtrar ferramentas">
        {filters.map(v => (
          <button key={v} className={filter === v ? 'active' : ''} aria-pressed={filter === v} onClick={() => setFilter(v)}>
            {v === 'Todas' ? 'Todas' : v === 'Essencial' ? 'Obrigatório no PC' : v === 'Incluso' ? 'Inclusos no ZIP' : v === 'Mídia' ? 'Som e animação' : 'Opcionais'}
          </button>
        ))}
      </div>

      <div className="resource-grid">
        {filtered.map(t => (
          <article className="panel resource-card" key={t.id}>
            <div className="resource-top">
              <TechMark id={t.id} />
              <span className={`tiny-tag ${t.kind === 'Essencial' || t.kind === 'Incluso' ? 'green-tag' : t.kind === 'Mídia' ? 'blue-tag' : ''}`}>
                {t.kind}
              </span>
            </div>
            <h2>{t.name}</h2>
            <p>{t.description}</p>
            <button className="text-link" onClick={() => setSelected(t)}>
              Ver detalhes
              <ArrowRight size={14} />
            </button>
          </article>
        ))}
      </div>

      <div className="note">
        <Info size={17} />
        <div>
          <strong>Zero extensões de navegador ou da Meta</strong>
          <p>
            Como o bot usa conexão direta WebSocket com o WhatsApp Web (<code>baileys</code>), ele não abre janelas pesadas do Chrome em segundo plano, não exige extensões no navegador e não precisa de conta de desenvolvedor na Meta.
          </p>
        </div>
      </div>

      {selected && (
        <Modal
          title={selected.name}
          subtitle={
            selected.kind === 'Essencial'
              ? 'Instale uma única vez no seu PC.'
              : selected.kind === 'Incluso'
              ? 'Instalado sozinho pelo INICIAR-WINDOWS.bat.'
              : selected.kind === 'Mídia'
              ? 'Recomendado para vídeos animados e áudio MP3.'
              : 'Totalmente opcional.'
          }
          close={() => setSelected(null)}
        >
          <div className="detail-body">
            <TechMark id={selected.id} />
            <h3>Como funciona</h3>
            <p>{selected.detail}</p>
            {selected.command && <CopyCode code={selected.command} />}
          </div>
          <div className="modal-footer">
            <button className="button secondary" onClick={() => setSelected(null)}>
              Fechar
            </button>
            <a className="button primary" href={selected.url} target="_blank" rel="noreferrer">
              {selected.link}
              <ArrowUpRight size={14} />
            </a>
          </div>
        </Modal>
      )}
    </div>
  );
}

const steps = [
  { id: 'runtime', title: '1. Instale o Node.js (e o FFmpeg) no PC', sub: 'Preparação única de 2 minutos no Windows, Linux ou macOS.' },
  { id: 'export', title: '2. Baixe e extraia o seu bot pronto', sub: 'Já vem com sua autoria, comandos e o atalho INICIAR-WINDOWS.bat.' },
  { id: 'qr', title: '3. Dê 2 cliques e escaneie o QR Code', sub: 'Sem tokens, sem webhook e sem API da Meta.' },
  { id: 'features', title: '4. Crie figurinhas, baixe vídeos e pesquise', sub: 'Funciona enviando mídia ou respondendo a mensagens no chat.' },
  { id: 'hosting', title: '5. Mantenha rodando no PC com segurança', sub: 'Sessão salva automaticamente para não precisar ler o QR toda vez.' },
];

export function GuidePage({ w, mutate, busy, download, initial = 'runtime' }: { w: Workspace; mutate: Mutate; busy: boolean; download: () => void; initial?: string }) {
  const [open, setOpen] = useState(initial);
  const [os, setOs] = useState<'windows' | 'linux' | 'mac'>('windows');

  return (
    <div className="guide-page">
      <section className="panel guide-progress">
        <div>
          <span className="section-eyebrow">GUIA PRÁTICO · WHATSAPP WEB QR</span>
          <h2>Rodando no seu PC sem complicação</h2>
          <p>Esqueça cadastro na Meta, tokens e túneis HTTPS: basta iniciar e ler o QR Code.</p>
        </div>
        <div className="progress-group">
          <span>
            <b>{w.completedSteps.length}</b> / 5 etapas
          </span>
          <div className="progress-track">
            <i style={{ width: w.completedSteps.length * 20 + '%' }} />
          </div>
        </div>
      </section>

      <div className="guide-steps">
        {steps.map((s, i) => {
          const done = w.completedSteps.includes(s.id);
          return (
            <section className={`panel guide-step ${open === s.id ? 'step-open' : ''} ${done ? 'step-done' : ''}`} key={s.id}>
              <button className="step-heading" onClick={() => setOpen(open === s.id ? '' : s.id)} aria-expanded={open === s.id}>
                <span className="step-number">{done ? <Check size={18} /> : String(i + 1).padStart(2, '0')}</span>
                <span>
                  <strong>{s.title}</strong>
                  <small>{s.sub}</small>
                </span>
                <ChevronDown size={17} />
              </button>

              {open === s.id && (
                <div className="step-content">
                  {s.id === 'runtime' && (
                    <>
                      <p>
                        Baixe e instale o{' '}
                        <a href="https://nodejs.org/pt/download" target="_blank" rel="noreferrer">
                          Node.js LTS (20 ou 22+) <ArrowUpRight size={12} />
                        </a>{' '}
                        no seu computador. Para liberar também as figurinhas animadas (<code>{w.settings.prefix}animar</code>) e o efeito sonoro (<code>{w.settings.prefix}figsom</code>), instale o FFmpeg com 1 comando:
                      </p>
                      <div className="os-tabs">
                        <button className={os === 'windows' ? 'active' : ''} onClick={() => setOs('windows')}>
                          Windows (PowerShell)
                        </button>
                        <button className={os === 'linux' ? 'active' : ''} onClick={() => setOs('linux')}>
                          Linux
                        </button>
                        <button className={os === 'mac' ? 'active' : ''} onClick={() => setOs('mac')}>
                          macOS
                        </button>
                      </div>
                      <CopyCode
                        code={
                          {
                            windows: 'winget install --id Gyan.FFmpeg.Shared --exact',
                            linux: 'sudo apt update && sudo apt install -y ffmpeg',
                            mac: 'brew install ffmpeg',
                          }[os]
                        }
                      />
                      <p>O bot reconhece automaticamente o FFmpeg instalado pelo WinGet no Windows!</p>
                    </>
                  )}

                  {s.id === 'export' && (
                    <>
                      <p>
                        Depois de ajustar o nome, a sua autoria e os comandos aqui no painel, clique no botão abaixo para baixar o arquivo{' '}
                        <code>bmax-2.0-whatsapp-pc.zip</code> e extraia a pasta <code>bmax-2.0</code> no seu computador:
                      </p>
                      <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
                        <button className="button primary" disabled={busy} onClick={download}>
                          <Download size={15} />
                          Baixar pacote pronto para PC (.zip)
                        </button>
                        <a
                          href="/api/export"
                          download="bmax-2.0-whatsapp-pc.zip"
                          className="text-link"
                        >
                          Link direto (.zip) <ArrowUpRight size={13} />
                        </a>
                      </div>
                      <div className="file-list">
                        <code>INICIAR-WINDOWS.bat</code>
                        <span>Atalho de 2 cliques para Windows (instala pacotes na 1ª vez e abre o QR Code)</span>
                        <code>iniciar.sh</code>
                        <span>Inicializador rápido para Linux, macOS ou Termux</span>
                        <code>wa-client.mjs</code>
                        <span>Conexão direta WhatsApp Web via QR Code (Baileys)</span>
                        <code>media.mjs</code>
                        <span>Figurinhas com autoria, animação WebP, som MP3 e download de vídeos</span>
                      </div>
                    </>
                  )}

                  {s.id === 'qr' && (
                    <>
                      <p>
                        <b>No Windows:</b> basta dar <b>dois cliques em <code>INICIAR-WINDOWS.bat</code></b>! Na primeira execução ele roda o{' '}
                        <code>npm install</code> sozinho e abre automaticamente <code>http://127.0.0.1:3001</code> no navegador do seu PC com o QR Code nítido na tela.
                      </p>
                      <p>
                        <b>No Linux ou macOS:</b> abra o terminal na pasta extraída e rode:
                      </p>
                      <CopyCode code="sh iniciar.sh" />
                      <p>
                        No celular, abra <b>WhatsApp → Aparelhos conectados → Conectar um aparelho</b> e escaneie o QR. Se não conseguir ler, informe no painel seu telefone com <b>DDI + DDD</b> (ex.: <code>5511999999999</code>) e clique em <b>Gerar QR + código</b>. Quando o WhatsApp gerar o código de 8 caracteres, escolha <b>Conectar com número</b> no celular e digite-o. O QR continua disponível na mesma tela; sem telefone, somente o QR pode ser gerado.
                      </p>
                    </>
                  )}

                  {s.id === 'features' && (
                    <>
                      <p>Assim que conectar, você já pode mandar mensagens em qualquer chat (inclusive na conversa com <b>você mesmo</b>):</p>
                      <ul className="check-list">
                        <li>
                          <code>{w.settings.prefix}figurinha [texto]</code> — envie uma foto com essa legenda <b>ou responda a uma foto da conversa</b>. A figurinha leva o pacote <b>{w.settings.name}</b> e autoria <b>{w.settings.author}</b>!
                        </li>
                        <li><code>{w.settings.prefix}f</code> — figurinha de foto (antigo !figurinha).</li>
                        <li><code>{w.settings.prefix}a</code> — animar vídeo curto (antigo !animar).</li>
                        <li><code>{w.settings.prefix}b link</code> — baixar <b>Instagram Reels, TikTok e YouTube/Shorts</b> (requer yt-dlp).</li>
                        <li><code>{w.settings.prefix}p pesquisa</code> — buscar no <b>Google</b> (web + notícias).</li>
                        <li><code>{w.settings.prefix}fs</code> / <code>{w.settings.prefix}fst texto</code> — figurinha com som nativo.</li>
                        <li>
                          <code>{w.settings.prefix}animar</code> — envie ou responda a um vídeo MP4 curto para receber a figurinha animada + áudio extraído do vídeo.
                        </li>
                        <li>
                          <code>{w.settings.prefix}baixar https://site.com/video.mp4</code> — baixa um vídeo MP4 público direto e envia na conversa.
                        </li>
                        <li>
                          <code>{w.settings.prefix}pesquisar sua pergunta</code> — busca imediatamente na Wikipédia em português sem precisar configurar chave nenhuma.
                        </li>
                      </ul>
                    </>
                  )}

                  {s.id === 'hosting' && (
                    <>
                      <p>
                        A sessão do WhatsApp fica salva na pasta <code>sessao-whatsapp</code> dentro do seu PC: se você fechar o programa ou reiniciar o computador, basta abrir o <code>INICIAR-WINDOWS.bat</code> novamente que ele reconecta sozinho sem pedir outro QR Code!
                      </p>
                      <ul className="check-list">
                        <li>Para o bot responder 24h no seu PC, desative a suspensão automática de energia do Windows enquanto ele estiver aberto.</li>
                        <li>Nunca envie a pasta <code>sessao-whatsapp</code> para outras pessoas, pois ela representa o seu aparelho conectado.</li>
                      </ul>
                      <div className="inline-warning">
                        <ShieldCheck size={16} />
                        <span>
                          <b>Uso seguro no WhatsApp Web:</b> por usar protocolo de Aparelho Conectado (não oficial), utilize para uso pessoal, grupos próprios e comandos sob demanda — nunca faça disparos automáticos em massa (spam).
                        </span>
                      </div>
                    </>
                  )}

                  <div className="step-complete">
                    <button
                      className={`button ${done ? 'secondary' : 'soft-primary'}`}
                      disabled={busy}
                      onClick={async () => {
                        const ok = await mutate({ type: 'guide.check', id: s.id });
                        if (ok && !done && i < 4) setOpen(steps[i + 1].id);
                      }}
                    >
                      {done ? <CheckCircle2 size={15} /> : <Circle size={15} />}{' '}
                      {done ? 'Desmarcar etapa' : 'Marcar como concluída'}
                    </button>
                  </div>
                </div>
              )}
            </section>
          );
        })}
      </div>

      <div className="note reference-note">
        <Github size={18} />
        <div>
          <strong>Inspirado na praticidade do Aleatory MD, 100% de sua autoria</strong>
          <p>
            O <a href="https://github.com/NuevaGeneracionALB/aleatory-md" target="_blank" rel="noreferrer">Aleatory MD <ArrowUpRight size={12} /></a> popularizou a conexão via QR Code, mas possui código fechado. Aqui todo o código exportado é aberto, limpo e leva a sua autoria nas respostas e nas figurinhas.
          </p>
        </div>
      </div>
    </div>
  );
}
