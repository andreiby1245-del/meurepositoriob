import { getWorkspace } from '@/lib/workspace';
import { zipSync, strToU8 } from 'fflate';
import { buildPackageJson, publicOrigin, readBotScripts, BOT_RELEASE } from '@/lib/bot-files';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const format = url.searchParams.get('format');
    const { settings, commands, modules, channels } = await getWorkspace();
    const scripts = await readBotScripts();
    const updateUrl = `${publicOrigin(request)}/api/update`;
    const exportSettings = { ...settings, updateUrl, updateAutoCheck: true, aiDailyLimit: settings.aiDailyLimit ?? 25 };

    const windowsBat = [
      '@echo off',
      'chcp 65001 >nul',
      `title ${settings.name} - WhatsApp QR Code (PC)`,
      'cd /d "%~dp0"',
      'echo ==========================================================',
      `echo   ${settings.name} - Conexao WhatsApp Web via QR Code`,
      `echo   Autoria: ${settings.author}`,
      'echo ==========================================================',
      'echo.',
      'where node >nul 2>nul',
      'if %errorlevel% neq 0 (',
      '  echo [!] Node.js nao foi encontrado no seu PC.',
      '  echo Baixe e instale o Node.js LTS em: https://nodejs.org/pt/download',
      '  echo Depois feche e clique duas vezes neste arquivo novamente.',
      '  pause',
      '  exit /b 1',
      ')',
      'if not exist "node_modules" (',
      '  echo [1/2] Primeira execucao: instalando pacotes do bot automaticamente...',
      '  call npm install',
      '  if %errorlevel% neq 0 (',
      '    echo [!] Falha ao instalar pacotes com npm install. Verifique sua internet.',
      '    pause',
      '    exit /b 1',
      '  )',
      ')',
      'echo Verificando yt-dlp (download Instagram/TikTok/YouTube)...',
      'where yt-dlp >nul 2>nul',
      'if %errorlevel% neq 0 (',
      '  echo [i] yt-dlp nao encontrado. Para !b funcionar: winget install yt-dlp.yt-dlp',
      '  echo     Depois feche e abra este arquivo de novo.',
      ')',
      'echo [2/2] Iniciando o bot e abrindo o painel do QR Code no navegador...',
      'start "" cmd /c "timeout /t 2 /nobreak >nul & start http://127.0.0.1:3001"',
      'node --env-file-if-exists=.env main.mjs',
      'echo.',
      'pause',
      '',
    ].join('\r\n');

    const consoleBat = [
      '@echo off',
      'chcp 65001 >nul',
      `title ${settings.name} - Modo Console Offline`,
      'cd /d "%~dp0"',
      'node main.mjs --console',
      'pause',
      '',
    ].join('\r\n');

    const unixSh = [
      '#!/usr/bin/env bash',
      'set -e',
      'cd "$(dirname "$0")"',
      'if ! command -v node >/dev/null 2>&1; then',
      '  echo "[!] Node.js 20+ não encontrado. Instale em: https://nodejs.org/pt/download"',
      '  exit 1',
      'fi',
      'if [ ! -d "node_modules" ]; then',
      '  echo "[1/2] Primeira execução: instalando bibliotecas (baileys, sharp, node-webpmux, qrcode)..."',
      '  npm install',
      'fi',
      'if ! command -v yt-dlp >/dev/null 2>&1; then',
      '  echo "[i] yt-dlp nao encontrado. Para !b: pip install -U yt-dlp  ou  brew install yt-dlp"',
      'fi',
      'echo "[2/2] Abrindo página HTML local (http://127.0.0.1:3001) e gerando QR Code no Bash..."',
      'if command -v xdg-open >/dev/null 2>&1; then (sleep 2 && xdg-open http://127.0.0.1:3001 >/dev/null 2>&1 || true) &',
      'elif command -v open >/dev/null 2>&1; then (sleep 2 && open http://127.0.0.1:3001 >/dev/null 2>&1 || true) &',
      'elif command -v cmd.exe >/dev/null 2>&1; then (sleep 2 && cmd.exe /c start http://127.0.0.1:3001 >/dev/null 2>&1 || true) &',
      'fi',
      'node --env-file-if-exists=.env main.mjs',
      '',
    ].join('\n');

    const readme = `# ${settings.name} — Bot WhatsApp Web via QR Code (PC)

Autoria configurada nas figurinhas e comandos: **${settings.author}**

Este pacote conecta direto ao seu WhatsApp escaneando o **QR Code** (Aparelhos conectados do WhatsApp Web), **sem precisar de conta Meta Developer, sem tokens, sem webhook e sem arquivo .env obrigatório**.

## 1. Como ligar no PC (jeito mais prático)

### No Windows (2 cliques)
1. Instale o **Node.js LTS** (versão 20 ou 22+) em https://nodejs.org/pt/download (só precisa instalar uma vez).
2. Extraia esta pasta do ZIP em qualquer lugar do seu PC (ex.: Área de Trabalho ou Documentos).
3. Dê **dois cliques em \`INICIAR-WINDOWS.bat\`**:
   - Na primeira vez, ele instala os pacotes automaticamente (\`npm install\`).
   - Em seguida, abre \`http://127.0.0.1:3001\` no seu navegador com o **QR Code nítido** (e também mostra no terminal).
 4. No celular, abra o **WhatsApp → Aparelhos conectados → Conectar um aparelho** e aponte a câmera para o QR Code!
 
 **Se não conseguir ler o QR:** na mesma página, informe seu número completo com DDI + DDD (ex.: 5511999999999) e clique em **Gerar QR + código**. Quando o WhatsApp devolver o código de 8 caracteres, ele aparecerá abaixo do QR e no terminal. No celular escolha **Conectar com número** e digite o código. O número fica no seu \`config.json\` local; ao reiniciar o bot, o código será solicitado automaticamente junto ao novo QR. Sem número, o WhatsApp não fornece um código e somente o QR pode ser exibido.
 
 Pronto! A sessão fica salva na pasta \`sessao-whatsapp\`. Nas próximas vezes que você abrir o \`INICIAR-WINDOWS.bat\`, ele reconecta sozinho sem pedir o QR Code de novo.

### No Linux, macOS ou Termux
\`\`\`bash
sh iniciar.sh
\`\`\`
Abra \`http://127.0.0.1:3001\` no navegador ou escaneie o QR Code impresso no terminal.

## 2. Inteligência Artificial integrada

O bot **entende linguagem natural** — não precisa decorar comandos. Basta escrever normalmente:

- "faz figurinha dessa foto" → cria a figurinha
- "figurinha com som desse vídeo" → figurinha animada com áudio
- "figurinha falando: bom dia galera" → figurinha com **voz humanizada**
- "anima esse vídeo" → figurinha animada
- "baixa esse reel https://instagram.com/reel/..." → download
- "o que é buraco negro?" → pesquisa com resumo da IA
- "me explica juros compostos" → resposta da IA

### Voz humanizada do \`${settings.prefix}fst\`
O texto passa por um tratamento antes de virar áudio: abreviações são expandidas (vc → você, blz → beleza),
números e horários são lidos naturalmente, emojis são removidos e micro-pausas de respiração são inseridas.
Depois o áudio recebe um filtro de estúdio (timbre, presença, compressão e loudness) para **não soar robótico**.

Preset ativo: **${settings.voicePreset || 'natural'}** · Humanização: **${settings.voiceHumanized !== false ? 'ligada' : 'desligada'}**

### Canais com encaminhamento automático
${(channels && channels.length)
  ? channels.map(c => `- **${c.label}** → \`${c.target}\` (${c.enabled ? 'ativo' : 'pausado'})`).join('\n')
  : '- Nenhum canal configurado ainda. Adicione no Painel → Canais.'}

Quando alguém de um **grupo** cria uma figurinha com som (\`${settings.prefix}fs\` ou \`${settings.prefix}fst\`),
o bot responde no grupo **e encaminha automaticamente** para cada canal ativo, com o crédito de quem criou.

## Novidades ${BOT_RELEASE}

- **Atualização ao vivo:** em \`http://127.0.0.1:3001\` → **🔄 Atualizações**, clique em *Importar agora*. O bot baixa só os arquivos alterados, faz backup e reinicia sozinho **sem fechar a janela** e sem pedir QR de novo. Fonte configurada: \`${updateUrl}\`.
- **Figurinhas que falam:** \`${settings.prefix}fs\` ou \`${settings.prefix}fst\` com foto → a IA detecta o que há na imagem e cria uma fala divertida (sem texto escrito na figurinha).
- **IA gratuita:** cole uma chave grátis do **Google Gemini** (aistudio.google.com/apikey) ou **Groq** (console.groq.com/keys) na aba Inteligência IA. Limite diário por usuário (padrão 25) com avisos automáticos; \`${settings.prefix}limite\` mostra o saldo.
- **Jogos e rank:** \`${settings.prefix}jogo\`, \`${settings.prefix}quiz facil|medio|dificil\`, \`${settings.prefix}adivinha\`, \`${settings.prefix}embaralha\`, \`${settings.prefix}rank\`, \`${settings.prefix}pontos\`. Figurinhas e downloads também dão pontos.
- **Intervalos inteligentes** entre comandos, ajustáveis em **🏆 Rank & Jogos**.

## 3. Comandos rápidos

- \`${settings.prefix}menu\` e \`${settings.prefix}ajuda\` — lista todos os comandos ativos.
- \`${settings.prefix}f\` — figurinha de foto (envie com legenda ou responda a uma foto).
- \`${settings.prefix}fs\` — figurinha com som nativo (vídeo curto até 10s ou foto).
- \`${settings.prefix}fst texto\` — figurinha com voz humanizada a partir do texto.
- \`${settings.prefix}a\` — animar vídeo MP4 curto (até 10s / 15 MB) + áudio do trecho.
- \`${settings.prefix}b link\` — baixar Instagram Reels, TikTok e YouTube/Shorts (requer yt-dlp no PC).
- \`${settings.prefix}p pesquisa\` — pesquisa inteligente com resumo da IA e fontes.
- \`${settings.prefix}ia pergunta\` — conversa direta com a inteligência artificial.
- \`${settings.prefix}ping\`, \`${settings.prefix}hora\`, \`${settings.prefix}data\`, \`${settings.prefix}ola\`, \`${settings.prefix}sobre\` e \`${settings.prefix}contato\`.

Todas as figurinhas saem com o pacote **${settings.name}** e autoria **${settings.author}**.

## 3. O que instalar no PC (extensões e programas)

- **Node.js LTS (Obrigatório)**: https://nodejs.org/pt/download — já traz o \`npm\`.
- **FFmpeg (Recomendado para som e figurinhas animadas)**:
  - No Windows, abra o PowerShell ou CMD e rode:
    \`winget install --id Gyan.FFmpeg.Shared --exact\`
  - No Ubuntu/Debian: \`sudo apt update && sudo apt install -y ffmpeg\`
  - No macOS: \`brew install ffmpeg\`
  - Sem o FFmpeg, comandos de texto, pesquisa, download de MP4 e figurinhas estáticas (\`${settings.prefix}figurinha\`) já funcionam normalmente!
- **Extensões de VS Code ou navegador**: **Nenhuma é necessária!** (VS Code e Prettier são opcionais, apenas se quiser editar \`config.json\` ou o código).

## 4. Boas práticas e avisos importantes

- **Conexão WhatsApp Web (Baileys)**: funciona como um Aparelho Conectado do WhatsApp Web. Como não é a API empresarial da Meta, use de forma pessoal/moderada e **não faça disparos automáticos em massa (spam)** para evitar bloqueios no número pelo WhatsApp.
- **Privacidade**: nunca compartilhe a pasta \`sessao-whatsapp\` com terceiros — ela guarda as chaves do seu aparelho conectado. Para trocar de número, clique em **Trocar número** em \`http://127.0.0.1:3001\` ou apague a pasta \`sessao-whatsapp\`.
- **Projeto independente**: código autoral gerado pelo BotForge Studio, sem reutilizar arquivos proprietários do Aleatory MD.
`;

    const envExample = [
      '# Arquivo .env 100% OPCIONAL! O bot funciona via QR Code sem criar .env.',
      '# Porta do painel local do QR Code no PC (padrão: 3001):',
      'PORT=3001',
      '# Opcional: chave da Brave Search API (melhora a pesquisa !p):',
      'BRAVE_SEARCH_API_KEY=',
      '# IA GRATUITA (recomendado): Google Gemini — https://aistudio.google.com/apikey',
      'GEMINI_API_KEY=',
      '# IA GRATUITA alternativa: Groq — https://console.groq.com/keys',
      'GROQ_API_KEY=',
      '# Opcional: chave OpenAI para a IA responder de forma mais criativa (!ia):',
      'OPENAI_API_KEY=',
      'OPENAI_MODEL=gpt-4o-mini',
      '# Opcional: caminho manual do ffmpeg caso não esteja no PATH:',
      'FFMPEG_PATH=',
      '',
    ].join('\n');

    const files: Record<string, string> = {
      'INICIAR-WINDOWS.bat': windowsBat,
      'MODO-CONSOLE.bat': consoleBat,
      'iniciar.sh': unixSh,
      ...scripts,
      'config.json': JSON.stringify({ settings: exportSettings, commands, modules, channels: channels ?? [] }, null, 2),
      'package.json': buildPackageJson(settings.author),
      'README.md': readme,
      '.gitignore': 'sessao-whatsapp/\nnode_modules/\n.env\n*.log\ndados/\n.backup/\n',
      '.env.example': envExample,
    };

    if (format === 'bundle') {
      return Response.json({ files }, { headers: { 'Cache-Control': 'no-store' } });
    }

    const archive = zipSync(Object.fromEntries(Object.entries(files).map(([name, content]) => ['bmax-2.0/' + name, strToU8(content)])));
    return new Response(Buffer.from(archive), {
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="bmax-2.0-whatsapp-pc.zip"',
        'Content-Length': String(archive.length),
        'Cache-Control': 'no-store',
      },
    });
  } catch {
    return Response.json({ error: 'Não foi possível exportar o projeto. Confira a conexão do workspace.' }, { status: 500 });
  }
}
