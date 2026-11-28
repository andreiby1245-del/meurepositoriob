'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { X, Check, Copy, Terminal, Braces, GitBranch, Cloud, CodeXml, Film, Image, QrCode, Search, type LucideIcon } from 'lucide-react';

export function ForgeMark({ size = 36 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true"><path d="M17 3h6v5h5.5A7.5 7.5 0 0 1 36 15.5V19h3v9h-3v3a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5v-3H1v-9h3v-3.5A7.5 7.5 0 0 1 11.5 8H17V3Z" fill="currentColor"/><path d="M10 17a3 3 0 0 1 3-3h14a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H13a3 3 0 0 1-3-3v-8Z" fill="#162018"/><path d="M14 18h4v6h-4zm8 0h4v6h-4z" fill="currentColor"/><path d="M16 31h8" stroke="#162018" strokeWidth="2" strokeLinecap="round"/></svg>;
}
export function IconTile({ icon: Icon, tone = 'lime', size = 18, small = false }: { icon: LucideIcon; tone?: string; size?: number; small?: boolean }) {
  return <span className={`icon-tile tone-${tone} ${small ? 'small' : ''}`}><Icon size={size} strokeWidth={1.65}/></span>;
}
export function Status({ children, muted = false }: { children: ReactNode; muted?: boolean }) { return <span className={`status-pill ${muted ? 'muted' : ''}`}><i className="status-dot"/>{children}</span>; }
export function Toggle({ checked, onChange, label, disabled = false }: { checked: boolean; onChange: () => void; label: string; disabled?: boolean }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={onChange} className={`toggle ${checked ? 'on' : ''}`}><span/></button>;
}
export function Modal({ title, subtitle, children, close, wide = false }: { title: string; subtitle?: string; children: ReactNode; close: () => void; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null); const latestClose = useRef(close); latestClose.current = close;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null; const overflow = document.body.style.overflow; document.body.style.overflow = 'hidden';
    const focus = window.setTimeout(() => (ref.current?.querySelector('[data-autofocus]') as HTMLElement | null ?? ref.current)?.focus(), 25);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') latestClose.current();
      if (e.key !== 'Tab' || !ref.current) return;
      const nodes = Array.from(ref.current.querySelectorAll<HTMLElement>('button:not([disabled]), input, textarea, select, a[href], [tabindex="0"]')).filter(el => el.offsetParent !== null);
      const first = nodes[0], last = nodes[nodes.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) { e.preventDefault(); last?.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => { clearTimeout(focus); document.body.style.overflow = overflow; document.removeEventListener('keydown', onKey); previous?.focus(); };
  }, []);
  return <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) close(); }}><div ref={ref} className={`modal ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}><div className="modal-heading"><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div><button type="button" className="icon-button" aria-label="Fechar janela" title="Fechar" onClick={close}><X size={18}/></button></div>{children}</div></div>;
}
export function CopyCode({ code }: { code: string }) {
  const [copied, setCopied] = useState(false), [error, setError] = useState(false);
  return <div className="code-block"><Terminal size={15}/><code>{code}</code><button type="button" className="icon-button" title={copied ? 'Copiado' : 'Copiar comando'} aria-label="Copiar comando" onClick={async () => { try { await navigator.clipboard.writeText(code); setCopied(true); setTimeout(() => setCopied(false), 1600); } catch { setError(true); } }}>{copied ? <Check size={15}/> : <Copy size={15}/>}</button>{error && <small>Selecione o texto para copiar.</small>}</div>;
}
export function TechMark({ id }: { id: string }) {
  if (id === 'node') return <span className="tech-mark node-mark"><svg viewBox="0 0 36 40" width="31" height="35" aria-hidden="true"><path d="M18 2.5 33 11v18l-15 8.5L3 29V11Z" fill="none" stroke="currentColor" strokeWidth="2.1"/><text x="18" y="26" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="16" fontWeight="600" fill="currentColor">JS</text></svg></span>;
  if (id === 'vscode') return <span className="tech-mark vscode-mark"><svg width="33" height="33" viewBox="0 0 32 32" aria-hidden="true"><path d="m22.8 2 7.2 3.4v21.2L22.8 30 10.4 19.2l-6.3 4.9L1 22.5V9.5l3.1-1.6 6.3 4.9L22.8 2ZM5 12v8l3.3-4L5 12Zm8.7 4 9.1 7.3V8.7L13.7 16Z" fill="currentColor"/></svg></span>;
  const Icon = id === 'git' ? GitBranch : id === 'qr' ? QrCode : id === 'meta' || id === 'https' ? Cloud : id === 'prettier' ? Braces : id === 'ffmpeg' ? Film : id === 'brave' ? Search : id === 'sharp' ? Image : CodeXml;
  return <span className={`tech-mark ${id}-mark`}><Icon size={29} strokeWidth={1.8}/></span>;
}
