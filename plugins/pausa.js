'use strict';

// Respaldo en memoria si no llega el contexto de Supabase desde index.js
const localPaused = new Set();

const handler = async (message, sock, reply, isGroup, body, owner = false, ctx = {}) => {
  const jid = message?.key?.remoteJid;
  if (!jid) return;

  if (!owner) {
    return reply('*Solo el dueño* puede pausar o reanudar el bot en este chat.');
  }

  const cmd = String(body || '').trim().split(/\s+/)[0].toLowerCase();
  const isPausedNow = typeof ctx?.isGroupPaused === 'function'
    ? Boolean(ctx.isGroupPaused(jid))
    : localPaused.has(jid);

  if (cmd === '#pausa') {
    const actor = message?.key?.participant || jid;
    if (typeof ctx?.setGroupPaused === 'function') {
      await ctx.setGroupPaused(jid, true, actor);
    } else {
      localPaused.add(jid);
    }
    return reply('⏸️ *Bot pausado en este chat.*\nNo responderá comandos normales hasta que uses `#reanudar`.');
  }

  if (cmd === '#reanudar') {
    const actor = message?.key?.participant || jid;
    if (typeof ctx?.setGroupPaused === 'function') {
      await ctx.setGroupPaused(jid, false, actor);
    } else {
      localPaused.delete(jid);
    }
    return reply('▶️ *Bot reanudado en este chat.*\nYa vuelve a responder comandos normalmente.');
  }

  // #estado-pausa
  return reply(isPausedNow ? '⏸️ El bot está *pausado* aquí.' : '▶️ El bot está *activo* aquí.');
};

module.exports = {
  command: '#pausa',
  aliases: ['#reanudar', '#estado-pausa'],
  ownerOnly: true,
  handler,
};
