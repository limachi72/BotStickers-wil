'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const { execFile } = require('child_process');
const { promisify } = require('util');
const pino = require('pino');
const qrcode = require('qrcode-terminal');
const QRCode = require('qrcode');
const logger = require('./utils/logger');
require('./utils/quietSignal').installQuietSignal();
const { getMessageContent, dualUploadParentId } = require('./utils/common');
const { loadBaileys } = require('./utils/baileys');
const { checkRateLimit, shouldNotifyLimit, rateLimitMessage, HEAVY_COMMANDS, STICKER_COMMANDS } = require('./utils/rateLimit');
const { isOwner, isOwnerMessage, addOwner, OWNERS } = require('./config/owner');
const { isChatAllowed, getSetting } = require('./config/settings');
const { findLink } = require('./utils/linkMedia');
const { installSoundStickerSupport, rememberSoundSticker } = require('./utils/soundSticker');
const { installSendLimiter } = require('./utils/sendLimiter');
const { installGroupCache, cachedGroupMetadata, getCachedGroupMetadata } = require('./utils/groupCache');
const { startTempCleaner } = require('./utils/tempCleaner');
const { printBanner } = require('./utils/banner');
const { installPendingProgress, watchConfirmations } = require('./utils/pendingProgress');
const { installOfflineBatch, countConfirmations } = require('./utils/offlineBatch');
const { createLoadProfile } = require('./utils/loadProfile');
const { logUploadErrors, uploadAgent } = require('./utils/mediaUpload');
const { useKeyWriteBehind, discardPendingKeys, installExitFlush } = require('./utils/keyWriteBehind');
const { installFluentFfmpegQueue, runWithPriority } = require('./utils/ffmpegQueue');
const { useSupabaseAuthState } = require('./utils/supabaseAuthState');
const aiTranslator = require('./utils/aiTranslator');
const translateToNursingCommand = aiTranslator.translateToNursingCommand;
const replyWithNursingAi = typeof aiTranslator.replyWithNursingAi === 'function'
  ? aiTranslator.replyWithNursingAi
  : null;
installFluentFfmpegQueue();

const execFileAsync = promisify(execFile);

const commands = new Map();
for (const name of [
  'stickers', 'stickeraudio', 'reaccion', 'toimg', 'tomp4', 'cmp3',
  'namesticker', 'recortar', 'owner', 'menu', 'pausa', 'status',
  'enfermeria', 'modo_turno',
]) {
  const plugin = require(`./plugins/${name}`);
  for (const c of [plugin.command, ...(plugin.aliases || [])]) commands.set(c, plugin);
}

const NURSING_COMMANDS = new Set([
  '#enfermeria', '#menu-enfermeria', '#menuenf',
  '#dosis', '#dosis-help',
  '#mezcla', '#aligacion', '#mezcla-help',
  '#microgotas', '#ugtt', '#microgotas-help',
  '#goteo', '#signos', '#sv', '#imc', '#glasgow',
]);
const MODE_CONTROL_COMMANDS = new Set([
  '#modo-enfermeria', '#turno-enf', '#modo-normal',
  '#turno-normal', '#modo-estado', '#turno-estado',
]);

const AUTH_DIR = path.join(__dirname, 'baileys_auth_info');
const QR_FILE = path.join(__dirname, 'qr.txt');
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY;
const OWNER_MSG_CODE = String(process.env.OWNER_MSG_CODE || '7238').trim();
const AI_UNLOCK_CODE = String(process.env.AI_UNLOCK_CODE || OWNER_MSG_CODE || '7238').trim();
const STICKER_GROUP_JID = String(process.env.STICKER_GROUP_JID || '120363432006592303@g.us').trim();
const GROUP_STICKER_WAIT_MS = Number(process.env.GROUP_STICKER_WAIT_MS || 15000);
const COMMAND_REACTION_DELAY_MS = 1000;
const MAX_STICKER_CLIP_SECONDS = 10;
const FFMPEG_CLIP_TIMEOUT_MS = Number(process.env.FFMPEG_CLIP_TIMEOUT_MS || 90000);
const USER_COOLDOWN_MS = Math.max(0, Number(process.env.USER_COOLDOWN_MS || 7000));
const OWNER_DENY_NOTICE_COOLDOWN_MS = Math.max(5000, Number(process.env.OWNER_DENY_NOTICE_COOLDOWN_MS || 30000));
const AI_TRANSLATE_COOLDOWN_MS = Math.max(1500, Number(process.env.AI_TRANSLATE_COOLDOWN_MS || 5000));
const ALERT_COOLDOWN_MS = 5 * 60 * 1000;
let pairingNumber = (process.env.PAIRING_NUMBER || '').replace(/\D/g, '');
let pairingAsked = !!pairingNumber;
let sessionReset = false;
let wasConnected = false;
let latestQr = '';
let latestPairingCode = '';
let latestPairingError = '';
let activeSupaAuth = null;

const pendingGroupStickerWaiters = [];
const pausedGroups = new Set();
const chatModes = new Map();
const aiUnlockedChats = new Set();
const userLastActionAt = new Map();
const aiTranslateLastAt = new Map();
const ownerDenyNoticeAt = new Map();
let lastOwnerAlertAt = 0;

function waitMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getOwnerAlertJid() {
  const envOwner = String(process.env.ALERT_OWNER_JID || '').trim();
  if (envOwner) return toWhatsappJid(envOwner);
  const first = Array.isArray(OWNERS) && OWNERS.length ? OWNERS[0] : '';
  return toWhatsappJid(first);
}

function getActiveSession() {
  return activeSession;
}

async function notifyOwnerAlert(text) {
  const now = Date.now();
  if (now - lastOwnerAlertAt < ALERT_COOLDOWN_MS) return;
  const ownerJid = getOwnerAlertJid();
  const session = getActiveSession();
  const sock = session?.sock;
  if (!ownerJid || !sock || !session?.connected) return;
  lastOwnerAlertAt = now;
  try {
    await sock.sendMessage(ownerJid, { text: `*[bot alerta]* ${text}` });
  } catch (err) {
    logger.warn(`No se pudo enviar alerta al dueño: ${err?.message || err}`);
  }
}

function hasSupabaseRestConfig() {
  return !!(String(SUPABASE_URL || '').trim() && String(SUPABASE_SECRET_KEY || '').trim());
}

function supabaseHeaders() {
  const supaKey = String(SUPABASE_SECRET_KEY || '').trim();
  return {
    apikey: supaKey,
    Authorization: `Bearer ${supaKey}`,
    'Content-Type': 'application/json',
    Prefer: 'resolution=merge-duplicates,return=representation',
  };
}

function getChatMode(jid) {
  return jid && chatModes.get(jid) === 'enfermeria' ? 'enfermeria' : 'normal';
}

function isAiUnlockedForChat(jid) {
  return !!(jid && aiUnlockedChats.has(jid));
}

async function upsertBotState(jid, overrides = {}) {
  if (!jid || !hasSupabaseRestConfig()) return;
  const baseUrl = String(SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const payload = {
    jid,
    is_group: jid.endsWith('@g.us'),
    paused: isGroupPaused(jid),
    mode: getChatMode(jid),
    ai_unlocked: isAiUnlockedForChat(jid),
    ...overrides,
  };
  try {
    const res = await fetch(`${baseUrl}/rest/v1/bot_state?on_conflict=jid`, {
      method: 'POST',
      headers: supabaseHeaders(),
      body: JSON.stringify([payload]),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  } catch (err) {
    logger.warn(`[supabase] No se pudo guardar bot_state de ${jid}: ${err?.message || err}`);
    notifyOwnerAlert(`Error guardando bot_state en Supabase (${jid}): ${err?.message || err}`);
  }
}

async function setAiUnlockedForChat(jid, unlocked, updatedBy = null) {
  if (!jid) return;
  if (unlocked) aiUnlockedChats.add(jid);
  else aiUnlockedChats.delete(jid);

  await upsertBotState(jid, {
    ai_unlocked: !!unlocked,
    updated_by: updatedBy || null,
  });
}

async function setChatMode(jid, mode, updatedBy = null) {
  if (!jid) return;
  const normalized = mode === 'enfermeria' ? 'enfermeria' : 'normal';
  if (normalized === 'enfermeria') chatModes.set(jid, 'enfermeria');
  else chatModes.delete(jid);

  const nextAiUnlocked = normalized === 'enfermeria' ? isAiUnlockedForChat(jid) : false;
  if (!nextAiUnlocked) aiUnlockedChats.delete(jid);

  await upsertBotState(jid, {
    mode: normalized,
    ai_unlocked: nextAiUnlocked,
    updated_by: updatedBy || null,
  });
}

async function loadPausedGroupsFromSupabase() {
  if (!hasSupabaseRestConfig()) return;
  const baseUrl = String(SUPABASE_URL || '').trim().replace(/\/+$/, '');
  try {
    const res = await fetch(`${baseUrl}/rest/v1/bot_state?select=jid,paused,mode,ai_unlocked`, {
      headers: supabaseHeaders(),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const rows = await res.json();
    pausedGroups.clear();
    chatModes.clear();
    aiUnlockedChats.clear();
    for (const row of rows || []) {
      if (!row?.jid) continue;
      if (row.paused) pausedGroups.add(row.jid);
      if (row.mode === 'enfermeria') {
        chatModes.set(row.jid, 'enfermeria');
        if (row.ai_unlocked) aiUnlockedChats.add(row.jid);
      }
    }
  } catch (err) {
    logger.warn(`[supabase] No se pudo cargar bot_state: ${err?.message || err}`);
    notifyOwnerAlert(`Error cargando bot_state en Supabase: ${err?.message || err}`);
  }
}

function isGroupPaused(jid) {
  return !!(jid && pausedGroups.has(jid));
}

async function setGroupPaused(jid, paused, updatedBy = null) {
  if (!jid) return;
  if (paused) pausedGroups.add(jid);
  else pausedGroups.delete(jid);

  await upsertBotState(jid, {
    paused: !!paused,
    updated_by: updatedBy || null,
  });
}

function toWhatsappJid(rawTarget) {
  const raw = String(rawTarget || '').trim();
  if (raw.endsWith('@g.us')) {
    return raw.length >= 10 ? raw : null;
  }
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) return null;
  return `${digits}@s.whatsapp.net`;
}

function readJsonRequest(req, maxBytes) {
  return new Promise((resolve, reject) => {
    req.setEncoding('utf8');
    const chunks = [];
    let totalBytes = 0;
    let settled = false;

    const fail = (status, reason, logDetail) => {
      if (settled) return;
      settled = true;
      reject({ status, reason, logDetail });
    };

    req.on('data', (chunk) => {
      if (settled) return;
      const buf = Buffer.from(chunk, 'utf8');
      totalBytes += buf.length;
      if (maxBytes && totalBytes > maxBytes) {
        fail(413, 'El archivo o la petición supera el tamaño permitido.', `Límite de datos excedido: ${totalBytes} bytes`);
        req.destroy();
        return;
      }
      chunks.push(buf);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      const rawBody = Buffer.concat(chunks).toString('utf8').trim();
      if (!rawBody) {
        return reject({
          status: 400,
          reason: 'No se recibieron datos en la petición (cuerpo vacío).',
          logDetail: 'Cuerpo de petición vacío',
        });
      }
      try {
        resolve(JSON.parse(rawBody));
      } catch (err) {
        reject({
          status: 400,
          reason: 'El formato de la petición no es JSON válido.',
          logDetail: `Error al leer JSON (${err?.message || err}): ${rawBody.slice(0, 120)}`,
        });
      }
    });

    req.on('error', (err) => {
      fail(400, 'Se interrumpió la lectura de la petición.', `Error en la lectura de datos: ${err?.message || err}`);
    });
  });
}

async function consumeSupabaseCode(rawCode) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code) {
    return { ok: false, reason: 'Escribe un código premium.' };
  }
  const supaUrl = String(SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const supaKey = String(SUPABASE_SECRET_KEY || '').trim();

  if (!supaUrl || !supaKey) {
    return { ok: false, reason: 'Falta configurar SUPABASE_URL o SUPABASE_SECRET_KEY en el servidor.' };
  }

  const headers = {
    apikey: supaKey,
    Authorization: `Bearer ${supaKey}`,
    'Content-Type': 'application/json',
    Prefer: 'return=representation',
  };

  const lookupUrl = `${supaUrl}/rest/v1/premium_codes?code=eq.${encodeURIComponent(code)}&select=code,used`;
  const lookupRes = await fetch(lookupUrl, { headers });
  const rows = await lookupRes.json().catch(() => null);

  if (!lookupRes.ok) {
    notifyOwnerAlert(`Error consultando premium_codes en Supabase (${lookupRes.status}).`);
    return {
      ok: false,
      reason: `Error consultando Supabase (${lookupRes.status}): ${rows?.message || 'revisa la clave o la tabla'}`,
    };
  }

  if (!Array.isArray(rows) || rows.length === 0) {
    return { ok: false, reason: 'Código premium no válido.' };
  }
  if (rows[0].used) {
    return { ok: false, reason: 'Este código ya fue utilizado.' };
  }

  const patchUrl = `${supaUrl}/rest/v1/premium_codes?code=eq.${encodeURIComponent(code)}&used=eq.false`;
  const patchRes = await fetch(patchUrl, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({
      used: true,
      used_at: new Date().toISOString(),
    }),
  });

  const updated = await patchRes.json().catch(() => null);
  if (!patchRes.ok || !Array.isArray(updated) || updated.length === 0) {
    return {
      ok: false,
      reason: `No se pudo marcar el código como usado (${patchRes.status}).`,
    };
  }

  return { ok: true, code };
}

function resolveMediaExtension(mimeType, fileName, isVideo) {
  const mime = String(mimeType || '').toLowerCase();
  const name = String(fileName || '').toLowerCase();
  if (mime.includes('webm') || name.endsWith('.webm')) return '.webm';
  if (mime.includes('quicktime') || name.endsWith('.mov')) return '.mov';
  if (mime.includes('matroska') || name.endsWith('.mkv')) return '.mkv';
  if (mime.includes('3gpp') || name.endsWith('.3gp')) return '.3gp';
  if (mime.includes('ogg') || name.endsWith('.ogg')) return '.ogg';
  if (mime.includes('mp3') || mime.includes('mpeg') || name.endsWith('.mp3')) return '.mp3';
  if (mime.includes('m4a') || name.endsWith('.m4a')) return '.m4a';
  if (isVideo) return '.mp4';
  if (mime.includes('jpeg') || mime.includes('jpg') || name.endsWith('.jpg') || name.endsWith('.jpeg')) return '.jpg';
  if (mime.includes('webp') || name.endsWith('.webp')) return '.webp';
  return '.png';
}

async function trimStickerVideoClip(inputPath, rawStart, rawEnd) {
  const startSec = Math.max(0, Number.isFinite(Number(rawStart)) ? Number(rawStart) : 0);
  const rawEndNum = Number(rawEnd);
  const effectiveEnd = Number.isFinite(rawEndNum) && rawEndNum > startSec
    ? rawEndNum
    : startSec + MAX_STICKER_CLIP_SECONDS;
  const durationSec = Math.max(0.5, Math.min(MAX_STICKER_CLIP_SECONDS, Number((effectiveEnd - startSec).toFixed(2))));

  const trimmedPath = path.join(os.tmpdir(), `sticker_clip_${Date.now()}_${Math.random().toString(36).slice(2)}.mp4`);
  const args = [
    '-y',
    '-ss', String(startSec),
    '-t', String(durationSec),
    '-i', inputPath,
    '-c:v', 'libx264',
    '-preset', 'ultrafast',
    '-crf', '28',
    '-c:a', 'aac',
    '-b:a', '96k',
    '-movflags', '+faststart',
    trimmedPath,
  ];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FFMPEG_CLIP_TIMEOUT_MS);

  try {
    await runWithPriority(() => execFileAsync('ffmpeg', args, { signal: controller.signal, timeout: FFMPEG_CLIP_TIMEOUT_MS }));
    if (fs.existsSync(trimmedPath)) {
      const buf = fs.readFileSync(trimmedPath);
      if (buf.length > 0) {
        return { buffer: buf, path: trimmedPath };
      }
    }
  } catch (err) {
    logger.warn(`No se pudo recortar el tramo de sticker (${startSec}s - ${startSec + durationSec}s): ${err?.message || err}`);
    try { fs.unlinkSync(trimmedPath); } catch {}
  } finally {
    clearTimeout(timer);
  }

  return null;
}

async function extractRealVideoVoiceNote(inputPath) {
  const oggOutPath = path.join(os.tmpdir(), `voice_real_${Date.now()}_${Math.random().toString(36).slice(2)}.ogg`);
  const attempts = [
    ['-y', '-i', inputPath, '-vn', '-map', '0:a:0?', '-c:a', 'libopus', '-b:a', '64k', '-ac', '1', '-ar', '48000', oggOutPath],
    ['-y', '-i', inputPath, '-vn', '-c:a', 'libopus', '-b:a', '64k', '-ac', '1', '-ar', '48000', oggOutPath],
    ['-y', '-f', 'mp4', '-i', inputPath, '-vn', '-c:a', 'libopus', '-b:a', '64k', '-ac', '1', '-ar', '48000', oggOutPath],
    ['-y', '-f', 'mov', '-i', inputPath, '-vn', '-c:a', 'libopus', '-b:a', '64k', '-ac', '1', '-ar', '48000', oggOutPath],
  ];

  for (const args of attempts) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FFMPEG_CLIP_TIMEOUT_MS);
    try {
      await runWithPriority(() => execFileAsync('ffmpeg', args, { signal: controller.signal, timeout: FFMPEG_CLIP_TIMEOUT_MS }));
      if (fs.existsSync(oggOutPath)) {
        const buf = fs.readFileSync(oggOutPath);
        if (buf.length > 0) return buf;
      }
    } catch (err) {
      logger.warn(`No se pudo extraer el audio real del video: ${err?.message || err}`);
    } finally {
      clearTimeout(timer);
      try { fs.unlinkSync(oggOutPath); } catch {}
    }
  }

  return null;
}

function unwrapMessageContent(msg) {
  let current = msg;
  for (let i = 0; i < 6 && current; i++) {
    if (current.ephemeralMessage?.message) current = current.ephemeralMessage.message;
    else if (current.viewOnceMessage?.message) current = current.viewOnceMessage.message;
    else if (current.viewOnceMessageV2?.message) current = current.viewOnceMessageV2.message;
    else if (current.viewOnceMessageV2Extension?.message) current = current.viewOnceMessageV2Extension.message;
    else if (current.documentWithCaptionMessage?.message) current = current.documentWithCaptionMessage.message;
    else break;
  }
  return current;
}

function extractStickerMessage(message) {
  const content = unwrapMessageContent(message?.message);
  if (content?.stickerMessage) return content.stickerMessage;
  return null;
}

function messageTimestampSeconds(message) {
  const ts = message?.messageTimestamp;
  if (typeof ts === 'number') return ts;
  if (typeof ts === 'string') return Number(ts) || 0;
  if (ts && typeof ts.toNumber === 'function') return ts.toNumber();
  return 0;
}

function waitForGroupSticker(groupJid, sinceSec, cmdMsgId, timeoutMs = GROUP_STICKER_WAIT_MS) {
  return new Promise((resolve) => {
    let settled = false;
    const waiter = {
      groupJid,
      sinceSec,
      cmdMsgId,
      resolve: (msg) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const idx = pendingGroupStickerWaiters.indexOf(waiter);
        if (idx !== -1) pendingGroupStickerWaiters.splice(idx, 1);
        resolve(msg);
      },
    };
    const timer = setTimeout(() => {
      waiter.resolve(null);
    }, timeoutMs);
    pendingGroupStickerWaiters.push(waiter);
  });
}

function checkIncomingGroupSticker(messages) {
  if (!STICKER_GROUP_JID || pendingGroupStickerWaiters.length === 0) return;
  for (const m of messages || []) {
    if (!m?.message || m.key?.remoteJid !== STICKER_GROUP_JID) continue;
    const stickerMsg = extractStickerMessage(m);
    if (!stickerMsg) continue;

    const msgTs = messageTimestampSeconds(m);
    const contextStanzaId = stickerMsg?.contextInfo?.stanzaId || '';

    for (const waiter of [...pendingGroupStickerWaiters]) {
      const matchesQuotedCmd = waiter.cmdMsgId && contextStanzaId === waiter.cmdMsgId;
      const isAfterTrigger = !msgTs || msgTs >= waiter.sinceSec - 2;
      if (matchesQuotedCmd || isAfterTrigger) {
        waiter.resolve(m);
        break;
      }
    }
  }
}

async function runGroupStickerCommandDirect({ sock, groupJid, targetJid, sentVideo, sentCmd }) {
  const stickerPlugin = commands.get('#s+a') || commands.get('#s');
  if (!stickerPlugin?.handler) return false;

  const syntheticMessage = {
    key: {
      remoteJid: groupJid,
      fromMe: true,
      id: sentCmd?.key?.id || `auto_sa_${Date.now()}`,
      participant: sentCmd?.key?.participant || sock?.user?.id,
    },
    pushName: sock?.user?.name || 'Bot',
    messageTimestamp: Math.floor(Date.now() / 1000),
    message: {
      extendedTextMessage: {
        text: '#s+a',
        contextInfo: {
          stanzaId: sentVideo?.key?.id,
          participant: sentVideo?.key?.participant || sock?.user?.id,
          quotedMessage: unwrapMessageContent(sentVideo?.message),
        },
      },
    },
  };

  const reply = async (txt) => {
    try {
      return await sock.sendMessage(groupJid, { text: `*[bot]* ${txt}` }, { quoted: syntheticMessage });
    } catch (err) {
      logger.error(`Error en reply directo de #s+a: ${err?.message || err}`);
    }
  };

  await runWithPriority(() =>
    stickerPlugin.handler(syntheticMessage, sock, reply, true, '#s+a', true, targetJid)
  );
  return true;
}

function isLinked(creds) {
  return !!(creds.registered || creds.account);
}

function confirmWithEnter(rl) {
  return new Promise((resolve) => {
    const done = (ok) => {
      rl.off('line', onLine);
      rl.off('SIGINT', onCancel);
      resolve(ok);
    };
    const onLine = () => done(true);
    const onCancel = () => {
      rl.setPrompt('');
      rl.write(null, { ctrl: true, name: 'u' });
      done(false);
    };
    rl.on('line', onLine);
    rl.on('SIGINT', onCancel);
    rl.setPrompt('Presiona Enter para confirmar o Ctrl + C para escribirlo otra vez. ');
    rl.prompt();
  });
}

function askPairingNumber() {
  if (!process.stdin.isTTY) return Promise.resolve('');
  const readline = require('readline');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const question = (q) => new Promise((resolve) => rl.question(q, (a) => resolve(String(a || '').trim())));
  const askMode = async () => {
    console.log('\n¿Cómo quieres vincular el bot?');
    console.log('1. Con código');
    console.log('2. Con QR');
    const mode = await question('Escribe 1 o 2: ');
    if (mode === '1' || mode === '2') return mode;
    console.log('Opción no válida.');
    return askMode();
  };
  const askNumber = async () => {
    console.log('\nEscribe el número de WhatsApp del bot todo junto, sin espacios y con el código de país.');
    console.log('Ejemplo: 50212345678 o +50212345678.');
    const num = (await question('Número: ')).replace(/\D/g, '');
    if (num.length >= 8 && num.length <= 15) return confirmNumber(num);
    console.log('Número no válido. Escríbelo todo junto con el código de país, por ejemplo 50212345678 o +50212345678.');
    return askNumber();
  };
  const confirmNumber = async (num) => {
    console.log(`\n¿Estás seguro de que +${num} es el número que vas a vincular?`);
    console.log('Si te equivocaste, el código no va a funcionar y vas a tener que cerrar el bot y empezar otra vez.');
    return (await confirmWithEnter(rl)) ? num : askNumber();
  };
  return askMode()
    .then((mode) => (mode === '1' ? askNumber() : ''))
    .finally(() => rl.close());
}

function askOwnerNumber() {
  if (!process.stdin.isTTY || OWNERS.length) return Promise.resolve();
  const readline = require('readline');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  console.log('\nAhora escribe TU número personal, el del dueño del bot. No es para vincular: sirve para que el bot te reconozca y puedas usar los comandos de dueño.');
  console.log('Después de esto aparece el QR o el código para vincular.');
  console.log('Escríbelo todo junto, sin espacios y con el código de país. Ejemplo: 50212345678 o +50212345678.');
  const ask = () => new Promise((resolve) => {
    rl.question('Número del dueño: ', (answer) => {
      const num = String(answer || '').replace(/\D/g, '');
      if (!num) return resolve(ask());
      if (num.length < 8 || num.length > 15) {
        console.log('Número no válido. Escríbelo todo junto con el código de país, por ejemplo 50212345678 o +50212345678.');
        return resolve(ask());
      }
      resolve(confirm(num));
    });
  });
  const confirm = async (num) => {
    console.log(`\n¿Estás seguro de que +${num} es tu número de WhatsApp?`);
    console.log('Si no es tu número, el bot no te va a reconocer como dueño y vas a tener que esperar entre comandos como los demás.');
    console.log('Además, la persona que tenga ese número podrá usar el bot sin límites.');
    if (!(await confirmWithEnter(rl))) return ask();
    try {
      addOwner(num);
      console.log(`Dueño guardado: ${num}`);
    } catch (e) {
      console.log(`No se pudo guardar el dueño: ${e.message}`);
    }
  };
  return ask().finally(() => rl.close());
}

const DEBUG_RECEIVE = process.env.BOT_DEBUG_RECEIVE === '1';
const STARTUP_GRACE_S = 120;
function newCommandSession() {
  return {
    sock: null,
    connected: false,
    waiting: null,
    handledIds: new Set(),
    startedAt: Math.floor(Date.now() / 1000),
  };
}

let activeSession = newCommandSession();

async function withConnectedSocket(session, run) {
  while (session === activeSession && !session.connected) {
    if (!session.waiting) {
      let wake;
      const promise = new Promise(resolve => { wake = resolve; });
      session.waiting = { promise, wake };
    }
    await session.waiting.promise;
  }
  if (session === activeSession) return run(session.sock);
}

function wakeSession(session) {
  session.waiting?.wake();
  session.waiting = null;
}

let connectionInProgress = false;
let reconnectTimer = null;
let reconnectAttempts = 0;

const sentIds = new Set();
const autoSentIds = new Set();

function rememberSent(id) {
  if (!id) return;
  sentIds.add(id);
  if (sentIds.size > 500) sentIds.delete(sentIds.values().next().value);
}

function rememberAutoSent(id) {
  if (!id) return;
  autoSentIds.add(id);
  if (autoSentIds.size > 500) autoSentIds.delete(autoSentIds.values().next().value);
}

function trackSentMessages(s) {
  const sendMessage = s.sendMessage.bind(s);
  s.sendMessage = async (jid, content, options) => {
    const sent = await sendMessage(jid, content, options);
    rememberSent(sent?.key?.id);
    return sent;
  };
  const relayMessage = s.relayMessage.bind(s);
  s.relayMessage = async (jid, msg, options) => {
    rememberSent(options?.messageId);
    const id = await relayMessage(jid, msg, options);
    rememberSent(id);
    return id;
  };
}

const COOLDOWN_RETRIES = 15;
const WAIT_REASONS = new Set(['cooldown', 'heavyCooldown']);

function limitId(key, senderId) {
  const phone = [key?.participantAlt, key?.remoteJidAlt, key?.senderPn, senderId]
    .find((jid) => typeof jid === 'string' && jid.endsWith('@s.whatsapp.net'));
  return (phone || senderId).replace(/:\d+@/, '@');
}

const MAX_LOGGED_TEXT = 100;

function describeCommand(message, body, isGroup, sourceSock) {
  let where = 'privado';
  if (isGroup) {
    const meta = getCachedGroupMetadata(message.key.remoteJid, sourceSock);
    where = `"${meta?.subject || 'grupo'}"`;
  }
  const text = body.replace(/\s+/g, ' ').slice(0, MAX_LOGGED_TEXT);
  return `En ${where}: ${text}`;
}

function shouldSendOwnerDenyNotice(chatId, senderId, cmd) {
  const key = `${chatId}|${senderId}|${cmd}`;
  const now = Date.now();
  const prev = ownerDenyNoticeAt.get(key) || 0;
  if (now - prev < OWNER_DENY_NOTICE_COOLDOWN_MS) return false;
  ownerDenyNoticeAt.set(key, now);
  if (ownerDenyNoticeAt.size > 1000) {
    ownerDenyNoticeAt.delete(ownerDenyNoticeAt.keys().next().value);
  }
  return true;
}

async function handleMessage(message, session) {
  if (!message?.message) return;
  const fromMe = !!message.key.fromMe;
  if (fromMe && (sentIds.has(message.key.id) || autoSentIds.has(message.key.id))) return;
  const chatId = message.key.remoteJid;
  if (!chatId || chatId === 'status@broadcast' || chatId.endsWith('@newsletter')) return;

  const rawBody = getMessageContent(message);
  if (!rawBody) return;
  if (!firstTime(message, session.handledIds)) return;

  const isGroup = chatId.endsWith('@g.us');
  const senderId = (message.key.participant || chatId).replace(/:\d+@/, '@');
  const owner = fromMe || isOwnerMessage(message.key, senderId);
  const mode = getChatMode(chatId);

  let body = rawBody.trim();
  let cmd = body.split(/\s+/, 1)[0].toLowerCase();
  let plugin = commands.get(cmd);

  const reply = async (txt) => {
    try {
      return await session.sock.sendMessage(chatId, { text: `*[bot]* ${txt}` }, { quoted: message });
    } catch (err) {
      logger.error(`Error en reply: ${err.message}`);
    }
  };

  // Cualquiera puede activar la IA en modo enfermería con la clave 7238 (persistido en Supabase)
  if (mode === 'enfermeria' && body === AI_UNLOCK_CODE) {
    await setAiUnlockedForChat(chatId, true, senderId);
    await reply('IA de enfermería activada para este chat. Ya puedes escribir consultas en lenguaje natural.');
    return;
  }

  // Traducción IA SOLO en modo enfermería, SOLO si está desbloqueada con 7238 y sin '#'
  if (!plugin && mode === 'enfermeria' && isAiUnlockedForChat(chatId) && !body.startsWith('#')) {
    const rateKeyAi = limitId(message.key, senderId);
    const prevAi = aiTranslateLastAt.get(rateKeyAi) || 0;
    if (owner || Date.now() - prevAi >= AI_TRANSLATE_COOLDOWN_MS) {
      aiTranslateLastAt.set(rateKeyAi, Date.now());
      try {
        if (replyWithNursingAi) {
          const result = await replyWithNursingAi(body);
          if (result?.kind === 'command') {
            body = result.command;
            cmd = body.split(/\s+/, 1)[0].toLowerCase();
            plugin = commands.get(cmd);
            if (!plugin && owner) {
              await reply(`IA tradujo a "${body}", pero no existe ese comando.`);
            }
          } else if (result?.kind === 'ask') {
            await reply(result.text || 'Indica el volumen (mL), el tiempo (horas) o la dosis que necesitas calcular.');
            return;
          } else if (result?.kind === 'note') {
            await reply(result.text);
            return;
          } else {
            logger.warn('[aiTranslator] Respuesta vacía o no traducida.');
            if (owner) await reply('IA: no devolvió un comando válido (revisa el modelo, el prompt o GEMINI_API_KEY).');
          }
        } else {
          const translated = await translateToNursingCommand(body);
          if (!translated) {
            logger.warn('[aiTranslator] Respuesta vacía o no traducida.');
            if (owner) await reply('IA: no devolvió un comando válido (revisa el modelo, el prompt o GEMINI_API_KEY).');
          } else if (/^ask:/i.test(translated)) {
            const question = translated.replace(/^ask:\s*/i, '').trim();
            await reply(question || 'Indica el volumen (mL), el tiempo (horas) o la dosis que necesitas calcular.');
            return;
          } else {
            body = translated;
            cmd = body.split(/\s+/, 1)[0].toLowerCase();
            plugin = commands.get(cmd);
            if (!plugin && owner) {
              await reply(`IA tradujo a "${body}", pero no existe ese comando.`);
            }
          }
        }
      } catch (err) {
        const msg = err?.message || String(err);
        logger.warn(`[aiTranslator] Error: ${msg}`);
        if (owner) await reply(`Error IA: ${msg.slice(0, 180)}`);
      }
    }
  }

  if (!plugin) return;

  const commandLog = describeCommand(message, body, isGroup, session.sock);

  if (
    mode === 'enfermeria' &&
    !NURSING_COMMANDS.has(cmd) &&
    !MODE_CONTROL_COMMANDS.has(cmd)
  ) {
    return logger.info(`[modo-enfermeria] ${commandLog}`);
  }

  const isPauseControlCmd = cmd === '#pausa' || cmd === '#reanudar' || cmd === '#estado-pausa';
  if (!owner && isGroupPaused(chatId) && !isPauseControlCmd) {
    return logger.info(`[pausado] ${commandLog}`);
  }

  if (!owner && plugin.ownerOnly) {
    logger.info(`[solo-dueno] ${commandLog}`);
    if (shouldSendOwnerDenyNotice(chatId, senderId, cmd)) {
      await reply('Este comando solo está disponible para el dueño.');
    }
    return;
  }

  if (!owner && !isChatAllowed(isGroup, chatId)) return logger.info(commandLog);

  // Cooldown extra anti-spam por usuario en comandos pesados/stickers
  const rateKey = limitId(message.key, senderId);
  if (!owner && USER_COOLDOWN_MS > 0 && (HEAVY_COMMANDS.has(cmd) || STICKER_COMMANDS.has(cmd))) {
    const prev = userLastActionAt.get(rateKey) || 0;
    const elapsed = Date.now() - prev;
    if (elapsed < USER_COOLDOWN_MS) {
      const waitSec = Math.ceil((USER_COOLDOWN_MS - elapsed) / 1000);
      await reply(`Espera ${waitSec} s antes de enviar otro video o sticker.`);
      return;
    }
    userLastActionAt.set(rateKey, Date.now());
  }

  const checkLimit = () => checkRateLimit(rateKey, {
    chatId,
    isGroup,
    heavy: HEAVY_COMMANDS.has(cmd) || (STICKER_COMMANDS.has(cmd) && !!findLink(body)),
    sticker: STICKER_COMMANDS.has(cmd),
    exempt: owner,
    full: getSetting('rateLimit') !== false,
  });
  let limit = checkLimit();
  for (let i = 0; i < COOLDOWN_RETRIES && limit.limited && WAIT_REASONS.has(limit.reason); i++) {
    await new Promise((r) => setTimeout(r, limit.remaining * 1000));
    if (session !== activeSession) return;
    limit = checkLimit();
  }
  if (limit.limited) {
    logger.info(commandLog);
    if (shouldNotifyLimit(limit)) await reply(rateLimitMessage(limit));
    return;
  }

  if (plugin.logsCommand) message.commandLog = commandLog;
  else logger.info(commandLog);

  await waitMs(COMMAND_REACTION_DELAY_MS);
  if (session !== activeSession) return;

  const pauseCtx = { isGroupPaused, setGroupPaused, getActiveSession, getChatMode, setChatMode, isAiUnlockedForChat, setAiUnlockedForChat };

  try {
    const run = () => withConnectedSocket(session, sock => plugin.handler(message, sock, reply, isGroup, body, owner, pauseCtx));
    await (owner ? runWithPriority(run) : run());
  } catch (e) {
    logger.error(`Error ejecutando ${cmd}: ${e?.stack || e}`);
  }
}

function isRecent(message, oldestPendingTimestamp) {
  const ts = message?.messageTimestamp;
  const t = Number(typeof ts?.toNumber === 'function' ? ts.toNumber() : ts);
  return t > 0 && t >= oldestPendingTimestamp;
}

const MAX_HANDLED_IDS = 1000;

function firstTime(message, handledIds) {
  const { remoteJid, fromMe, id } = message.key;
  if (!id) return true;
  const prefix = `${remoteJid},${fromMe ? 1 : 0},`;
  const parent = dualUploadParentId(message);
  const keys = parent ? [prefix + parent, prefix + id] : [prefix + id];
  const seen = keys.some(key => handledIds.has(key));
  for (const key of keys) handledIds.add(key);
  while (handledIds.size > MAX_HANDLED_IDS) handledIds.delete(handledIds.values().next().value);
  return !seen;
}

function handleCommandBatch(messages, session, since) {
  checkIncomingGroupSticker(messages);
  const jobs = [];
  for (const message of messages || []) {
    if (session !== activeSession) break;
    if (since !== undefined && !isRecent(message, since)) continue;
    jobs.push(handleMessage(message, session).catch((e) => {
      logger.error(`Error procesando mensaje: ${e.message}`);
    }));
  }
  return Promise.all(jobs);
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  const delay = Math.min(5000 * (2 ** reconnectAttempts), 5 * 60 * 1000);
  reconnectAttempts++;
  logger.info(`Nuevo intento de conexión en ${Math.round(delay / 1000)} segundos.`);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectToWhatsApp();
  }, delay);
}

const VERSION_TTL_MS = 60 * 60 * 1000;
const VERSION_TIMEOUT_MS = 10 * 1000;
let cachedVersion = null;

async function waVersion(baileys, fetchLatestBaileysVersion) {
  if (cachedVersion && Date.now() - cachedVersion.at < VERSION_TTL_MS) return cachedVersion.version;
  const withTimeout = (promise) => {
    let timer;
    return Promise.race([
      promise.catch(() => null),
      new Promise((resolve) => { timer = setTimeout(resolve, VERSION_TIMEOUT_MS, null); }),
    ]).finally(() => clearTimeout(timer));
  };
  let latest = null;
  if (typeof baileys.fetchLatestWaWebVersion === 'function') {
    latest = await withTimeout(baileys.fetchLatestWaWebVersion({ signal: AbortSignal.timeout(VERSION_TIMEOUT_MS) }));
  }
  if (latest?.version && latest.isLatest !== false) {
    cachedVersion = { version: latest.version, at: Date.now() };
    return latest.version;
  }
  latest = await withTimeout(fetchLatestBaileysVersion());
  return latest?.version || null;
}

async function connectToWhatsApp() {
  if (connectionInProgress) return;
  connectionInProgress = true;

  try {
    const baileys = await loadBaileys();
    const {
      default: makeWASocket,
      useMultiFileAuthState,
      DisconnectReason,
      fetchLatestBaileysVersion,
      makeCacheableSignalKeyStore,
      Browsers,
      proto,
    } = baileys;
    installSoundStickerSupport(proto, logger);

    const baileysLogger = DEBUG_RECEIVE
      ? pino({ level: 'debug' }, pino.destination(path.join(__dirname, 'logs', 'baileys-debug.log')))
      : pino({ level: 'silent' });
    const loadProfile = createLoadProfile();
    loadProfile.wrapLogger(baileysLogger);
    logUploadErrors(baileysLogger);
    watchConfirmations(baileysLogger);
    countConfirmations(baileysLogger);

    const hasSupabaseSessionConfig = hasSupabaseRestConfig();

    let state;
    let saveCreds;
    let clearRemoteSession = null;

    if (hasSupabaseSessionConfig) {
      const supaAuth = await useSupabaseAuthState(baileys, { logger });
      activeSupaAuth = supaAuth;
      state = supaAuth.state;
      saveCreds = supaAuth.saveCreds;
      clearRemoteSession = supaAuth.clearSession;
    } else {
      ({ state, saveCreds } = await useMultiFileAuthState(AUTH_DIR));
      if (!isLinked(state.creds) && !sessionReset) {
        sessionReset = true;
        discardPendingKeys();
        fs.rmSync(AUTH_DIR, { recursive: true, force: true });
        ({ state, saveCreds } = await useMultiFileAuthState(AUTH_DIR));
      }
    }

    if (!isLinked(state.creds) && !pairingAsked) {
      pairingAsked = true;
      pairingNumber = await askPairingNumber();
      await askOwnerNumber();
    }
    const version = await waVersion(baileys, fetchLatestBaileysVersion);
    let opened = false;

    const currentSock = makeWASocket({
      ...(version ? { version } : {}),
      browser: Browsers.ubuntu('Chrome'),
      logger: baileysLogger,
      fetchAgent: uploadAgent,
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(useKeyWriteBehind(state.keys), baileysLogger),
      },
      connectTimeoutMs: 60000,
      markOnlineOnConnect: false,
      syncFullHistory: false,
      shouldIgnoreJid: jid => !!jid && (jid.endsWith('@broadcast') || jid.endsWith('@newsletter')),
      getMessage: async () => undefined,
      cachedGroupMetadata: jid => cachedGroupMetadata(jid, currentSock),
    });
    const session = activeSession;
    installSendLimiter(currentSock, run => withConnectedSocket(session, run));
    trackSentMessages(currentSock);
    installGroupCache(currentSock);
    installPendingProgress(currentSock);
    installOfflineBatch(currentSock);
    loadProfile.install(currentSock);
    session.sock = currentSock;

    if (DEBUG_RECEIVE) {
      currentSock.ws.prependOnceListener('close', code => {
        logger.info(`Cierre WebSocket de WhatsApp. Código: ${code ?? 'desconocido'}.`);
      });
    }

    currentSock.ev.on('creds.update', saveCreds);

    let pairingCode = '';
    let codeRequested = false;
    let pairingShown = false;
    const showPairingCode = async () => {
      codeRequested = true;
      try {
        const code = (await currentSock.requestPairingCode(pairingNumber)).match(/.{1,4}/g).join('-');
        if (currentSock !== activeSession.sock) return;
        pairingCode = code;
        latestPairingCode = code;
        latestPairingError = '';
        pairingShown = true;
        console.log(`\nCódigo de vinculación: ${code}`);
        console.log('Ponlo en WhatsApp: Dispositivos vinculados > Vincular un dispositivo > Vincular con el número de teléfono.');
        console.log('Dura unos 2 minutos. Si vence, aquí sale otro.');
        console.log('No cierres el bot hasta que diga "Bot Conectado".');
        const startCmd = process.platform === 'win32' ? 'abre iniciar.bat' : 'escribe bash start.sh';
        console.log(`¿Código no válido? Revisa el número +${pairingNumber}. Para cambiarlo, cierra con Ctrl+C y ${startCmd}.`);
        logger.info(`CÓDIGO DE VINCULACIÓN: ${code}`);
      } catch (e) {
        latestPairingError = `No se pudo generar el código (${e?.message || e}). Reintentando...`;
        logger.warn(`No se pudo pedir el código (${e.message}). Reintentando en 5 segundos.`);
        setTimeout(() => {
          if (currentSock === activeSession.sock && !isLinked(state.creds)) showPairingCode();
        }, 5000);
      }
    };

    currentSock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
      if (currentSock !== activeSession.sock) return;
      if (qr && pairingNumber) {
        if (!codeRequested && !isLinked(state.creds)) showPairingCode();
      } else if (qr) {
        latestQr = qr;
        pairingShown = true;
        qrcode.generate(qr, { small: true });
        try { fs.writeFileSync(QR_FILE, qr); } catch {}
        logger.info('QR nuevo listo para escanear (qr.txt y /qr).');
      }

      if (connection === 'close') {
        session.connected = false;
        if (!opened) cachedVersion = null;
        const error = lastDisconnect?.error;
        const code = error?.output?.statusCode ?? error?.data?.reason ?? error?.statusCode;
        const loggedOut = code === DisconnectReason.loggedOut;
        logger.warn(`Conexión cerrada. Código: ${code}. Detalle: ${error?.message || 'sin detalle'}.`);
        if (code === 403) logger.error('Código 403: WhatsApp suspendió este número.');
        if (loggedOut) {
          activeSession = newCommandSession();
          wakeSession(session);
          if (wasConnected) {
            logger.error('WhatsApp cerró la sesión del bot. Hay que vincularlo otra vez.');
            notifyOwnerAlert('WhatsApp cerró la sesión del bot. Hay que vincularlo otra vez.');
          } else {
            logger.error('La vinculación no se completó y WhatsApp cerró la sesión.');
            console.log('Suele pasar si el bot se cerró mientras WhatsApp cargaba o si falló el internet. Vamos a intentarlo otra vez.');
            console.log('Si vuelve a pasar, vincula con QR escaneándolo desde otro celular o la computadora.');
          }
          discardPendingKeys();
          if (clearRemoteSession) {
            clearRemoteSession().catch((e) => logger.warn(`No se pudo limpiar la sesión en Supabase: ${e.message}`));
          }
          try { fs.rmSync(AUTH_DIR, { recursive: true, force: true }); } catch {}
          sessionReset = true;
          wasConnected = false;
          pairingAsked = !!process.env.PAIRING_NUMBER;
          if (!pairingAsked) pairingNumber = '';
          reconnectAttempts = 0;
          scheduleReconnect();
          return;
        }

        if (wasConnected) {
          notifyOwnerAlert(`Conexión de WhatsApp cerrada (código ${code ?? 'desconocido'}). Reconectando...`);
        }

        if (code === DisconnectReason.restartRequired) reconnectAttempts = 0;

        if (pairingShown && !isLinked(state.creds)) {
          reconnectAttempts = 0;
          if (pairingCode) console.log(`\nEl código ${pairingCode} ya no sirve. En unos segundos sale otro.`);
        }
        scheduleReconnect();
        currentSock.ev.flush();
      }

      if (connection === 'open') {
        opened = true;
        latestQr = '';
        latestPairingCode = '';
        latestPairingError = '';
        session.connected = true;
        wakeSession(session);
        wasConnected = true;
        reconnectAttempts = 0;
        if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
        try { fs.unlinkSync(QR_FILE); } catch {}
        logger.info('Bot Conectado');
        startTempCleaner();
        loadPausedGroupsFromSupabase();
      }
    });

    currentSock.ev.on('messages.upsert', ({ messages = [], type }) => {
      if (currentSock !== activeSession.sock) return;
      if (DEBUG_RECEIVE) {
        for (const m of messages) {
          const text = (getMessageContent(m) || '').slice(0, 30);
          const stub = m.messageStubType ? ` stub ${m.messageStubType} ${m.messageStubParameters?.[0] || ''}` : '';
          logger.info(`Recepción ${type}: ${m.key?.remoteJid}${stub} "${text}"`);
        }
      }
      const since = type === 'append' ? (Math.floor(Date.now() / 1000) - STARTUP_GRACE_S) : undefined;
      handleCommandBatch(messages, session, since);
    });

    currentSock.ev.on('messages.update', (updates) => {
      if (currentSock !== activeSession.sock) return;
      for (const u of updates || []) {
        if (u.update?.message) {
          handleMessage({ key: u.key, message: u.update.message, messageTimestamp: u.update.messageTimestamp }, session)
            .catch((e) => logger.error(`Error en mensaje editado: ${e.message}`));
        }
      }
    });

    currentSock.ev.on('groups.update', (updates) => {
      if (currentSock !== activeSession.sock) return;
      for (const u of updates || []) {
        if (u.id) getCachedGroupMetadata(u.id, currentSock);
      }
    });
  } finally {
    connectionInProgress = false;
  }
}

const qrServer = http.createServer(async (req, res) => {
  const rawUrl = req.url || '/';
  const [urlPath, rawQuery = ''] = rawUrl.split('?');

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    return res.end();
  }

  if (req.method === 'POST' && urlPath === '/api/verify-code') {
    try {
      const payload = await readJsonRequest(req, 64 * 1024);
      const result = await consumeSupabaseCode(payload?.code);
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
      });
      return res.end(JSON.stringify(result));
    } catch (err) {
      if (err?.logDetail) logger.warn(`Fallo en /api/verify-code: ${err.logDetail}`);
      else logger.error(`Error interno en /api/verify-code: ${err?.message || err}`);
      res.writeHead(err?.status || 500, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
      });
      return res.end(JSON.stringify({
        ok: false,
        reason: err?.reason || 'Error interno al validar el código.',
      }));
    }
  }

  if (req.method === 'POST' && urlPath === '/api/send-message') {
    try {
      const payload = await readJsonRequest(req, 128 * 1024);
      const { phone, target, text, message, accessCode, code } = payload || {};
      const providedCode = String(accessCode ?? code ?? '').trim();
      const msgText = String(text ?? message ?? '').trim();
      const rawDest = String(target ?? phone ?? '').trim();
      const targetJid = toWhatsappJid(rawDest);

      if (providedCode !== OWNER_MSG_CODE) {
        res.writeHead(403, {
          'Content-Type': 'application/json; charset=utf-8',
          'Access-Control-Allow-Origin': '*',
        });
        return res.end(JSON.stringify({ ok: false, reason: 'Código de acceso para mensajes incorrecto.' }));
      }
      if (!targetJid) {
        res.writeHead(400, {
          'Content-Type': 'application/json; charset=utf-8',
          'Access-Control-Allow-Origin': '*',
        });
        return res.end(JSON.stringify({ ok: false, reason: 'Destino no válido (usa número con código de país o ID @g.us).' }));
      }
      if (!msgText) {
        res.writeHead(400, {
          'Content-Type': 'application/json; charset=utf-8',
          'Access-Control-Allow-Origin': '*',
        });
        return res.end(JSON.stringify({ ok: false, reason: 'El mensaje no puede estar vacío.' }));
      }
      if (!activeSession?.connected || !activeSession?.sock) {
        res.writeHead(503, {
          'Content-Type': 'application/json; charset=utf-8',
          'Access-Control-Allow-Origin': '*',
        });
        return res.end(JSON.stringify({ ok: false, reason: 'El bot de WhatsApp no está conectado en este momento.' }));
      }

      await activeSession.sock.sendMessage(targetJid, { text: msgText });
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
      });
      return res.end(JSON.stringify({
        ok: true,
        to: rawDest,
        mode: 'text_message',
      }));
    } catch (err) {
      if (err?.logDetail) logger.warn(`Fallo en /api/send-message: ${err.logDetail}`);
      else logger.error(`Error en /api/send-message: ${err?.message || err}`);
      res.writeHead(err?.status || 500, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
      });
      return res.end(JSON.stringify({
        ok: false,
        reason: err?.reason || 'No se pudo enviar el mensaje por WhatsApp.',
      }));
    }
  }

  if (req.method === 'POST' && urlPath === '/api/send-sticker') {
    let tempInput = null;
    let trimmedPath = null;
    try {
      const payload = await readJsonRequest(req, 50 * 1024 * 1024);
      const {
        phone,
        target,
        mediaBase64,
        mimeType,
        fileName,
        mode,
        sendMode,
        tipoEnvio,
        trimStart,
        trimEnd,
        text,
        message,
        accessCode,
        code,
      } = payload || {};
      const selectedMode = String(mode || sendMode || tipoEnvio || 'voice').trim().toLowerCase();
      const rawDest = String(target ?? phone ?? '').trim();
      const targetJid = toWhatsappJid(rawDest);

      if (selectedMode === 'text_message') {
        const providedCode = String(accessCode ?? code ?? '').trim();
        const msgText = String(text ?? message ?? '').trim();
        if (providedCode !== OWNER_MSG_CODE) {
          res.writeHead(403, {
            'Content-Type': 'application/json; charset=utf-8',
            'Access-Control-Allow-Origin': '*',
          });
          return res.end(JSON.stringify({ ok: false, reason: 'Código de acceso para mensajes incorrecto.' }));
        }
        if (!targetJid) {
          res.writeHead(400, {
            'Content-Type': 'application/json; charset=utf-8',
            'Access-Control-Allow-Origin': '*',
          });
          return res.end(JSON.stringify({ ok: false, reason: 'Destino no válido (usa número con código de país o ID @g.us).' }));
        }
        if (!msgText) {
          res.writeHead(400, {
            'Content-Type': 'application/json; charset=utf-8',
            'Access-Control-Allow-Origin': '*',
          });
          return res.end(JSON.stringify({ ok: false, reason: 'El mensaje no puede estar vacío.' }));
        }
        if (!activeSession?.connected || !activeSession?.sock) {
          res.writeHead(503, {
            'Content-Type': 'application/json; charset=utf-8',
            'Access-Control-Allow-Origin': '*',
          });
          return res.end(JSON.stringify({ ok: false, reason: 'El bot de WhatsApp no está conectado en este momento.' }));
        }

        await activeSession.sock.sendMessage(targetJid, { text: msgText });
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Access-Control-Allow-Origin': '*',
        });
        return res.end(JSON.stringify({
          ok: true,
          to: rawDest,
          mode: 'text_message',
        }));
      }

      if (!targetJid) {
        res.writeHead(400, {
          'Content-Type': 'application/json; charset=utf-8',
          'Access-Control-Allow-Origin': '*',
        });
        return res.end(JSON.stringify({ ok: false, reason: 'Número de WhatsApp destino no válido (incluye el código de país).' }));
      }
      if (!activeSession?.connected || !activeSession?.sock) {
        res.writeHead(503, {
          'Content-Type': 'application/json; charset=utf-8',
          'Access-Control-Allow-Origin': '*',
        });
        return res.end(JSON.stringify({ ok: false, reason: 'El bot de WhatsApp no está conectado en este momento.' }));
      }
      if (!mediaBase64 || typeof mediaBase64 !== 'string') {
        res.writeHead(400, {
          'Content-Type': 'application/json; charset=utf-8',
          'Access-Control-Allow-Origin': '*',
        });
        return res.end(JSON.stringify({ ok: false, reason: 'Falta el archivo de video o imagen.' }));
      }

      const cleanBase64 = mediaBase64.includes(',') ? mediaBase64.split(',')[1] : mediaBase64;
      const fileBuffer = Buffer.from(cleanBase64, 'base64');
      if (!fileBuffer.length) {
        res.writeHead(400, {
          'Content-Type': 'application/json; charset=utf-8',
          'Access-Control-Allow-Origin': '*',
        });
        return res.end(JSON.stringify({ ok: false, reason: 'El archivo está vacío o dañado.' }));
      }

      const isVideo = String(mimeType || '').startsWith('video/') || /\.(mp4|mov|webm|mkv|avi|gif)$/i.test(fileName || '');
      const ext = resolveMediaExtension(mimeType, fileName, isVideo);
      tempInput = path.join(os.tmpdir(), `input_${Date.now()}_${Math.random().toString(36).slice(2)}${ext}`);
      fs.writeFileSync(tempInput, fileBuffer);

      let groupStickerMsg = null;
      let directStickerHandled = false;
      const skipGroupWait = ['voice', 'audio_video', 'ptt', 'audio'].includes(selectedMode);

      if (isVideo && STICKER_GROUP_JID && !skipGroupWait) {
        let stickerBuffer = fileBuffer;
        let stickerMime = mimeType || 'video/mp4';

        const trimmed = await trimStickerVideoClip(tempInput, trimStart, trimEnd);
        if (trimmed?.buffer?.length) {
          stickerBuffer = trimmed.buffer;
          trimmedPath = trimmed.path;
          stickerMime = 'video/mp4';
        }

        const triggerSec = Math.floor(Date.now() / 1000);
        const sentVideo = await activeSession.sock.sendMessage(STICKER_GROUP_JID, {
          video: stickerBuffer,
          mimetype: stickerMime,
        });
        rememberAutoSent(sentVideo?.key?.id);

        await waitMs(COMMAND_REACTION_DELAY_MS);
        if (!activeSession?.connected || !activeSession?.sock) {
          throw { status: 503, reason: 'El bot de WhatsApp se desconectó antes de enviar el comando.' };
        }

        const sentCmd = await activeSession.sock.sendMessage(
          STICKER_GROUP_JID,
          { text: '#s+a' },
          { quoted: sentVideo }
        );
        rememberAutoSent(sentCmd?.key?.id);

        const waiterPromise = waitForGroupSticker(
          STICKER_GROUP_JID,
          triggerSec,
          sentCmd?.key?.id,
          GROUP_STICKER_WAIT_MS
        );

        try {
          await runGroupStickerCommandDirect({
            sock: activeSession.sock,
            groupJid: STICKER_GROUP_JID,
            targetJid,
            sentVideo,
            sentCmd,
          });
          directStickerHandled = true;
        } catch (directErr) {
          logger.warn(`Ejecución directa de #s+a falló, esperando respuesta del grupo: ${directErr?.message || directErr}`);
        }

        groupStickerMsg = await waiterPromise;
      } else {
        await waitMs(COMMAND_REACTION_DELAY_MS);
        if (!activeSession?.connected || !activeSession?.sock) {
          throw { status: 503, reason: 'El bot de WhatsApp se desconectó durante la espera.' };
        }
      }

      let source = directStickerHandled ? 'group_sticker' : 'video_voice_note';

      if (!directStickerHandled && groupStickerMsg) {
        await activeSession.sock.sendMessage(targetJid, { forward: groupStickerMsg });
        source = 'group_sticker';
      } else if (!directStickerHandled) {
        const voiceBuffer = isVideo ? await extractRealVideoVoiceNote(tempInput) : null;
        if (!voiceBuffer) {
          res.writeHead(400, {
            'Content-Type': 'application/json; charset=utf-8',
            'Access-Control-Allow-Origin': '*',
          });
          return res.end(JSON.stringify({
            ok: false,
            reason: 'No se encontró audio en el video enviado.',
          }));
        }

        await activeSession.sock.sendMessage(targetJid, {
          audio: voiceBuffer,
          mimetype: 'audio/ogg; codecs=opus',
          ptt: true,
        });
      }

      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
      });
      return res.end(JSON.stringify({
        ok: true,
        to: rawDest.replace(/\D/g, '') || rawDest,
        source,
        mode: selectedMode,
      }));
    } catch (err) {
      if (err?.logDetail) logger.warn(`Fallo en /api/send-sticker: ${err.logDetail}`);
      else logger.error(`Error en /api/send-sticker: ${err?.message || err}`);
      res.writeHead(err?.status || 500, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
      });
      return res.end(JSON.stringify({
        ok: false,
        reason: err?.reason || 'No se pudo extraer o enviar el audio del video.',
      }));
    } finally {
      if (tempInput) {
        try { fs.unlinkSync(tempInput); } catch {}
      }
      if (trimmedPath) {
        try { fs.unlinkSync(trimmedPath); } catch {}
      }
    }
  }

  if (urlPath === '/codigo') {
    const params = new URLSearchParams(rawQuery);
    const rawPhone = String(params.get('numero') || '').trim();
    const digits = rawPhone.replace(/\D/g, '');
    let statusMessage = latestPairingError || '';

    if (rawPhone) {
      if (digits.length < 8 || digits.length > 15) {
        statusMessage = 'Número no válido. Escríbelo con código de país, sin + y sin espacios (ejemplo: 59170000000).';
      } else if (wasConnected && activeSession?.connected) {
        statusMessage = 'El bot ya está conectado.';
      } else {
        pairingNumber = digits;
        pairingAsked = true;
        latestPairingCode = '';
        latestPairingError = '';
        if (reconnectTimer) {
          clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
        try { activeSession?.sock?.end?.(); } catch {}
        activeSession = newCommandSession();
        connectionInProgress = false;
        connectToWhatsApp();

        for (let i = 0; i < 15 && !latestPairingCode && !latestPairingError; i++) {
          await new Promise((r) => setTimeout(r, 1000));
        }

        if (latestPairingCode) {
          statusMessage = `Código generado para +${digits}. Ingrésalo en WhatsApp antes de que venza (dura unos 2 minutos).`;
        } else {
          statusMessage = latestPairingError || 'Aún generando el código... recarga esta página en 3 segundos sin cambiar el número.';
        }
      }
    }

    const safeNumber = (rawPhone || pairingNumber).replace(/"/g, '&quot;').replace(/</g, '&lt;');
    const safeStatus = statusMessage.replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const safeCode = latestPairingCode.replace(/</g, '&lt;').replace(/>/g, '&gt;');

    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    return res.end(`<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Vincular por código</title>
  <style>
    body { font-family: Arial, sans-serif; max-width: 440px; margin: 40px auto; padding: 16px; background: #111; color: #f5f5f5; }
    input, button { width: 100%; padding: 12px; margin-top: 10px; font-size: 16px; border-radius: 8px; border: 1px solid #333; box-sizing: border-box; }
    input { background: #1d1d1d; color: #fff; }
    button { background: #25d366; color: #000; font-weight: bold; cursor: pointer; border: none; }
    .code-box { margin-top: 20px; padding: 16px; background: #1d1d1d; border-radius: 10px; text-align: center; font-size: 28px; letter-spacing: 4px; font-weight: bold; color: #25d366; }
    .msg { margin-top: 14px; font-size: 14px; color: #ddd; line-height: 1.4; }
    a { color: #25d366; display: inline-block; margin-top: 18px; text-decoration: none; font-size: 14px; }
  </style>
</head>
<body>
  <h2>Vincular bot con código</h2>
  <p class="msg">Escribe el número del bot con código de país, sin + y sin espacios (Ej. Bolivia: <b>5917XXXXXXX</b>). Luego en WhatsApp entra a <b>Dispositivos vinculados &gt; Vincular un dispositivo &gt; Vincular con el número de teléfono</b>.</p>
  <form method="GET" action="/codigo">
    <input type="text" name="numero" value="${safeNumber}" placeholder="Ej: 59170000000" required />
    <button type="submit">Obtener código</button>
  </form>
  ${safeCode ? `<div class="code-box">${safeCode}</div>` : ''}
  ${safeStatus ? `<p class="msg">${safeStatus}</p>` : ''}
  <a href="/qr">Ir a vincular con QR (/qr)</a>
</body>
</html>`);
  }

  if (urlPath === '/qr' || urlPath === '/qr.png') {
    if (!latestQr) {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end(wasConnected ? 'Bot ya conectado.' : 'Esperando nuevo QR...');
    }
    try {
      const png = await QRCode.toBuffer(latestQr, { width: 320, margin: 2 });
      res.writeHead(200, {
        'Content-Type': 'image/png',
        'Cache-Control': 'no-store',
      });
      return res.end(png);
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Error al generar el código QR');
    }
  }
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Bot activo. Abre /qr para ver el código QR en PNG o /codigo para vincular con código.');
});

const port = Number(process.env.PORT) || 3000;
qrServer.listen(port, () => {
  logger.info(`Servidor QR escuchando en el puerto ${port}`);
});

printBanner();
installExitFlush(() => {
  if (reconnectTimer) clearTimeout(reconnectTimer);
  if (activeSupaAuth?.flushSession) {
    activeSupaAuth.flushSession().catch(() => {});
  }
});
connectToWhatsApp();
