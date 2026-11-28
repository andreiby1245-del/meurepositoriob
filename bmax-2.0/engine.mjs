// Motor de respostas independente. Não executa JavaScript nem comandos do sistema.
export function reply(config, input) {
  const { settings, commands, modules } = config;
  const active = commands.filter(c => c.enabled && modules.some(m => m.enabled && m.id === c.module));
  const text = String(input).trim();
  if (!text.startsWith(settings.prefix)) return null;
  const name = text.slice(settings.prefix.length).split(/\s+/)[0].toLowerCase();
  const command = active.find(c => c.name === name);
  if (!command) return 'Comando indisponível. ' + (active.some(c => c.name === 'menu') ? 'Use ' + settings.prefix + 'menu para consultar os comandos.' : 'Ativos: ' + (active.map(c => settings.prefix + c.name).join(', ') || 'nenhum') + '.');
  const now = new Date();
  const vars = Object.assign(Object.create(null), {
    bot: settings.name, autor: settings.author, prefixo: settings.prefix, saudacao: settings.greeting,
    comandos: active.map(c => settings.prefix + c.name + ' — ' + c.description).join('\n'),
    hora: now.toLocaleTimeString('pt-BR', { timeZone: settings.timezone, hour: '2-digit', minute: '2-digit' }),
    data: now.toLocaleDateString('pt-BR', { timeZone: settings.timezone, dateStyle: 'long' }),
  });
  return command.response.replace(/\{\{(\w+)\}\}/g, (original, key) => vars[key] ?? original).slice(0, 4096);
}
