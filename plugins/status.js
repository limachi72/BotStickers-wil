'use strict';

const os = require('os');
const { getSetting } = require('../config/settings');
const { sendReaction } = require('../utils/common');
const logger = require('../utils/logger');

function formatUptime(seconds) {
  const s = Math.floor(seconds);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const parts = [];
  if (d) parts.push(`${d}d`);
  if (h) parts.push(`${h}h`);
  if (m) parts.push(`${m}m`);
  parts.push(`${sec}s`);
  return parts.join(' ');
}

function mb(bytes) {
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

async function checkSupabase() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) return { ok: false, text: 'Sin configurar (solo memoria)', paused: null };

  const start = Date.now();
  try {
    const res = await fetch(`${url.replace(/\/$/, '')}/rest/v1/bot_state?select=jid,paused`, {
      method: 'GET',
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
      },
      signal: AbortSignal.timeout(6000),
    });
    const ms = Date.now() - start;
    if (!res.ok) return { ok: false, text: `Error HTTP ${res.status} (${ms} ms)`, paused: null };

    const rows = await res.json().catch(() => []);
    const paused = Array.isArray(rows)
      ? rows.filter((r) => r?.paused === true).map((r) => r?.jid || r?.group_jid).filter(Boolean)
      : [];
    return { ok: true, text: `Conectado (${ms} ms)`, paused };
  } catch (err) {
    return { ok: false, text: `Sin respuesta (${err?.name === 'TimeoutError' ? 'timeout' : 'red'})`, paused: null };
  }
}

const handler = async (message, sock, reply, isGroup, _body, owner = false, ctx = {}) => {
  const jid = message?.key?.remoteJid;
  if (!jid) return;

  if (!owner) {
    return reply('*Solo el dueño* puede ver el estado del sistema.');
  }

  try {
    await sendReaction(sock, message, '⏳');

    const mem = process.memoryUsage();
    const supa = await checkSupabase();
    const isPausedHere = typeof ctx?.isGroupPaused === 'function'
      ? Boolean(ctx.isGroupPaused(jid))
      : null;

    const lines = [
      '📊 *Estado del Bot*',
      '',
      `› *Uptime:* ${formatUptime(process.uptime())}`,
      `› *RAM usada (RSS):* ${mb(mem.rss)}`,
      `› *Heap:* ${mb(mem.heapUsed)} / ${mb(mem.heapTotal)}`,
      `› *Node:* ${process.version} (${os.platform()})`,
      `› *Supabase:* ${supa.text}`,
      `› *Links:* ${getSetting('links') === false ? 'Desactivados' : 'Activos'}`,
    ];

    if (isGroup && isPausedHere !== null) {
      lines.push(`› *Este grupo:* ${isPausedHere ? '⏸️ Pausado' : '▶️ Activo'}`);
    }

    if (Array.isArray(supa.paused)) {
      lines.push(
        supa.paused.length
          ? `› *Grupos pausados (${supa.paused.length}):*\n${supa.paused.map((g) => `   • ${g}`).join('\n')}`
          : '› *Grupos pausados:* Ninguno',
      );
    }

    await reply(lines.join('\n'));
    await sendReaction(sock, message, '✅');
  } catch (err) {
    logger.error(`[#status] Error: ${err?.stack || err}`);
    await sendReaction(sock, message, '❌').catch(() => {});
    await reply('*❌ Error al obtener el estado.*').catch(() => {});
  }
};

module.exports = {
  command: '#status',
  aliases: ['#ping', '#estado'],
  ownerOnly: true,
  handler,
};
