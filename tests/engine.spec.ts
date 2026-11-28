import { test, expect } from '@playwright/test';
import { reply } from '../src/bot/engine.mjs';
import { initialWorkspace } from '../src/lib/model';

test('responde ao comando com a identidade configurada', () => {
  const w = initialWorkspace();
  w.settings.name = 'MeuBot';
  w.settings.author = 'Minha autoria';
  expect(reply(w, '!sobre')).toContain('MeuBot, criado por Minha autoria');
  expect(reply(w, '!PING')).toContain('Pong!');
});

test('respeita o prefixo e ignora conversas sem comando', () => {
  const w = initialWorkspace();
  w.settings.prefix = '/';
  expect(reply(w, 'Olá!')).toBeNull();
  expect(reply(w, '!ping')).toBeNull();
  expect(reply(w, '/ping')).toContain('Pong!');
});

test('pausar um módulo remove suas respostas e entradas de menu', () => {
  const w = initialWorkspace();
  w.modules.find(m => m.id === 'utilities')!.enabled = false;
  expect(reply(w, '!hora')).toContain('Comando indisponível');
  expect(reply(w, '!menu')).not.toContain('!hora');
  expect(reply(w, '!menu')).toContain('!sobre');
});

test('comandos pausados não respondem nem aparecem no menu', () => {
  const w = initialWorkspace();
  w.commands.find(c => c.name === 'ola')!.enabled = false;
  expect(reply(w, '!ola')).toContain('Comando indisponível');
  expect(reply(w, '!menu')).not.toContain('!ola');
});

test('respostas personalizadas usam a saudação e preservam variáveis desconhecidas', () => {
  const w = initialWorkspace();
  w.settings.greeting = 'Bem-vindo ao meu projeto!';
  w.commands.find(c => c.name === 'ola')!.response = '{{saudacao}} {{outro}}';
  expect(reply(w, '!ola')).toBe('Bem-vindo ao meu projeto! {{outro}}');
});

test('um projeto sem módulos ativos tem uma resposta de fallback', () => {
  const w = initialWorkspace();
  w.modules.forEach(m => { m.enabled = false; });
  expect(reply(w, '!menu')).toBe('Comando indisponível. Ativos: nenhum.');
});
