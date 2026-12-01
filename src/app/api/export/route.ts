import { getWorkspace } from '@/lib/workspace';
import { BOT_SCRIPT_FILES, botPackageJson } from '@/lib/bot-files';
import { zipSync, strToU8 } from 'fflate';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const format = url.searchParams.get('format');
    const { settings, commands, modules, channels } = await getWorkspace();
    const dir = path.join(process.cwd(), 'src', 'bot');
    const scriptNames = [...BOT_SCRIPT_FILES];
    const scripts = await Promise.all(scriptNames.map(name => readFile(path.join(dir, name), 'utf8')));

    const pkg = botPackageJson(settings.author);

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

## Novidades da versão 2.2

- **Atualização pelo painel, sem fechar o bot:** aba Atualizações em http://127.0.0.1:3001. O bot baixa só o que mudou, guarda backup e religa o núcleo sozinho.
- **Ranking e pontos:** ${settings.prefix}rank e ${settings.prefix}pontos. Criar figurinhas e baixar vídeos dá pontos.
- **Jogos com 3 dificuldades:** ${settings.prefix}quiz, ${settings.prefix}forca, ${settings.prefix}conta, ${settings.prefix}numero e ${settings.prefix}anagrama (acrescente facil, medio ou dificil).
- **Voz que enxerga a imagem:** em ${settings.prefix}fs com foto, a IA identifica o que aparece e narra uma fala divertida. As figurinhas saem sem texto escrito.
- **IA gratuita:** cole uma chave Groq ou Google Gemini na aba Intervalos & IA grátis. Há limite diário por pessoa, com aviso no WhatsApp.
- **Intervalos ajustáveis:** tempo entre comandos por pessoa, pausa de digitação e reconexão progressiva.

### 2.2.1

- **Corte automático no ${settings.prefix}fs:** vídeo de qualquer duração (até 64 MB) vira figurinha com som usando os primeiros 10s. Para escolher o trecho: ${settings.prefix}fs 0:20 (começa em 20s) ou ${settings.prefix}fs 5-12.
- **Figurinhas animadas mais rápidas:** a conversão para WebP animado ficou dezenas de vezes mais rápida.

### 2.8.1

- **${settings.prefix}fsw com link — corrigido:** o erro "memes.resolveSoundLink is not a function" foi resolvido. Agora vale qualquer link do Myinstants (página do som com ou sem www e com ou sem /pt/, link direto .mp3, com texto junto) e o bot pega o **som principal** da página (antes podia cair em um som relacionado).

### 2.8.0

- **${settings.prefix}fsw com link:** cole o link de um som do Myinstants (página do som ou .mp3) ou de um post do Melhores Memes junto com a foto/vídeo e a figurinha sai com exatamente esse som.
- **Pesquisa com APIs:** além da Brave, aceite chaves da Tavily e da Serper (Intervalos & IA grátis). A primeira que responder é usada; sem chave, segue a busca sem chave.
- **${settings.prefix}ping** mostra o tempo médio de geração das figurinhas por comando (!f, !fs, !a…) e a latência da própria mensagem.
- **Boas-vindas** agora vão com menção e um cartão de imagem com o nome do grupo (desligável).
- **Desempenho:** os sons baixados ficam em cache em dados/sons (até 120 arquivos), então repetir um som não baixa de novo.

### 2.7.1

- **Tamanho no EXIF:** todas as figurinhas (fotos, cartões de texto/voz/som e vídeos, nos modos inteira e cheia) agora gravam sticker-width e sticker-height = 512 nos metadados. O WhatsApp — em especial no iOS, Web e Business — lê o tamanho de lá; sem esses campos, algumas figurinhas apareciam pequenas ou esticadas mesmo estando em 512×512.

### 2.7.0

- **Aviso de atualização:** depois que o painel importa uma atualização e o bot religa, ele avisa nos grupos (e para você) que foi atualizado, com a versão e o que mudou. Pause o comando ${settings.prefix}avisodeatualizacao para desligar.
- **Boas-vindas:** quando alguém entra no grupo, o bot manda uma saudação com o nome da pessoa (máx. 1 a cada 8 s e 20 por hora, para não virar spam; uma vez por pessoa). Pause ${settings.prefix}bemvindo para desligar.
- **${settings.prefix}menu novo:** agrupado por seção (figurinhas, jogos, IA, downloads…), com emoji em cada comando e cabeçalho com a versão.

### 2.6.2

- **Gemini:** os modelos 3.x não aceitam mais thinkingBudget; o bot agora usa thinkingLevel e, quando o Google responde "use models/gemini-3.8-flash", segue a dica na hora. Corrige o "aborted due to timeout".
- **Mistral:** "You need a subscription" significa que a conta não tem o plano de API ativado — ative o plano gratuito *Experiment* em console.mistral.ai → Billing (pede verificação por telefone).
- **OpenRouter:** "Provider returned error" é falha do modelo gratuito específico; o bot passa a tentar os outros modelos :free em vez de desistir.
- **OpenAI:** "no credits remaining" → é paga; sem créditos o bot ignora a chave.
- **Novos provedores gratuitos:** NVIDIA NIM (chave nvapi- em build.nvidia.com, ~40 pedidos/min, com visão) e SambaNova. O **GitHub Models foi desligado em 30/07/2026** e não funciona mais em lugar nenhum.

### 2.6.1

- **Tamanho padrão do WhatsApp:** todas as figurinhas (fotos e vídeos) saem em 512×512. Vídeos pesados antes eram reduzidos a 360, 300, 240 ou 180 px para caber nos 500 KB — ficavam pequenos e borrados. Agora a resolução não muda: o bot reduz só quadros por segundo e qualidade e, em último caso, a duração.
- **Enquadramento:** em Intervalos & IA grátis, escolha entre *Inteira* (mídia completa, sobras transparentes — padrão) e *Cheia* (preenche o quadro recortando as pontas de retratos e paisagens). Vale para ${settings.prefix}f, ${settings.prefix}fs, ${settings.prefix}fst, ${settings.prefix}a, ${settings.prefix}fsa e ${settings.prefix}fsw.

### 2.6.0

- **${settings.prefix}fsa agora é um menu:** envie a foto ou vídeo com ${settings.prefix}fsa e escolha o som numa lista numerada (10 por página). ${settings.prefix}fsa 3 escolhe, ${settings.prefix}fsa mais / voltar muda de página, ${settings.prefix}fsa buscar gato filtra pelo nome (em português também), ${settings.prefix}fsa sorteio deixa com o bot e ${settings.prefix}fsa ia usa a melhor sugestão da IA. O menu dura 10 minutos por pessoa.
- Com chave de IA com visão, as 5 sugestões para a sua mídia aparecem primeiro (✨); os sons que o grupo rejeitou vão para o fim.

### 2.5.0

- **${settings.prefix}fsa com vídeo:** a IA olha um quadro do vídeo e escolhe o som; a figurinha sai animada com o áudio do meme (vídeos longos são cortados em 10 s).
- **${settings.prefix}fsw texto:** "${settings.prefix}fsw risada de bebê" em uma foto ou vídeo acha o som mais parecido com o que você escreveu.
- **Mais sons:** Melhores Memes (memes brasileiros) somado ao Myinstants. Pixabay e memeinstants bloqueiam acesso automático e não puderam entrar.
- **Aprende o gosto do grupo:** pedir de novo na mesma mídia = não gostou; seguir em frente = gostou; responder 👍/👎 à figurinha ensina direto. Fica em dados/gosto-memes.json.
- **${settings.prefix}p com mídia:** pesquisas que pedem foto enviam uma imagem livre; que pedem vídeo baixam um vídeo público (precisa do yt-dlp); com chave de IA, a resposta vem resumida. "${settings.prefix}p assunto completo" mostra os links.
- **Cerebras removida** da lista de provedores.

### 2.4.1

- **IA sem modelo fixo:** o bot consulta a lista de modelos da sua conta em cada provedor e troca sozinho quando um é aposentado (foi o que quebrou a Groq e o Gemini 2.5). O erro real da API aparece no botão Testar IA.
- **Mais provedores gratuitos:** OpenRouter (texto + visão), Cerebras (texto) e Mistral (texto + visão), além de Groq e Gemini. Cadastre quantas chaves quiser; a primeira que responder é usada. A Groq não tem mais modelo gratuito com visão: para narração por foto use Gemini, OpenRouter ou Mistral.
- **Reserva sem chave:** se nenhuma chave responder, o texto sai pela Pollinations (público, mais lento; desligável no painel).
- **Diagnóstico de rede:** quando aparece "sem conexão", o teste mostra se o problema é DNS, firewall/antivírus/proxy ou certificado.

### 2.4.0

- **IA mais direta:** responde só o que foi perguntado, em frases simples, sem links nem fontes. Se quiser saber mais, mande "continua" ou "me fala mais" e ela retoma de onde parou (memória de 30 min por pessoa).
- **Imagens no ${settings.prefix}ia:** "${settings.prefix}ia me mostra uma foto da Torre Eiffel" envia uma foto com licença aberta (Wikipédia/Commons) com legenda e crédito.
- **${settings.prefix}fsa inteligente:** a IA descreve a foto e escolhe, entre os ~240 sons do Myinstants, o que mais combina. Sem IA ou sem cota, sorteia e avisa.

### 2.3.0

- **${settings.prefix}fsa:** foto + áudio de meme aleatório (busca "meme" do Myinstants, ~240 sons, lista reserva offline). O bot avisa qual som saiu; mande de novo para sortear outro.
- **IA que aprende com o grupo:** ${settings.prefix}ia lembre que … guarda fatos; a IA resume os assuntos do grupo de tempos em tempos e usa tudo como contexto. ${settings.prefix}ia o que você sabe mostra, ${settings.prefix}ia esqueça apaga (só administradores). Fica em dados/memoria-ia.json.

### 2.2.2

- **Só comandos:** o bot só age em mensagens que começam com ${settings.prefix} e são um comando ativo. Conversa comum, linguagem natural e comandos desconhecidos são ignorados em silêncio. Nos jogos, responde-se com ${settings.prefix}r (ex.: ${settings.prefix}r b). Tudo ajustável em Intervalos & IA grátis.

As pastas dados/ (ranking) e backups/ (cópias das atualizações) são criadas automaticamente. Não apague dados/ se quiser manter o ranking.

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
      '# Opcional: chave OpenAI para a IA responder de forma mais criativa (!ia):',
      'OPENAI_API_KEY=',
      'OPENAI_MODEL=gpt-4o-mini',
      '# IA gratuita (recomendado): crie a chave em https://console.groq.com/keys ou https://aistudio.google.com/apikey',
      '# Também dá para colar pelo painel local, em Intervalos & IA grátis.',
      'GROQ_API_KEY=',
      'GEMINI_API_KEY=',
      'OPENROUTER_API_KEY=',
      'NVIDIA_API_KEY=',
      'MISTRAL_API_KEY=',
      'SAMBANOVA_API_KEY=',
      '# Opcional: caminho manual do ffmpeg caso não esteja no PATH:',
      'FFMPEG_PATH=',
      '',
    ].join('\n');

    const files: Record<string, string> = {
      'INICIAR-WINDOWS.bat': windowsBat,
      'MODO-CONSOLE.bat': consoleBat,
      'iniciar.sh': unixSh,
      ...Object.fromEntries(scriptNames.map((name, index) => [name, scripts[index]])),
      'config.json': JSON.stringify({ settings, commands, modules, channels: channels ?? [] }, null, 2),
      'package.json': JSON.stringify(pkg, null, 2),
      'README.md': readme,
      '.gitignore': 'sessao-whatsapp/\nnode_modules/\ndados/\nbackups/\n.env\n*.log\n',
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
