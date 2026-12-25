'use strict';

const handler = async (message, _sock, reply, _isGroup, body, owner = false, ctx = {}) => {
  const jid = message?.key?.remoteJid;
  if (!jid) return;

  if (!owner) {
    return reply('Este comando solo está disponible para el dueño.');
  }

  const cmd = String(body || '').trim().split(/\s+/, 1)[0].toLowerCase();
  const getMode = typeof ctx?.getChatMode === 'function' ? ctx.getChatMode : () => 'normal';
  const setMode = typeof ctx?.setChatMode === 'function' ? ctx.setChatMode : null;
  const sender = message?.key?.participant || jid;

  if (cmd === '#modo-estado' || cmd === '#turno-estado') {
    const modo = getMode(jid);
    const pausado = typeof ctx?.isGroupPaused === 'function' ? ctx.isGroupPaused(jid) : false;
    return reply(
      `Modo actual: *${modo.toUpperCase()}*\n` +
      `Pausa del chat: *${pausado ? 'PAUSADO' : 'ACTIVO'}*`,
    );
  }

  if (!setMode) {
    return reply('Falta conectar `setChatMode` en `index.js`.');
  }

  if (cmd === '#modo-normal' || cmd === '#turno-normal') {
    await setMode(jid, 'normal', sender);
    return reply('Modo *NORMAL* activado en este chat (todos los comandos habilitados).');
  }

  await setMode(jid, 'enfermeria', sender);
  return reply(
    'Modo *ENFERMERÍA* activado en este chat (solo `#dosis`, `#mezcla`, `#microgotas`, `#signos`, `#goteo`, `#imc`, `#glasgow`).',
  );
};

module.exports = {
  command: '#modo-enfermeria',
  aliases: ['#turno-enf', '#modo-normal', '#turno-normal', '#modo-estado', '#turno-estado'],
  ownerOnly: true,
  handler,
};
