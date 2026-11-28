'use client';
import { useMemo, useRef, useState, useEffect } from 'react';
import {
  AudioLines,
  Brain,
  Check,
  CornerDownLeft,
  Gauge,
  Loader2,
  MessageCircleQuestion,
  Mic,
  Play,
  Route,
  Sparkles,
  Square,
  Volume2,
  Wand2,
  Waves,
} from 'lucide-react';
import { AI_EXAMPLES, VOICE_PRESET_OPTIONS, type Mutate, type VoicePreset, type Workspace } from '@/lib/model';
import { IconTile, Status, Toggle } from './ui';

type AiChatEntry = { id: string; role: 'user' | 'ai'; text: string; meta?: string; at: number };

export function AiPage({
  w,
  mutate,
  busy,
}: {
  w: Workspace;
  mutate: Mutate;
  busy: boolean;
}) {
  const [draft, setDraft] = useState({ ...w.settings });
  const [prompt, setPrompt] = useState('');
  const [chat, setChat] = useState<AiChatEntry[]>([]);
  const [thinking, setThinking] = useState(false);
  const [previewing, setPreviewing] = useState<VoicePreset | null>(null);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const streamRef = useRef<HTMLDivElement>(null);

  const changed = useMemo(
    () =>
      draft.aiEnabled !== w.settings.aiEnabled ||
      draft.aiNaturalLanguage !== w.settings.aiNaturalLanguage ||
      draft.aiAutoSearch !== w.settings.aiAutoSearch ||
      draft.voicePreset !== w.settings.voicePreset ||
      draft.voiceHumanized !== w.settings.voiceHumanized ||
      (draft.openaiKey || '') !== (w.settings.openaiKey || ''),
    [draft, w.settings],
  );

  useEffect(() => {
    if (streamRef.current) streamRef.current.scrollTop = streamRef.current.scrollHeight;
  }, [chat, thinking]);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = '';
      }
    };
  }, []);

  const aiModule = w.modules.find(m => m.id === 'ai');
  const aiCommands = w.commands.filter(c => c.module === 'ai');

  async function ask() {
    const text = prompt.trim();
    if (!text || thinking) return;
    const userEntry: AiChatEntry = { id: `u-${Date.now()}`, role: 'user', text, at: Date.now() };
    setChat(prev => [...prev, userEntry].slice(-40));
    setPrompt('');
    setThinking(true);
    try {
      const res = await fetch('/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: text }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Falha na IA.');
      const entry: AiChatEntry = {
        id: `a-${Date.now()}`,
        role: 'ai',
        text: data.reply || 'Sem resposta.',
        meta:
          data.mode === 'route'
            ? `Roteou para ${w.settings.prefix}${data.command} · ${data.intent} · ${Math.round((data.confidence || 0) * 100)}%`
            : `Resposta direta · ${data.intent}`,
        at: Date.now(),
      };
      setChat(prev => [...prev, entry].slice(-40));
    } catch (error) {
      const errEntry: AiChatEntry = {
        id: `e-${Date.now()}`,
        role: 'ai',
        text: error instanceof Error ? error.message : 'Não consegui responder agora.',
        meta: 'erro',
        at: Date.now(),
      };
      setChat(prev => [...prev, errEntry].slice(-40));
    } finally {
      setThinking(false);
    }
  }

  async function previewVoice(preset: VoicePreset) {
    if (voiceBusy) return;
    setVoiceBusy(true);
    setPreviewing(preset);
    try {
      const res = await fetch('/api/voice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          preset,
          humanized: draft.voiceHumanized,
          text: `Olá! Esta é a voz ${VOICE_PRESET_OPTIONS.find(v => v.id === preset)?.label || preset} do ${w.settings.name}.`,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error || 'Não foi possível gerar a prévia.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      if (!audioRef.current) audioRef.current = new Audio();
      audioRef.current.src = url;
      audioRef.current.onended = () => {
        setPreviewing(null);
        URL.revokeObjectURL(url);
      };
      await audioRef.current.play();
    } catch {
      setPreviewing(null);
    } finally {
      setVoiceBusy(false);
    }
  }

  function stopVoice() {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    setPreviewing(null);
  }

  return (
    <div className="ai-layout">
      <section className="panel ai-console">
        <div className="panel-heading">
          <h2>
            <Brain size={17} />
            Laboratório da IA
          </h2>
          <Status muted={!draft.aiEnabled}>{draft.aiEnabled ? 'IA ativa' : 'IA pausada'}</Status>
        </div>

        <div className="ai-stream" ref={streamRef}>
          {chat.length === 0 && (
            <div className="ai-welcome">
              <span className="ai-orb" aria-hidden="true">
                <Sparkles size={22} />
              </span>
              <h3>Fale naturalmente com o {w.settings.name}</h3>
              <p>
                A IA entende o pedido e aciona o comando certo — ou responde direto. Teste uma frase abaixo ou escreva a sua.
              </p>
              <div className="ai-chip-row">
                {AI_EXAMPLES.slice(0, 4).map(ex => (
                  <button
                    key={ex.text}
                    type="button"
                    className="ai-chip"
                    onClick={() => setPrompt(ex.text)}
                    disabled={thinking}
                  >
                    <Wand2 size={12} />
                    {ex.text}
                  </button>
                ))}
              </div>
            </div>
          )}

          {chat.map(entry => (
            <div key={entry.id} className={`ai-bubble ${entry.role}`}>
              <div className="ai-bubble-head">
                <span className="ai-who">
                  {entry.role === 'user' ? w.settings.author : w.settings.name}
                </span>
                {entry.meta && <span className="ai-meta">{entry.meta}</span>}
              </div>
              <p>{entry.text}</p>
            </div>
          ))}

          {thinking && (
            <div className="ai-bubble ai thinking">
              <div className="ai-bubble-head">
                <span className="ai-who">{w.settings.name}</span>
                <span className="ai-meta">processando</span>
              </div>
              <p className="ai-dots">
                <Loader2 size={14} className="spin" /> Interpretando a intenção e preparando a resposta…
              </p>
            </div>
          )}
        </div>

        <form
          className="ai-composer"
          onSubmit={e => {
            e.preventDefault();
            void ask();
          }}
        >
          <MessageCircleQuestion size={16} />
          <input
            value={prompt}
            onChange={e => setPrompt(e.target.value)}
            placeholder='Ex.: "faz figurinha dessa foto" ou "o que é energia solar?"'
            aria-label="Mensagem para a IA"
            maxLength={400}
          />
          <button type="submit" className="button primary" disabled={!prompt.trim() || thinking}>
            <CornerDownLeft size={14} />
            Enviar
          </button>
        </form>
      </section>

      <aside className="ai-aside">
        <section className="panel ai-controls">
          <div className="panel-heading">
            <h2>
              <Gauge size={16} />
              Controles da IA
            </h2>
            {changed && <span className="tiny-tag amber-tag">Não salvo</span>}
          </div>

          <div className="ai-control-body">
            <div className="ai-switch-row">
              <div>
                <strong>IA ligada</strong>
                <small>Desligue para usar apenas comandos com prefixo.</small>
              </div>
              <Toggle
                checked={draft.aiEnabled}
                label="Ativar IA"
                onChange={() => setDraft(d => ({ ...d, aiEnabled: !d.aiEnabled }))}
              />
            </div>

            <div className="ai-switch-row">
              <div>
                <strong>Entender linguagem natural</strong>
                <small>{w.settings.strictCommands !== false ? 'Sem efeito enquanto “Só comandos” estiver ligado (em Atualizações & Ranking).' : 'Sem prefixo: "baixa esse reel", "faz figurinha".'}</small>
              </div>
              <Toggle
                checked={draft.aiNaturalLanguage}
                label="Linguagem natural"
                onChange={() => setDraft(d => ({ ...d, aiNaturalLanguage: !d.aiNaturalLanguage }))}
              />
            </div>

            <div className="ai-switch-row">
              <div>
                <strong>Pesquisa automática</strong>
                <small>Quando não souber, pesquisa e resume com fontes.</small>
              </div>
              <Toggle
                checked={draft.aiAutoSearch}
                label="Pesquisa automática"
                onChange={() => setDraft(d => ({ ...d, aiAutoSearch: !d.aiAutoSearch }))}
              />
            </div>

            <label className="field ai-key-field">
              Chave OpenAI (opcional)
              <input
                type="password"
                autoComplete="off"
                placeholder="sk-… (deixe vazio para IA local gratuita)"
                value={draft.openaiKey || ''}
                onChange={e => setDraft(d => ({ ...d, openaiKey: e.target.value }))}
                maxLength={240}
              />
              <small>Sem chave a IA usa o motor local + pesquisa. Com chave, respostas ficam mais criativas.</small>
            </label>
          </div>

          <div className="ai-control-footer">
            <button
              type="button"
              className="button primary"
              disabled={!changed || busy}
              onClick={() => void mutate({ type: 'settings', settings: { ...w.settings, ...draft } })}
            >
              <Check size={15} />
              {busy ? 'Salvando…' : 'Aplicar no bot'}
            </button>
          </div>
        </section>

        <section className="panel ai-voice">
          <div className="panel-heading">
            <h2>
              <AudioLines size={16} />
              Voz humanizada do {w.settings.prefix}fst
            </h2>
            <span className="tiny-tag green-tag">Anti-robô</span>
          </div>

          <div className="ai-voice-body">
            <div className="ai-switch-row compact">
              <div>
                <strong>Processamento humanizado</strong>
                <small>Timbre, respiração, ritmo e compressão de estúdio.</small>
              </div>
              <Toggle
                checked={draft.voiceHumanized}
                label="Voz humanizada"
                onChange={() => setDraft(d => ({ ...d, voiceHumanized: !d.voiceHumanized }))}
              />
            </div>

            <div className="voice-grid" role="radiogroup" aria-label="Escolha da voz">
              {VOICE_PRESET_OPTIONS.map(preset => {
                const active = draft.voicePreset === preset.id;
                const isPlaying = previewing === preset.id;
                return (
                  <div key={preset.id} className={`voice-card ${active ? 'active' : ''}`}>
                    <button
                      type="button"
                      className="voice-select"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setDraft(d => ({ ...d, voicePreset: preset.id }))}
                    >
                      <span className="voice-icon">
                        {preset.id === 'warm' ? <Waves size={15} /> : preset.id === 'bright' ? <Sparkles size={15} /> : preset.id === 'calm' ? <Volume2 size={15} /> : <Mic size={15} />}
                      </span>
                      <span className="voice-text">
                        <strong>{preset.label}</strong>
                        <small>{preset.hint}</small>
                      </span>
                      {active && <Check size={14} className="voice-check" />}
                    </button>
                    <button
                      type="button"
                      className="voice-play"
                      onClick={() => (isPlaying ? stopVoice() : void previewVoice(preset.id))}
                      disabled={voiceBusy && !isPlaying}
                      aria-label={isPlaying ? `Parar prévia ${preset.label}` : `Ouvir prévia ${preset.label}`}
                      title={isPlaying ? 'Parar' : 'Ouvir prévia'}
                    >
                      {isPlaying ? <Square size={12} /> : <Play size={12} />}
                    </button>
                  </div>
                );
              })}
            </div>

            <p className="voice-note">
              A prévia usa o mesmo pipeline do WhatsApp: texto tratado (abreviações, números e pausas) + filtro de voz + Opus.
            </p>
          </div>
        </section>

        <section className="panel ai-routing">
          <div className="panel-heading">
            <h2>
              <Route size={16} />
              Como a IA interpreta
            </h2>
            <span className="section-index">{AI_EXAMPLES.length} PADRÕES</span>
          </div>
          <ul className="routing-list">
            {AI_EXAMPLES.map(ex => (
              <li key={ex.text}>
                <span className="routing-phrase">“{ex.text}”</span>
                <span className="routing-arrow">→</span>
                <code>{w.settings.prefix}{ex.maps.replace('!', '')}</code>
                <small>{ex.hint}</small>
              </li>
            ))}
          </ul>
        </section>

        <section className="panel ai-status-card">
          <div className="ai-status-grid">
            <div>
              <IconTile icon={Brain} tone="lime" size={16} small />
              <span>Módulo IA</span>
              <strong>{aiModule?.enabled ? 'Ativo' : 'Pausado'}</strong>
            </div>
            <div>
              <IconTile icon={Sparkles} tone="blue" size={16} small />
              <span>Comandos IA</span>
              <strong>{aiCommands.filter(c => c.enabled).length}</strong>
            </div>
            <div>
              <IconTile icon={Mic} tone="purple" size={16} small />
              <span>Voz</span>
              <strong>{draft.voiceHumanized ? VOICE_PRESET_OPTIONS.find(v => v.id === draft.voicePreset)?.label : 'Bruta'}</strong>
            </div>
          </div>
        </section>
      </aside>
    </div>
  );
}
