# Bmax 2.0 — Bot WhatsApp Web via QR Code (PC)

Autoria configurada nas figurinhas e comandos: **Andrey**

Este pacote conecta direto ao seu WhatsApp escaneando o **QR Code** (Aparelhos conectados do WhatsApp Web), **sem precisar de conta Meta Developer, sem tokens, sem webhook e sem arquivo .env obrigatório**.

## 1. Como ligar no PC (jeito mais prático)

### No Windows (2 cliques)
1. Instale o **Node.js LTS** (versão 20 ou 22+) em https://nodejs.org/pt/download (só precisa instalar uma vez).
2. Extraia esta pasta do ZIP em qualquer lugar do seu PC (ex.: Área de Trabalho ou Documentos).
3. Dê **dois cliques em `INICIAR-WINDOWS.bat`**:
   - Na primeira vez, ele instala os pacotes automaticamente (`npm install`).
   - Em seguida, abre `http://127.0.0.1:3001` no seu navegador com o **QR Code nítido** (e também mostra no terminal).
 4. No celular, abra o **WhatsApp → Aparelhos conectados → Conectar um aparelho** e aponte a câmera para o QR Code!
 
 **Se não conseguir ler o QR:** na mesma página, informe seu número completo com DDI + DDD (ex.: 5511999999999) e clique em **Gerar QR + código**. Quando o WhatsApp devolver o código de 8 caracteres, ele aparecerá abaixo do QR e no terminal. No celular escolha **Conectar com número** e digite o código. O número fica no seu `config.json` local; ao reiniciar o bot, o código será solicitado automaticamente junto ao novo QR. Sem número, o WhatsApp não fornece um código e somente o QR pode ser exibido.
 
 Pronto! A sessão fica salva na pasta `sessao-whatsapp`. Nas próximas vezes que você abrir o `INICIAR-WINDOWS.bat`, ele reconecta sozinho sem pedir o QR Code de novo.

### No Linux, macOS ou Termux
```bash
sh iniciar.sh
```
Abra `http://127.0.0.1:3001` no navegador ou escaneie o QR Code impresso no terminal.

## 2. Inteligência Artificial integrada

O bot **entende linguagem natural** — não precisa decorar comandos. Basta escrever normalmente:

- "faz figurinha dessa foto" → cria a figurinha
- "figurinha com som desse vídeo" → figurinha animada com áudio
- "figurinha falando: bom dia galera" → figurinha com **voz humanizada**
- "anima esse vídeo" → figurinha animada
- "baixa esse reel https://instagram.com/reel/..." → download
- "o que é buraco negro?" → pesquisa com resumo da IA
- "me explica juros compostos" → resposta da IA

### Voz humanizada do `!fst`
O texto passa por um tratamento antes de virar áudio: abreviações são expandidas (vc → você, blz → beleza),
números e horários são lidos naturalmente, emojis são removidos e micro-pausas de respiração são inseridas.
Depois o áudio recebe um filtro de estúdio (timbre, presença, compressão e loudness) para **não soar robótico**.

Preset ativo: **natural** · Humanização: **ligada**

### Canais com encaminhamento automático
- **Canal de Figurinhas** → `https://whatsapp.com/channel/0029VaTestChannelXYZ` (ativo)

Quando alguém de um **grupo** cria uma figurinha com som (`!fs` ou `!fst`),
o bot responde no grupo **e encaminha automaticamente** para cada canal ativo, com o crédito de quem criou.

## 3. Comandos rápidos

- `!menu` e `!ajuda` — lista todos os comandos ativos.
- `!f` — figurinha de foto (envie com legenda ou responda a uma foto).
- `!fs` — figurinha com som nativo (vídeo curto até 10s ou foto).
- `!fst texto` — figurinha com voz humanizada a partir do texto.
- `!a` — animar vídeo MP4 curto (até 10s / 15 MB) + áudio do trecho.
- `!b link` — baixar Instagram Reels, TikTok e YouTube/Shorts (requer yt-dlp no PC).
- `!p pesquisa` — pesquisa inteligente com resumo da IA e fontes.
- `!ia pergunta` — conversa direta com a inteligência artificial.
- `!ping`, `!hora`, `!data`, `!ola`, `!sobre` e `!contato`.

Todas as figurinhas saem com o pacote **Bmax 2.0** e autoria **Andrey**.

## 3. O que instalar no PC (extensões e programas)

- **Node.js LTS (Obrigatório)**: https://nodejs.org/pt/download — já traz o `npm`.
- **FFmpeg (Recomendado para som e figurinhas animadas)**:
  - No Windows, abra o PowerShell ou CMD e rode:
    `winget install --id Gyan.FFmpeg.Shared --exact`
  - No Ubuntu/Debian: `sudo apt update && sudo apt install -y ffmpeg`
  - No macOS: `brew install ffmpeg`
  - Sem o FFmpeg, comandos de texto, pesquisa, download de MP4 e figurinhas estáticas (`!figurinha`) já funcionam normalmente!
- **Extensões de VS Code ou navegador**: **Nenhuma é necessária!** (VS Code e Prettier são opcionais, apenas se quiser editar `config.json` ou o código).

## 4. Boas práticas e avisos importantes

- **Conexão WhatsApp Web (Baileys)**: funciona como um Aparelho Conectado do WhatsApp Web. Como não é a API empresarial da Meta, use de forma pessoal/moderada e **não faça disparos automáticos em massa (spam)** para evitar bloqueios no número pelo WhatsApp.
- **Privacidade**: nunca compartilhe a pasta `sessao-whatsapp` com terceiros — ela guarda as chaves do seu aparelho conectado. Para trocar de número, clique em **Trocar número** em `http://127.0.0.1:3001` ou apague a pasta `sessao-whatsapp`.
- **Projeto independente**: código autoral gerado pelo BotForge Studio, sem reutilizar arquivos proprietários do Aleatory MD.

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

### 2.4.0 — IA mais direta, imagens e `!fsa` que combina com a foto
- **Respostas só do que foi perguntado:** frases simples, 1 a 4 por resposta, sem links, fontes ou introduções. Se o assunto render mais, a IA convida a continuar; mande `!ia continua` (ou "me fala mais") e ela retoma de onde parou — a conversa fica na memória por 30 minutos por pessoa.
- **Imagens:** `!ia me mostra uma foto da Torre Eiffel` → a IA entende o assunto, o bot busca uma foto com licença aberta (Wikipédia/Wikimedia Commons) e envia com legenda e crédito. Fotos de pessoas específicas e conteúdo impróprio são recusados.
- **`!fsa` inteligente:** a IA descreve a foto (o que aparece + clima), uma pré-seleção por palavras-chave reduz os ~240 sons do Myinstants a 40 candidatos e a IA escolhe o que mais combina. O aviso diz o que ela viu e qual som escolheu. Sem chave de IA ou sem cota do dia, sorteia e avisa. Usa a mesma cota diária de "narração inteligente" do `!fs`.

### 2.4.1 — IA: mais provedores gratuitos e modelos descobertos sozinhos
- **Por que a Groq dizia "Modelo indisponível":** a Groq aposentou os modelos que o bot usava (`llama-3.3-70b`, `llama-3.1-8b` e o Llama 4 de visão) para contas gratuitas. O Google também aposentou o `gemini-2.5-flash` para projetos novos. Agora o bot **consulta a lista de modelos da sua conta** em cada provedor (renovada a cada 6 h) e troca sozinho quando algo é aposentado. O erro real da API aparece no botão **Testar IA**.
- **Provedores gratuitos:** Groq (texto), Google Gemini (texto + visão), **OpenRouter** (texto + visão, modelos `:free`), **Cerebras** (texto) e **Mistral** (texto + visão). Cadastre quantas chaves quiser em **Intervalos & IA grátis**; a primeira que responder é usada, na ordem acima. A Groq **não tem mais modelo gratuito com visão**: para a narração por foto e o `!fsa` inteligente, tenha Gemini, OpenRouter ou Mistral.
- **Reserva sem chave:** se nenhuma chave responder, o texto sai pela Pollinations (serviço público, mais lento, só texto). Desligável no painel.
- **"Sem conexão com o provedor":** o teste agora diz onde a rede travou — DNS, firewall/antivírus/proxy ou certificado — e o que fazer.

### 2.5.0 — `!fsa` com vídeo, `!fsw`, mais sons e gosto do grupo
- **`!fsa` aceita vídeo:** a IA olha um quadro do vídeo e escolhe o som; a figurinha sai animada com o áudio do meme (vídeos longos são cortados em 10 s).
- **`!fsw texto`:** `!fsw risada de bebê` em uma foto ou vídeo acha o som mais parecido com o que você escreveu (IA escolhe entre os candidatos; sem IA, por palavras-chave).
- **Mais sons:** [Melhores Memes](https://melhoresmemes.com/audios) (memes brasileiros) somado ao Myinstants (~250 sons). **Pixabay** e **memeinstants.com** bloqueiam acesso automático (verificação de navegador) e não puderam entrar; a API oficial do Pixabay não cobre áudio.
- **Aprende o gosto do grupo:** pedir `!fsa` de novo na mesma mídia = não gostou (o som é evitado); seguir em frente = gostou; responder **👍/👎** à figurinha (ou `!fsa 👍`) ensina direto. O estilo (mais zoeiro / mais leve) entra na escolha da IA. Fica em `dados/gosto-memes.json`.
- **`!p` com foto/vídeo:** pesquisas que pedem foto enviam uma imagem livre (Wikipédia/Commons); que pedem vídeo baixam um vídeo público (precisa do yt-dlp); com chave de IA, a resposta vem resumida em frases simples. `!p assunto completo` mostra os links.
- **Cerebras removida** da lista de provedores de IA.

### 2.6.0 — `!fsa` virou menu de sons
- Envie ou responda a uma **foto ou vídeo** com `!fsa`: o bot mostra uma **lista numerada de sons** (10 por página) do Myinstants e do Melhores Memes. Com chave de IA com visão, as 5 sugestões para a sua mídia aparecem primeiro (✨); os sons que o grupo rejeitou ficam no fim.
- Escolha com `!fsa 3`. `!fsa mais` / `!fsa voltar` mudam de página; `!fsa buscar gato` filtra pelo nome (funciona em português, mesmo com títulos em inglês); `!fsa todos` volta à lista completa; `!fsa sorteio` deixa com o bot; `!fsa ia` usa a melhor sugestão; `!fsa cancelar` fecha.
- O menu é por pessoa e dura 10 minutos. Com **Só comandos** desligado, um número solto ("3") também escolhe.
- A escolha no menu conta como "gostou"; abrir o menu de novo na mesma mídia e trocar conta como "não gostou" do anterior; 👍/👎 respondendo à figurinha valem para aquela figurinha.

### 2.6.1 — figurinhas no tamanho padrão do WhatsApp
- **Sempre 512×512:** vídeos pesados eram reduzidos a 360, 300, 240 ou até 180 px para caber nos 500 KB do WhatsApp e ficavam pequenos/borrados. Agora a resolução nunca muda: para caber, o bot reduz quadros por segundo e qualidade e, em último caso, a duração (10 s → 8 s → 6 s). Fotos já saíam em 512×512.
- **Enquadramento (fotos e vídeos):** em **Intervalos & IA grátis**, escolha *Inteira* (mídia completa no quadro, sobras transparentes — padrão do WhatsApp) ou *Cheia* (preenche o quadro recortando as pontas de retratos e paisagens). Vale para `!f`, `!fs`, `!fst`, `!a`, `!fsa` e `!fsw`.

### 2.6.2 — IA: correções do "Testar IA" e novos provedores
- **Gemini:** os modelos 3.x não aceitam mais `thinkingBudget` (só `thinkingLevel`); mandar o parâmetro errado fazia o modelo pensar em modo médio e estourar o tempo ("aborted due to timeout"). Corrigido por família de modelo. E quando o Google responde "use models/gemini-3.8-flash", o bot segue a dica na hora.
- **Mistral:** "You need a subscription" = a conta não tem o plano de API ativado. Ative o plano gratuito *Experiment* em console.mistral.ai → Billing (pede verificação por telefone). O painel agora mostra essa dica.
- **OpenRouter:** "Provider returned error" é falha do modelo gratuito específico; o bot tenta os outros `:free` em vez de desistir.
- **OpenAI:** "no credits remaining" → é paga; sem créditos, a chave é ignorada.
- **Novos provedores gratuitos:** **NVIDIA NIM** (chave `nvapi-` em build.nvidia.com, ~40 pedidos/min, com visão) e **SambaNova** (cloud.sambanova.ai, plano gratuito limitado).
- **GitHub Models não existe mais:** o serviço foi desligado em 30/07/2026 e o endpoint só devolve "OK"/410. Versões modificadas do bot que o incluíam nunca vão funcionar com ele.
- Serviço que devolve texto em vez de JSON (proxy/portal ou serviço desligado) agora é explicado no teste, e sobrecarga de um modelo ("overloaded") faz o bot tentar o próximo modelo da mesma conta.

### 2.7.0 — aviso de atualização, boas-vindas e menu novo
- **Aviso de atualização:** depois que o painel importa uma atualização e o bot religa, ele avisa nos grupos (e manda uma cópia para você) que foi atualizado, com a versão e o que mudou. Desligue pausando o comando `!avisodeatualizacao` (Módulos/Comandos).
- **Boas-vindas:** quando alguém entra no grupo, o bot manda uma saudação com o nome do grupo e menciona a pessoa. Limite para não virar spam: uma vez por pessoa, no máximo 1 a cada 8 s e 20 por hora. Quando o próprio bot é adicionado, ele se apresenta. Desligue pausando `!bemvindo`.
- **`!menu` novo:** agrupado por seção (figurinhas e som, jogos e ranking, IA, downloads, pesquisa, utilitários, respostas rápidas, geral), com um emoji por comando e cabeçalho com nome, versão e autoria. Quem personalizou o texto do menu mantém o seu.

### 2.7.1 — tamanho da figurinha também no EXIF
- Os bytes já saíam em 512×512 (2.6.1). Agora o tamanho também vai nos metadados EXIF (sticker-width e sticker-height), que é de onde o WhatsApp (iOS, Web, Business) lê para exibir. Sem isso, algumas figurinhas apareciam pequenas ou esticadas.

### 2.8.0 — pesquisa com APIs, `!fsw` por link, tempos no `!ping`, boas-vindas com cartão
- **`!fsw` com link:** junto com a foto/vídeo, cole o link de um som do Myinstants (página do som ou .mp3) ou de um post do Melhores Memes e a figurinha sai com exatamente esse som: `!fsw https://www.myinstants.com/pt/instant/…`.
- **Pesquisa com APIs:** em **Intervalos & IA grátis** dá para colar chaves da **Tavily** e da **Serper** (gratuitas), além da Brave. A primeira que responder é usada; sem nenhuma chave, a busca sem chave segue como antes.
- **`!ping`:** além do pong, mostra o tempo médio de geração das figurinhas por comando (`!f`, `!fs/!fsa/!fsw`, `!a/!fs`, `!fst`) e a latência da mensagem.
- **Boas-vindas:** menção à pessoa + **cartão de imagem** com o nome do grupo (desligável em *O que o bot reconhece*).
- **Desempenho:** os sons baixados ficam em cache em `dados/sons` (até 120 arquivos); repetir um som não baixa de novo.
- O aviso de atualização nos grupos (2.7.0) continua valendo: a cada versão importada, os grupos recebem o que mudou.

### 2.8.1 — `!fsw` com link do Myinstants corrigido
- O erro "memes.resolveSoundLink is not a function" foi corrigido (a função existia, mas não estava exposta no objeto que o bot usa).
- Aceita qualquer link do Myinstants: página do som com ou sem `www`, com ou sem `/pt/` ou `/en/`, com query string, link direto `.mp3`, e o link no meio de um texto. O bot pega o **som principal** da página (botão grande), não os relacionados.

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
