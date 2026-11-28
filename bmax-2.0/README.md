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
