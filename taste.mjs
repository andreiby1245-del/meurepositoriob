/**
 * Bmax 2.0 — aprendizado de gosto para os sons de meme (!fsa / !fsw).
 *
 * Sinais, sem perguntar nada a ninguém:
 *   • Pedir !fsa de novo para a MESMA mídia em até 3 minutos = "não gostou" (troca).
 *   • Mandar !fsa em outra mídia logo depois (sem repetir) = "gostou" do anterior.
 *   • Repetir um som de propósito com !fsw = "gostou".
 * Cada chat acumula um placar por som e por "clima" (engraçado, fofo, tenso…), e o
 * estilo preferido (mais zoeiro ou mais contido). Isso vira: contexto para a IA na
 * escolha, bônus/penalidade na pré-seleção e exclusão dos sons rejeitados.
 * Tudo em dados/gosto-memes.json; nada sai do PC.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const REDO_WINDOW_MS = 3 * 60_000;
const MAX_SOUND_ENTRIES = 300;

function emptyChat() {
  return { sounds: {}, moods: {}, likes: 0, dislikes: 0, last: null };
}

export function createTasteMemory({ dir = null, now = () => Date.now() } = {}) {
  const file = dir ? join(dir, 'gosto-memes.json') : null;
  let data = { version: 1, chats: {} };
  let loaded = !file;
  let saveTimer = null;

  async function load() {
    if (loaded) return;
    loaded = true;
    try {
      const parsed = JSON.parse(await readFile(file, 'utf8'));
      if (parsed && typeof parsed.chats === 'object') data = { version: 1, chats: parsed.chats };
    } catch {}
  }

  function scheduleSave() {
    if (!file || saveTimer) return;
    saveTimer = setTimeout(() => { saveTimer = null; void flush(); }, 800);
    if (saveTimer.unref) saveTimer.unref();
  }

  async function flush() {
    if (!file) return;
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    try {
      await mkdir(dir, { recursive: true });
      await writeFile(`${file}.tmp`, JSON.stringify(data), 'utf8');
      await rename(`${file}.tmp`, file);
    } catch {}
  }

  function chat(chatId) {
    const key = String(chatId);
    if (!data.chats[key]) data.chats[key] = emptyChat();
    return data.chats[key];
  }

  function bump(entry, key, delta) {
    entry[key] = (entry[key] || 0) + delta;
    if (Object.keys(entry).length > MAX_SOUND_ENTRIES) {
      // Mantém só os mais fortes (positivos ou negativos).
      const kept = Object.entries(entry).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, MAX_SOUND_ENTRIES);
      for (const k of Object.keys(entry)) delete entry[k];
      for (const [k, v] of kept) entry[k] = v;
    }
  }

  /**
   * Registra uma escolha feita. Devolve { redo: boolean } — redo=true quando a pessoa
   * repetiu o pedido na mesma mídia em pouco tempo (sinal de "não gostou" do anterior).
   */
  async function recordChoice(chatId, { userId, mediaKey, file, mood = null, method = 'random', explicit = false, byText = false }) {
    await load();
    const entry = chat(chatId);
    const previous = entry.last;
    let redo = false;
    if (previous && now() - previous.at < REDO_WINDOW_MS && previous.userId === userId) {
      if (previous.mediaKey && previous.mediaKey === mediaKey && previous.file !== file && !byText && !previous.byText) {
        // Pediu de novo na mesma mídia: não gostou do som anterior (pesa mais que o +1 de tê-lo escolhido).
        // (Não vale para o !fsw: pedir outro som por texto é só outro pedido, não rejeição.)
        bump(entry.sounds, previous.file, -3);
        if (previous.mood) bump(entry.moods, previous.mood, -1);
        entry.dislikes += 1;
        redo = true;
      } else if (previous.mediaKey !== mediaKey && previous.file !== file) {
        // Seguiu para outra mídia sem trocar: ficou satisfeito com o anterior.
        bump(entry.sounds, previous.file, 1);
        if (previous.mood) bump(entry.moods, previous.mood, 1);
        entry.likes += 1;
      }
    }
    if (explicit) { bump(entry.sounds, file, 1); entry.likes += 1; }
    entry.last = { userId, mediaKey, file, mood, method, byText, at: now() };
    scheduleSave();
    return { redo };
  }

  /**
   * Reação explícita ("!fsa 👍", ou 👍/👎 respondendo a uma figurinha do bot).
   * `target` (opcional) = { file, mood } da figurinha respondida; sem ele, vale o último som do chat.
   */
  async function react(chatId, verdict, target = null) {
    await load();
    const entry = chat(chatId);
    const last = target && target.file ? target : entry.last;
    if (!last) return false;
    const delta = verdict === 'like' ? 2 : -3;
    bump(entry.sounds, last.file, delta);
    if (last.mood) bump(entry.moods, last.mood, verdict === 'like' ? 1 : -1);
    if (verdict === 'like') entry.likes += 1; else entry.dislikes += 1;
    scheduleSave();
    return true;
  }

  /** Perfil do chat para a escolha: sons a evitar/preferir, climas e o estilo geral. */
  async function profile(chatId) {
    await load();
    const entry = data.chats[String(chatId)] || emptyChat();
    const sounds = Object.entries(entry.sounds);
    const avoid = sounds.filter(([, score]) => score <= -2).map(([file]) => file);
    const favorites = sounds.filter(([, score]) => score >= 2).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([file]) => file);
    const moods = Object.entries(entry.moods).sort((a, b) => b[1] - a[1]);
    const likedMoods = moods.filter(([, score]) => score > 0).slice(0, 3).map(([mood]) => mood);
    const dislikedMoods = moods.filter(([, score]) => score < 0).slice(-3).map(([mood]) => mood);
    const total = entry.likes + entry.dislikes;
    const funny = (entry.moods['engraçado'] || 0) + (entry.moods['nojento'] || 0) + (entry.moods['festa'] || 0);
    const calm = (entry.moods['fofo'] || 0) + (entry.moods['romântico'] || 0) + (entry.moods['triste'] || 0);
    const style = total < 3 ? 'neutro' : funny > calm + 1 ? 'mais zoeiro' : calm > funny + 1 ? 'mais leve' : 'equilibrado';
    return { avoid, favorites, likedMoods, dislikedMoods, style, likes: entry.likes, dislikes: entry.dislikes, scores: entry.sounds };
  }

  /** Bônus/penalidade de um som para a pré-seleção. */
  function scoreBonus(profileData, file) {
    const score = profileData?.scores?.[file] || 0;
    return Math.max(-6, Math.min(6, score * 2));
  }

  /** Frase curta para o prompt da IA. */
  function describe(profileData) {
    if (!profileData || (!profileData.likes && !profileData.dislikes)) return '';
    const parts = [`Estilo que este grupo prefere: ${profileData.style}`];
    if (profileData.likedMoods.length) parts.push(`climas que fazem sucesso: ${profileData.likedMoods.join(', ')}`);
    if (profileData.dislikedMoods.length) parts.push(`climas que não agradam: ${profileData.dislikedMoods.join(', ')}`);
    return parts.join('; ') + '.';
  }

  async function summary() {
    await load();
    const chats = Object.values(data.chats);
    return {
      chats: chats.length,
      likes: chats.reduce((sum, entry) => sum + entry.likes, 0),
      dislikes: chats.reduce((sum, entry) => sum + entry.dislikes, 0),
    };
  }

  async function reset() {
    await load();
    data = { version: 1, chats: {} };
    await flush();
  }

  return { recordChoice, react, profile, scoreBonus, describe, summary, reset, flush };
}
