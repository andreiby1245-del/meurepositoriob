# Bmax 2.0 — Painel local do WhatsApp Web

Bot independente para PC, com conexão por QR Code ou código de pareamento, comandos de figurinhas e som, pesquisa, IA opcional e painel HTML local. Criado por Andrey; não copia código proprietário do Aleatory MD.

## Rodar no Windows

1. Instale Node.js LTS (22 ou superior, recomendado) em https://nodejs.org/pt/download.
2. Baixe o ZIP no painel Bmax 2.0 e **extraia** a pasta `bmax-2.0`. Não execute arquivos dentro do ZIP fechado.
3. Dê dois cliques em `INICIAR-WINDOWS.bat` dentro da pasta extraída. Na primeira execução, ele roda `npm install` automaticamente.
4. Abra `http://127.0.0.1:3001` no próprio PC. O QR aparecerá na página e no terminal.
5. No celular: WhatsApp → **Aparelhos conectados** → **Conectar um aparelho** e escaneie o QR.

### Se não conseguir escanear o QR

Na mesma página HTML, preencha o telefone **com DDI + DDD + número** (por exemplo, `5511999999999`) e clique em **Gerar QR + código**. O bot pede ao WhatsApp um código de oito caracteres, mostrado na página e no terminal. No celular, escolha **Conectar com número** e digite o código. O telefone fica salvo em `config.json` somente no computador e, nos próximos inícios, o bot pede QR e código automaticamente. **Sem número não é possível gerar código; o QR continua disponível.** Se o código expirar, clique em **Renovar código**. A sessão conectada fica na pasta `sessao-whatsapp/`; mantenha-a privada.

## Rodar no Linux/macOS/Termux

Extraia o ZIP, abra o terminal na pasta `bmax-2.0` e execute `bash iniciar.sh`. O bot imprime o QR no terminal e disponibiliza a página `http://127.0.0.1:3001`. Informe o número na página se também quiser o código de pareamento.

## Comandos principais

- `!f` — figurinha de foto.
- `!fs` — figurinha com som nativo a partir de vídeo curto/foto.
- `!fst texto` — figurinha com voz falada do texto.
- `!fsa` — figurinha com áudio de meme aleatório a partir de uma foto.
- `!a` — figurinha animada de vídeo curto.
- `!b link` — baixa vídeo público de Instagram/TikTok/YouTube ou link MP4 direto, conforme disponibilidade e permissões.
- `!p pergunta` — pesquisa e envia fontes.
- `!ia pergunta` — responde com IA (motor local e busca; API OpenAI opcional).
- `!menu`, `!ajuda`, `!sobre`, `!ping`, `!hora`, `!data`, `!ola` e `!contato`.

Você pode configurar nome, autoria, comandos, módulos, voz e encaminhamento para canais pelo painel HTML no PC. Alterações locais são lidas pelo bot sem reinstalar pacotes.

## Novidades da versão 2.2

### Atualizar sem fechar o bot
O painel local (`http://127.0.0.1:3001`) tem a aba **Atualizações**. Ela compara os arquivos do PC com a origem (por padrão a pasta `bmax-2.0` deste repositório no GitHub), baixa só o que mudou, confere integridade e sintaxe, guarda backup em `backups/` e religa apenas o núcleo do bot. A janela continua aberta e o WhatsApp reconecta sem novo QR. Se a versão nova não iniciar, a anterior volta sozinha.

- `main.mjs` é o supervisor (é ele que o `.bat`/`.sh` executam); `nucleo.mjs` é o bot em si.
- Nunca são sobrescritos: `config.json`, `.env`, `sessao-whatsapp/` e `dados/` (ranking).
- A troca manual de arquivos só é necessária **uma vez**, para instalar a 2.2. Depois, tudo chega pelo painel.
- Origem alternativa: o painel online (Next.js) publica o pacote em `/api/update`.

### Ranking, pontos e jogos
- `!rank` — ranking do grupo (`!rank geral` mostra todos os chats). `!pontos` — perfil, nível e uso diário.
- Pontos por criar figurinha, figurinha animada, figurinha com som e por baixar vídeo (com teto diário), e por vencer jogos.
- `!jogos`, `!quiz`, `!forca`, `!conta`, `!numero`, `!anagrama` — acrescente `facil`, `medio` ou `dificil`. `!parar` encerra.

### Voz que enxerga a imagem e figurinhas sem texto
Em `!fs` com foto, a IA identifica o que aparece e narra uma fala curta e divertida (o texto digitado vira só o tema). As figurinhas saem limpas, sem texto escrito por cima — dá para religar em **Intervalos & IA grátis**. `!fst texto` continua falando exatamente o texto.

### IA gratuita com limite diário
Cole uma chave gratuita da **Groq** (https://console.groq.com/keys) ou do **Google Gemini** (https://aistudio.google.com/apikey) na aba **Intervalos & IA grátis** (ou use `GROQ_API_KEY` / `GEMINI_API_KEY` no `.env`). Cada pessoa tem um limite diário de perguntas e de narrações; o bot mostra o contador, avisa quando faltam 3 e informa quando renova. Sem chave, o bot segue com o motor local + pesquisa.

### Intervalos
Tempo mínimo entre comandos por pessoa e por tipo (com aviso único de quanto falta), pausa de "digitando…" ajustável, conversas atendidas em paralelo e reconexão progressiva.

### 2.2.1 — corte automático no `!fs`
- Vídeo de **qualquer duração** (até 64 MB) vira figurinha com som: o bot usa os primeiros 10 s sozinho, sem pedir vídeo curto.
- Para escolher o trecho: `!fs 0:20` (10 s a partir de 0:20) ou `!fs 5-12` (do segundo 5 ao 12). Um número sozinho é o ponto de início.
- Na primeira vez do dia em que corta o vídeo de alguém, o bot explica o que fez e como escolher o trecho.
- A conversão para figurinha animada ficou muito mais rápida (nível de compressão do WebP ajustado).

### 2.2.2 — só comandos
- O bot agora só age quando a mensagem **começa com o prefixo e é um comando ativo da lista** (`!menu`). Maiúsculas valem (`!Rank`).
- São ignorados em silêncio: conversa comum, pedidos em linguagem natural ("faz figurinha dessa foto"), textos como `!!!` ou `! oi`, comandos desconhecidos (inclusive de outros bots) e comandos pausados.
- A IA continua disponível pelo comando `!ia pergunta`; ela só não responde mais sozinha a mensagens sem comando.
- Nos jogos, responde-se com `!r` — ex.: `!r b` (quiz), `!r 42` (conta), `!r a` (forca).
- Tudo ajustável no painel do PC, em **Intervalos & IA grátis → O que o bot reconhece**: desligue **Só comandos** para voltar à linguagem natural, ou ligue **Aceitar respostas de jogos sem prefixo** para responder só `b`.

### 2.3.0 — `!fsa` e IA que aprende com o grupo
- **`!fsa`:** envie, encaminhe ou responda a uma foto com `!fsa` e o bot sorteia um **áudio de meme aleatório** (busca "meme" do Myinstants, ~240 sons) para a figurinha com som. Ele sempre avisa qual som saiu; mande de novo para outro. A lista é guardada em `dados/memes.json` por 7 dias e há uma lista reserva para quando o site estiver fora.
- **IA que aprende com o grupo:** `!ia lembre que o churrasco é sábado` ensina um fato; a cada ~25 mensagens novas (no máximo a cada 6 h) a IA resume os assuntos, apelidos e o tom do grupo. Tudo entra como contexto nas respostas do `!ia` daquele grupo. `!ia o que você sabe` mostra; `!ia esqueça` apaga (só administradores). Fica em `dados/memoria-ia.json`; as mensagens em si não são gravadas e telefones, links e senhas nunca entram. Desligável em **Intervalos & IA grátis**.
- Com `!ia` explícito, perguntas como "quando é o churrasco?" vão direto para a IA (que conhece o grupo) em vez de virar pesquisa na web.

## Como publicar e importar uma atualização (sem parar o bot)

Vale para qualquer mudança nos arquivos do bot. Pré-requisito: o PC já estar na versão 2.2.0 ou superior — o painel local mostra a aba **Atualizações**. Se essa aba não existir, instale o pacote completo uma única vez (extraia o ZIP por cima da pasta e abra o `INICIAR-WINDOWS.bat`).

**Caminho A — painel online como origem (sem GitHub)**
1. Com o painel online **publicado em endereço público** (o endereço de pré-visualização é protegido e o bot recebe "acesso recusado"), abra a página **Atualizações & Ranking** e copie o endereço que termina em `/api/update`.
2. No PC, em `http://127.0.0.1:3001` → **Atualizações** → *Origem e modo* → escolha **Painel online**, cole o endereço e clique em **Salvar origem** (só na primeira vez).
3. Clique em **Verificar agora** e depois em **Importar atualização agora**. O núcleo religa sozinho em segundos; a janela do bot continua aberta.

**Caminho B — GitHub como origem (padrão do bot)**
1. No painel online, em **Atualizações & Ranking**, clique em **Baixar a pasta bmax-2.0 para enviar ao GitHub (.zip)** e extraia o arquivo.
2. No GitHub, abra o repositório → **Add file → Upload files** → arraste a pasta `bmax-2.0` extraída → **Commit changes**. O ZIP não traz `config.json`, então o do repositório não é trocado.
3. No PC: **Atualizações** → **Verificar agora** → **Importar atualização agora**.

Dicas:
- Ligue **Importar sozinho quando houver novidade** para nem precisar clicar.
- A cada atualização publicada, aumente a versão (`BOT_VERSION` em `src/lib/bot-files.ts` e `version` em `bmax-2.0/package.json`). O bot nunca importa de uma origem com versão menor que a instalada.
- Se algo der errado, **Desfazer última atualização** volta os arquivos anteriores; e se a versão nova não iniciar, isso acontece sozinho.

## Programas necessários

- **Node.js + npm:** obrigatório para executar o bot.
- **FFmpeg:** necessário para `!fs`, `!fst` e `!a`; Windows: `winget install --id Gyan.FFmpeg.Shared --exact`.
- **yt-dlp:** para `!b` com plataformas; Windows: `winget install yt-dlp.yt-dlp`.
- **Extensões de navegador ou VS Code:** nenhuma obrigatória.
- **PostgreSQL:** necessário somente se você também hospedar o painel Next.js; o bot exportado e seu painel HTML local não precisam dele.

A conexão Baileys usa um cliente não oficial do WhatsApp Web. Use moderadamente e não faça disparos em massa. O código de pareamento é gerado pelo WhatsApp para o número informado: não há como fabricar um código válido sem número ou sem conexão à rede.

## Testes

`npx playwright test tests/engine.spec.ts tests/media.spec.ts tests/search.spec.ts tests/download.spec.ts tests/wa-client.spec.ts --workers=1` valida comandos, mídias, busca e pareamento sem usar uma conta real. `node tests/whatsapp-smoke.mjs` valida o ZIP e as rotas do painel em execução. `node tests/novidades.mjs` valida ranking, jogos, limites, intervalos e o atualizador; com FFmpeg instalado, testa também o corte de vídeo do `!fs`.
