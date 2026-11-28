'use client';
import { useEffect, useState } from 'react';
import { Check, Copy, Download, FolderDown, RefreshCw, Terminal } from 'lucide-react';
import { Modal } from './ui';

type BundleFiles = Record<string, string>;

function toUtf8Base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function ExportModal({
  close,
  onZipBlobDownload,
}: {
  close: () => void;
  onZipBlobDownload: () => Promise<void>;
}) {
  const [files, setFiles] = useState<BundleFiles | null>(null);
  const [err, setErr] = useState('');
  const [mode, setMode] = useState<'bash' | 'powershell'>('bash');
  const [copied, setCopied] = useState(false);
  const [savingPicker, setSavingPicker] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/export?format=bundle', { cache: 'no-store' })
      .then(r => {
        if (!r.ok) throw new Error();
        return r.json();
      })
      .then(data => {
        if (!cancelled && data?.files) setFiles(data.files);
      })
      .catch(() => {
        if (!cancelled) setErr('Não foi possível carregar o pacote de instalação.');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const payloadB64 = files ? toUtf8Base64(JSON.stringify(files)) : '';

  const bashScript = payloadB64
    ? `mkdir -p bmax-2.0 && cd bmax-2.0 && node -e "const fs=require('fs');const f=JSON.parse(Buffer.from('${payloadB64}','base64').toString('utf8'));for(const[k,v]of Object.entries(f))fs.writeFileSync(k,v);" && chmod +x iniciar.sh && bash iniciar.sh`
    : '';

  const psScript = payloadB64
    ? `New-Item -ItemType Directory -Force bmax-2.0 | Out-Null; Set-Location bmax-2.0; node -e "const fs=require('fs');const f=JSON.parse(Buffer.from('${payloadB64}','base64').toString('utf8'));for(const[k,v]of Object.entries(f))fs.writeFileSync(k,v);"; .\\INICIAR-WINDOWS.bat`
    : '';

  const activeCmd = mode === 'bash' ? bashScript : psScript;

  async function saveWithPicker() {
    setSavingPicker(true);
    try {
      const r = await fetch('/api/export', { cache: 'no-store' });
      if (!r.ok) throw new Error();
      const buf = await r.arrayBuffer();
      const picker = (window as unknown as {
        showSaveFilePicker?: (opts: unknown) => Promise<{ createWritable: () => Promise<{ write: (d: ArrayBuffer) => Promise<void>; close: () => Promise<void> }> }>;
      }).showSaveFilePicker;
      if (picker) {
        const handle = await picker({
          suggestedName: 'bmax-2.0-whatsapp-pc.zip',
          types: [{ description: 'Arquivo ZIP', accept: { 'application/zip': ['.zip'] } }],
        });
        const writable = await handle.createWritable();
        await writable.write(buf);
        await writable.close();
      } else {
        await onZipBlobDownload();
      }
    } catch {
      // Fallback caso o usuário cancele ou o navegador não suporte showSaveFilePicker
      await onZipBlobDownload();
    } finally {
      setSavingPicker(false);
    }
  }

  async function copyScript() {
    if (!activeCmd) return;
    try {
      await navigator.clipboard.writeText(activeCmd);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setErr('Selecione o comando abaixo e pressione Ctrl+C.');
    }
  }

  return (
    <Modal
      title="Colocar o bot no seu PC"
      subtitle="Escolha baixar o .zip ou criar a pasta direto pelo Bash / PowerShell (sem depender de download)."
      close={close}
      wide
    >
      <div className="form-body compact">
        <div className="export-option-box">
          <div className="export-option-head">
            <FolderDown size={17} />
            <div>
              <strong>Opção 1 — Baixar arquivo ZIP para extrair</strong>
              <small>Depois de extrair, dê 2 cliques em INICIAR-WINDOWS.bat ou rode bash iniciar.sh.</small>
            </div>
          </div>
          <div className="export-buttons-row">
            <button type="button" className="button primary" onClick={() => void onZipBlobDownload()}>
              <Download size={15} />
              Baixar .zip agora
            </button>
            <button type="button" className="button secondary" disabled={savingPicker} onClick={() => void saveWithPicker()}>
              {savingPicker ? 'Salvando...' : 'Escolher onde salvar (.zip)'}
            </button>
            <a href="/api/export" download="bmax-2.0-whatsapp-pc.zip" className="button secondary">
              Link direto (.zip)
            </a>
          </div>
        </div>

        <div className="export-option-box">
          <div className="export-option-head">
            <Terminal size={17} />
            <div>
              <strong>Opção 2 — Se o navegador bloquear o download (1 comando)</strong>
              <small>
                Cole no <b>Git Bash / Linux / macOS</b> ou no <b>PowerShell (Windows)</b>. Ele cria a pasta <code>bmax-2.0</code> com o <b>Painel HTML completo</b>, instala as bibliotecas, gera o <b>QR Code no Bash</b> e abre <code>http://127.0.0.1:3001</code>!
              </small>
            </div>
          </div>

          <div className="os-tabs" style={{ marginTop: 4 }}>
            <button type="button" className={mode === 'bash' ? 'active' : ''} onClick={() => setMode('bash')}>
              Bash (Git Bash / Linux / Mac)
            </button>
            <button type="button" className={mode === 'powershell' ? 'active' : ''} onClick={() => setMode('powershell')}>
              PowerShell (Windows)
            </button>
          </div>

          {err ? (
            <div className="form-error">{err}</div>
          ) : (
            <>
              <div className="export-cmd-row">
                <input
                  readOnly
                  value={activeCmd || 'Gerando comando...'}
                  aria-label="Comando completo para instalar no PC"
                  onFocus={e => e.currentTarget.select()}
                />
                <button type="button" className="button primary" disabled={!activeCmd} onClick={() => void copyScript()}>
                  {copied ? <Check size={15} /> : <Copy size={15} />}
                  {copied ? 'Copiado!' : 'Copiar comando'}
                </button>
              </div>
              <small className="field-help">
                Pré-requisito único no PC: <b>Node.js LTS</b> (20 ou 22+). Bibliotecas instaladas automaticamente: <code>baileys</code>, <code>sharp</code>, <code>node-webpmux</code>, <code>qrcode</code>, <code>qrcode-terminal</code>. Para som/animação: <b>FFmpeg</b>.
              </small>
            </>
          )}
        </div>
        <LiveUpdateBox />
      </div>
      <div className="modal-footer">
        <button type="button" className="button secondary" onClick={close}>
          Fechar
        </button>
      </div>
    </Modal>
  );
}

function LiveUpdateBox() {
  const [url, setUrl] = useState('');
  const [info, setInfo] = useState<{ version: string; files: number } | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  useEffect(() => {
    const link = `${window.location.origin}/api/update`;
    setUrl(link);
    fetch('/api/update', { cache: 'no-store' })
      .then(r => r.json())
      .then((d: { version?: string; files?: unknown[] }) => { if (d.version) setInfo({ version: d.version, files: d.files?.length || 0 }); })
      .catch(() => {});
  }, []);
  return (
    <div className="export-option-box">
      <div className="export-option-head">
        <RefreshCw size={17} />
        <div>
          <strong>Atualização ao vivo — sem baixar o ZIP de novo</strong>
          <small>
            No bot rodando no PC, abra <code>http://127.0.0.1:3001</code> → <b>🔄 Atualizações</b>, cole este link como fonte e clique em <b>Importar agora</b>. Toda alteração feita aqui fica disponível na hora; o bot reinicia sozinho mantendo a sessão do WhatsApp.
          </small>
        </div>
      </div>
      <div className="export-cmd-row">
        <input readOnly value={url} aria-label="Link de atualização ao vivo" onFocus={e => e.currentTarget.select()} />
        <button
          type="button"
          className="button primary"
          disabled={!url}
          onClick={() => { void navigator.clipboard?.writeText(url).then(() => { setCopiedLink(true); setTimeout(() => setCopiedLink(false), 1800); }); }}
        >
          {copiedLink ? <Check size={15} /> : <Copy size={15} />}
          {copiedLink ? 'Copiado!' : 'Copiar link'}
        </button>
      </div>
      <small className="field-help">
        {info ? <>Versão publicada agora: <code>{info.version}</code> · {info.files} arquivos monitorados. </> : null}
        Também aceita o seu GitHub (<code>https://github.com/andreiby1245-del/meurepositoriob</code>), lendo a pasta <code>src/bot</code>.
      </small>
    </div>
  );
}
