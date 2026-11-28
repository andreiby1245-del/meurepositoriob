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
- `!a` — figurinha animada de vídeo curto.
- `!b link` — baixa vídeo público de Instagram/TikTok/YouTube ou link MP4 direto, conforme disponibilidade e permissões.
- `!p pergunta` — pesquisa e envia fontes.
- `!ia pergunta` — responde com IA (motor local e busca; API OpenAI opcional).
- `!menu`, `!ajuda`, `!sobre`, `!ping`, `!hora`, `!data`, `!ola` e `!contato`.

Você pode configurar nome, autoria, comandos, módulos, voz e encaminhamento para canais pelo painel HTML no PC. Alterações locais são lidas pelo bot sem reinstalar pacotes.

## Novidades 2.2 — atualização ao vivo, IA grátis, jogos e rank

- **Atualização ao vivo:** no painel `http://127.0.0.1:3001` → **🔄 Atualizações**. Cole como fonte o link `https://SEU-PAINEL/api/update` (aparece no botão *Exportar* do Painel Studio) ou o seu GitHub (`https://github.com/andreiby1245-del/meurepositoriob`, pasta `src/bot`). O bot verifica a cada 3 minutos, baixa só os arquivos alterados (conferidos por hash), faz backup em `.backup/ultimo` e reinicia **sem fechar a janela** e sem pedir QR. Se a nova versão falhar, a anterior volta sozinha. `config.json`, `sessao-whatsapp/` e `dados/` nunca são substituídos.
- **Figurinhas que falam:** `!fs`/`!fst` com foto → a IA identifica o que há na imagem e inventa uma fala divertida (a voz muda conforme o humor). Nenhum texto é escrito na figurinha; `!fst texto` sem foto gera uma carinha animada falando.
- **IA gratuita:** Gemini (aistudio.google.com/apikey) → Groq (console.groq.com/keys) → OpenAI → Pollinations (sem chave) → motor local. Limite diário por usuário (padrão 25, 0 = ilimitado) com contador, alerta quando restam 3 e aviso ao atingir; `!limite` mostra o saldo.
- **Jogos e rank:** `!jogo`, `!quiz`, `!adivinha`, `!embaralha` (facil/medio/dificil), `!desistir`, `!rank` (grupo), `!rank geral`, `!pontos`. Figurinha +5, som/voz +8, animada +7, download +6, jogos +10/+20/+40 (+25% por rapidez).
- **Intervalos inteligentes:** tempo mínimo por comando e por pessoa (ajustável em **🏆 Rank & Jogos**), aviso de espera enviado uma única vez e trava de um pedido de mídia por vez.

## Programas necessários

- **Node.js + npm:** obrigatório para executar o bot.
- **FFmpeg:** necessário para `!fs`, `!fst` e `!a`; Windows: `winget install --id Gyan.FFmpeg.Shared --exact`.
- **yt-dlp:** para `!b` com plataformas; Windows: `winget install yt-dlp.yt-dlp`.
- **Extensões de navegador ou VS Code:** nenhuma obrigatória.
- **PostgreSQL:** necessário somente se você também hospedar o painel Next.js; o bot exportado e seu painel HTML local não precisam dele.

A conexão Baileys usa um cliente não oficial do WhatsApp Web. Use moderadamente e não faça disparos em massa. O código de pareamento é gerado pelo WhatsApp para o número informado: não há como fabricar um código válido sem número ou sem conexão à rede.

## Testes

`npx playwright test tests/engine.spec.ts tests/media.spec.ts tests/search.spec.ts tests/download.spec.ts tests/wa-client.spec.ts --workers=1` valida comandos, mídias, busca e pareamento sem usar uma conta real. `node tests/whatsapp-smoke.mjs` valida o ZIP e as rotas do painel em execução.
