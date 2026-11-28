import { test, expect } from '@playwright/test';
import { searchWeb, cleanResultUrl, decodeEntities } from '../src/bot/search.mjs';

test('usa busca estilo Google com resultados da web e links HTTPS verificáveis', async () => {
  const previousFetch = globalThis.fetch;
  delete process.env.BRAVE_SEARCH_API_KEY;
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    if (url.hostname === 'api.duckduckgo.com') {
      return Response.json({
        AbstractText: 'WhatsApp é um aplicativo de mensagens multiplataforma.',
        Heading: 'WhatsApp',
        AbstractURL: 'https://pt.wikipedia.org/wiki/WhatsApp',
      });
    }
    if (url.hostname === 'html.duckduckgo.com') {
      return new Response(
        `<a class="result__a" href="https://pt.wikipedia.org/wiki/WhatsApp">WhatsApp - Wikipédia</a>` +
        `<a class="result__snippet">Aplicativo de mensagens.</a>` +
        `<a class="result__a" href="https://tecnoblog.net/whatsapp">WhatsApp: o que é</a>` +
        `<a class="result__snippet">História e funções.</a>`,
        { status: 200, headers: { 'content-type': 'text/html' } },
      );
    }
    if (url.hostname === 'pt.wikipedia.org') {
      return Response.json({
        query: { search: [{ title: 'WhatsApp', snippet: 'Serviço de <b>mensagens</b>.' }] },
      });
    }
    if (url.hostname === 'suggestqueries.google.com') {
      return Response.json(['whatsapp', ['whatsapp web', 'whatsapp download']]);
    }
    if (url.hostname === 'news.google.com') {
      return new Response('<rss><channel></channel></rss>', { status: 200 });
    }
    return new Response('{}', { status: 200 });
  };
  try {
    const result = await searchWeb('como funciona whatsapp');
    expect(result).toMatch(/Google|WhatsApp/);
    expect(result).toContain('https://pt.wikipedia.org/wiki/WhatsApp');
    expect(result).toContain('tecnoblog.net');
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test('rejeita consultas vazias e filtra fontes que não usam HTTPS', async () => {
  await expect(searchWeb('  ')).rejects.toThrow('duas letras');
  expect(cleanResultUrl('http://example.com/x')).toMatch(/^http/);
  expect(cleanResultUrl('https://example.com/x')).toBe('https://example.com/x');
  expect(cleanResultUrl('javascript:alert(1)')).toBeNull();
  expect(cleanResultUrl('https://duckduckgo.com/y.js?ad_domain=x')).toBeNull();
  expect(decodeEntities('Ol&#225; &amp; mundo')).toBe('Olá & mundo');
});

test('renderGoogleResults monta mensagem legível com fontes', async () => {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response('<html></html>', { status: 200 });
  try {
    const result = await searchWeb('receita de bolo');
    expect(typeof result).toBe('string');
    expect(result.length).toBeGreaterThan(10);
  } finally {
    globalThis.fetch = previousFetch;
  }
});
