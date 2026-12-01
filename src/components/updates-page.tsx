'use client';
import { useEffect, useState } from 'react';
import { Check, Copy, Download, Gamepad2, Mic, RefreshCw, ShieldCheck, Trophy } from 'lucide-react';
import type { BotSettings, Mutate, Workspace } from '@/lib/model';
import { Toggle } from './ui';

type Feed = { version: string; notes?: string; files: Array<{ name: string; sha: string; size: number }> };

const NEW_COMMANDS: Array<[string, string]> = [
  ['fsa', 'Foto ou vídeo + menu numerado de sons (Myinstants e Melhores Memes): escolha com fsa 3, filtre com fsa buscar gato, ou fsa sorteio.'],
  ['fsw texto ou link', 'Foto ou vídeo + som de meme parecido com o texto, ou exatamente o som do link (Myinstants / Melhores Memes).'],
  ['ping', 'Além do pong, mostra o tempo médio de geração das figurinhas.'],
  ['ia me mostra uma foto de …', 'A IA busca uma foto livre (Wikipédia/Commons) e envia com legenda.'],
  ['ia lembre que …', 'Ensina um fato à IA daquele grupo; “ia esqueça” apaga.'],
  ['rank', 'Ranking de pontos do grupo (ou “rank geral” para todos os chats).'],
  ['pontos', 'Perfil: pontos, nível e quanto resta de IA no dia.'],
  ['jogos', 'Lista os jogos e as dificuldades.'],
  ['quiz', 'Pergunta de múltipla escolha.'],
  ['forca', 'Forca com dica e vidas.'],
  ['conta', 'Conta de cabeça contra o relógio.'],
  ['numero', 'Adivinhe o número secreto.'],
  ['anagrama', 'Desembaralhe a palavra.'],
  ['bemvindo', 'Sauda quem entra no grupo (automático).'],
  ['avisodeatualizacao', 'Avisa os grupos quando o bot é atualizado (automático).'],
  ['r', 'Responde ao jogo em andamento — ex.: r b.'],
  ['parar', 'Encerra o jogo em andamento.'],
];

const card = 'rounded-[10px] border border-[var(--line)] bg-[var(--panel)]';
const cardHead = 'flex items-center justify-between gap-3 border-b border-[var(--line-soft)] px-5 py-3.5';
const muted = 'text-[var(--muted)]';

export function UpdatesPage({ w, mutate, busy }: { w: Workspace; mutate: Mutate; busy: boolean }) {
  const [feed, setFeed] = useState<Feed | null>(null);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [origin] = useState(() => (typeof window === 'undefined' ? '' : window.location.origin));
  const s = w.settings;
  const prefix = s.prefix;
  const limits = s.limits ?? { aiDaily: 20, visionDaily: 15 };
  const feedUrl = `${origin}/api/update`;
  const gamesOn = w.modules.some(m => m.id === 'games' && m.enabled);

  useEffect(() => {
    let alive = true;
    fetch('/api/update', { cache: 'no-store' })
      .then(res => (res.ok ? res.json() : Promise.reject(new Error('feed'))))
      .then((data: Feed) => { if (alive) setFeed(data); })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, []);

  const save = (patch: Partial<BotSettings>) => mutate({ type: 'settings', settings: { ...s, ...patch } });
  const saveLimit = (key: 'aiDaily' | 'visionDaily', raw: string) => {
    const value = Math.min(1000, Math.max(0, Math.round(Number(raw))));
    if (!Number.isFinite(value) || value === limits[key]) return;
    void save({ limits: { ...limits, [key]: value } });
  };

  async function copyFeed() {
    try {
      await navigator.clipboard.writeText(feedUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="grid gap-4 pb-10">
      <section className={`${card} p-5`}>
        <span className="section-eyebrow">ATUALIZAÇÃO SEM FECHAR O BOT</span>
        <h2 className="mt-2 text-[19px] font-semibold">O painel do PC importa as novidades sozinho</h2>
        <p className={`mt-2 max-w-3xl text-[13px] leading-relaxed ${muted}`}>
          Desde a versão 2.2, o painel local em <code className="code-chip">http://127.0.0.1:3001</code> tem a aba
          <b className="text-[var(--text)]"> Atualizações</b>. Ele compara os arquivos do PC com a origem, baixa só o que mudou, confere a integridade,
          guarda backup e religa apenas o núcleo — a janela do bot continua aberta e o WhatsApp reconecta sem novo QR.
        </p>
        <ol className="mt-4 grid gap-2.5 text-[13px] md:grid-cols-3">
          {[
            ['1', 'Escolha a origem', 'GitHub (pasta bmax-2.0 do seu repositório) ou o endereço deste painel, logo abaixo.'],
            ['2', 'Publique a mudança', 'Envie os arquivos novos ao GitHub ou publique este painel. O bot percebe em poucos minutos.'],
            ['3', 'Clique em importar', 'No painel do PC: Atualizações → Importar atualização agora. Ou ligue a importação automática.'],
          ].map(([n, title, text]) => (
            <li key={n} className="rounded-lg border border-[var(--line-soft)] bg-[var(--panel-high)] p-3.5">
              <span className="font-mono text-[11px] text-[var(--accent)]">PASSO {n}</span>
              <strong className="mt-1 block">{title}</strong>
              <span className={`mt-1 block text-[12px] leading-relaxed ${muted}`}>{text}</span>
            </li>
          ))}
        </ol>
        <p className={`mt-4 text-[12px] leading-relaxed ${muted}`}>
          <ShieldCheck size={13} className="mr-1 inline align-[-2px] text-[var(--accent)]" />
          Só precisa trocar os arquivos manualmente <b className="text-[var(--text)]">uma última vez</b> (para instalar esta versão). Depois disso, tudo chega pelo painel.
          O <code className="code-chip">config.json</code>, a sessão do WhatsApp e o ranking nunca são sobrescritos.
        </p>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className={card}>
          <div className={cardHead}>
            <h3 className="flex items-center gap-2 text-[14px] font-semibold"><RefreshCw size={15} /> Origem: este painel online</h3>
            <span className="counter-pill">{feed ? `v${feed.version}` : failed ? 'indisponível' : 'carregando'}</span>
          </div>
          <div className="p-5">
            <label className={`block text-[11px] uppercase tracking-wide ${muted}`} htmlFor="feed-url">Endereço para colar no painel do PC</label>
            <div className="mt-1.5 flex gap-2">
              <input id="feed-url" readOnly value={feedUrl} onFocus={e => e.currentTarget.select()}
                className="min-w-0 flex-1 rounded-md border border-[var(--line)] bg-[var(--bg)] px-3 py-2 font-mono text-[12px] text-[var(--text)] outline-none focus:border-[var(--accent)]" />
              <button type="button" onClick={copyFeed}
                className="inline-flex items-center gap-1.5 rounded-md border border-[var(--line)] px-3 text-[12px] hover:border-[var(--accent)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
                {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copiado' : 'Copiar'}
              </button>
            </div>
            <p className={`mt-2 text-[12px] leading-relaxed ${muted}`}>
              No PC: <b className="text-[var(--text)]">Atualizações → Origem → Painel online</b>. Só funciona com o painel <b className="text-[var(--text)]">publicado</b> em um endereço público https.
              Endereços de pré-visualização são protegidos e o bot do PC recebe “acesso recusado” — nesse caso use o GitHub, com o botão abaixo.
            </p>
            {feed?.notes && (
              <p className="mt-3 rounded-md border border-[var(--line-soft)] bg-[var(--panel-high)] p-3 text-[12px] leading-relaxed">
                <b className="text-[var(--accent)]">O que há de novo:</b> {feed.notes}
              </p>
            )}
            <a href="/api/update?format=zip" download
              className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-[var(--line)] px-3 py-2 text-[12px] hover:border-[var(--accent)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
              <Download size={14} /> Baixar a pasta bmax-2.0 para enviar ao GitHub (.zip)
            </a>
            {failed && <p className="mt-3 rounded-md border border-[#6a3a35] bg-[#231817] p-3 text-[12px] text-[#f1c1ba]">Não consegui montar o pacote de atualização agora. Recarregue a página.</p>}
            {feed && (
              <div className="mt-4 max-h-64 overflow-y-auto rounded-md border border-[var(--line-soft)]">
                <table className="w-full text-left text-[12px]">
                  <thead className={`sticky top-0 bg-[var(--panel-high)] text-[10px] uppercase tracking-wide ${muted}`}>
                    <tr><th className="px-3 py-2 font-medium">Arquivo</th><th className="px-3 py-2 font-medium">Tamanho</th><th className="px-3 py-2 font-medium">Hash</th></tr>
                  </thead>
                  <tbody>
                    {feed.files.map(file => (
                      <tr key={file.name} className="border-t border-[var(--line-soft)]">
                        <td className="px-3 py-1.5 font-mono">{file.name}</td>
                        <td className={`px-3 py-1.5 ${muted}`}>{Math.max(1, Math.round(file.size / 1024))} KB</td>
                        <td className={`px-3 py-1.5 font-mono ${muted}`}>{file.sha.slice(0, 8)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>

        <section className={card}>
          <div className={cardHead}>
            <h3 className="flex items-center gap-2 text-[14px] font-semibold"><Mic size={15} /> Reconhecimento, voz e limites de IA</h3>
            <span className="counter-pill">vai no ZIP</span>
          </div>
          <div className="grid gap-4 p-5 text-[13px]">
            <div className="flex items-start justify-between gap-4">
              <div>
                <strong>IA aprende com o grupo</strong>
                <p className={`mt-0.5 text-[12px] leading-relaxed ${muted}`}>Guarda lembranças ({prefix}ia lembre que …) e um resumo dos assuntos de cada grupo, feito pela IA, para responder no tom da turma. Fica só no PC.</p>
              </div>
              <Toggle checked={s.aiGroupLearning !== false} disabled={busy} label="IA aprende com o grupo" onChange={() => void save({ aiGroupLearning: s.aiGroupLearning === false })} />
            </div>
            <div className="flex items-start justify-between gap-4">
              <div>
                <strong>Só comandos</strong>
                <p className={`mt-0.5 text-[12px] leading-relaxed ${muted}`}>Ligado (padrão): o bot só age em mensagens que começam com {prefix} e são um comando ativo. Conversa comum, linguagem natural e comandos desconhecidos são ignorados em silêncio.</p>
              </div>
              <Toggle checked={s.strictCommands !== false} disabled={busy} label="Só comandos" onChange={() => void save({ strictCommands: s.strictCommands === false })} />
            </div>
            <div className="flex items-start justify-between gap-4">
              <div>
                <strong>Respostas de jogos sem prefixo</strong>
                <p className={`mt-0.5 text-[12px] leading-relaxed ${muted}`}>Desligado (padrão): responde-se com {prefix}r resposta. Ligado: durante um jogo, letras e números soltos contam como resposta.</p>
              </div>
              <Toggle checked={s.gameAnswersWithoutPrefix === true} disabled={busy} label="Respostas de jogos sem prefixo" onChange={() => void save({ gameAnswersWithoutPrefix: s.gameAnswersWithoutPrefix !== true })} />
            </div>
            <div className="flex items-start justify-between gap-4">
              <div>
                <strong>Narrar a figurinha olhando a imagem</strong>
                <p className={`mt-0.5 text-[12px] leading-relaxed ${muted}`}>Em {prefix}fs com foto, a IA identifica o que aparece e fala uma frase divertida.</p>
              </div>
              <Toggle checked={s.smartVoice !== false} disabled={busy} label="Voz inteligente" onChange={() => void save({ smartVoice: s.smartVoice === false })} />
            </div>
            <div className="flex items-start justify-between gap-4">
              <div>
                <strong>Escrever texto por cima da figurinha</strong>
                <p className={`mt-0.5 text-[12px] leading-relaxed ${muted}`}>Desligado (padrão): a figurinha sai limpa, sem legenda escrita.</p>
              </div>
              <Toggle checked={s.stickerTextOverlay === true} disabled={busy} label="Texto na figurinha" onChange={() => void save({ stickerTextOverlay: s.stickerTextOverlay !== true })} />
            </div>
            <div className="flex items-start justify-between gap-4">
              <div>
                <strong>Figurinha cheia (recortada)</strong>
                <p className={`mt-0.5 text-[12px] leading-relaxed ${muted}`}>Desligado (padrão): foto/vídeo inteiro no quadro 512×512, com sobras transparentes. Ligado: preenche o quadro, recortando as pontas de retratos e paisagens.</p>
              </div>
              <Toggle checked={s.stickerFit === 'cover'} disabled={busy} label="Figurinha cheia" onChange={() => void save({ stickerFit: s.stickerFit === 'cover' ? 'contain' : 'cover' })} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {([['aiDaily', 'Perguntas de IA por pessoa/dia'], ['visionDaily', 'Narrações por pessoa/dia']] as const).map(([key, label]) => (
                <label key={key} className={`block text-[11px] uppercase tracking-wide ${muted}`}>
                  {label}
                  <input type="number" min={0} max={1000} defaultValue={limits[key]} key={`${key}-${limits[key]}`} disabled={busy}
                    onBlur={e => saveLimit(key, e.currentTarget.value)}
                    className="mt-1.5 block w-full rounded-md border border-[var(--line)] bg-[var(--bg)] px-3 py-2 font-mono text-[13px] normal-case text-[var(--text)] outline-none focus:border-[var(--accent)]" />
                </label>
              ))}
            </div>
            <p className={`text-[12px] leading-relaxed ${muted}`}>
              0 = sem limite. O bot mostra o contador em cada resposta, avisa quando faltam 3 e informa quando renova.
              As chaves gratuitas (Groq, Google Gemini, OpenRouter, NVIDIA NIM, Mistral ou SambaNova) são coladas no painel do PC, em <b className="text-[var(--text)]">Intervalos &amp; IA grátis</b> — elas ficam só no seu computador.
            </p>
          </div>
        </section>
      </div>

      <section className={card}>
        <div className={cardHead}>
          <h3 className="flex items-center gap-2 text-[14px] font-semibold"><Trophy size={15} /> Ranking, pontos e jogos</h3>
          <span className="counter-pill">{gamesOn ? 'módulo ativo' : 'módulo pausado'}</span>
        </div>
        <div className="grid gap-5 p-5 lg:grid-cols-[1.1fr_1fr]">
          <ul className="grid gap-1.5 text-[13px]">
            {NEW_COMMANDS.map(([name, text]) => (
              <li key={name} className="flex items-baseline gap-3">
                <code className="code-chip shrink-0">{prefix}{name}</code>
                <span className={muted}>{text}</span>
              </li>
            ))}
          </ul>
          <div className={`grid content-start gap-3 text-[13px] leading-relaxed ${muted}`}>
            <p><Gamepad2 size={14} className="mr-1.5 inline align-[-2px] text-[var(--accent)]" />
              Todo jogo aceita <code className="code-chip">facil</code>, <code className="code-chip">medio</code> ou <code className="code-chip">dificil</code> — ex.: <code className="code-chip">{prefix}quiz dificil</code>. Em grupo, quem acerta primeiro leva os pontos, com bônus de velocidade.</p>
            <p><Download size={14} className="mr-1.5 inline align-[-2px] text-[var(--accent)]" />
              Criar figurinha (+{s.points?.sticker ?? 5}), figurinha animada (+{s.points?.animated ?? 8}), com som (+{s.points?.soundSticker ?? 10}) e baixar vídeo (+{s.points?.download ?? 8}) também pontuam, com teto diário para evitar abuso.</p>
            <p>Os valores, o ranking completo e os intervalos entre comandos são ajustados no painel do PC, nas abas <b className="text-[var(--text)]">Ranking &amp; Jogos</b> e <b className="text-[var(--text)]">Intervalos &amp; IA grátis</b>.</p>
          </div>
        </div>
      </section>
    </div>
  );
}
