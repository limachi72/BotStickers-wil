const logger = require('../utils/logger');
const {
  getSetting, setSetting, allowGroup, removeGroup, STICKER_SECONDS, stickerSeconds,
} = require('../config/settings');

const OPTIONS = {
  '#grupos': {
    key: 'groups',
    name: 'grupos',
    on: '*✅ Grupos activados*\n\nEl bot ya está habilitado en grupos.',
    off: '*✅ Grupos desactivados*\n\nEl bot dejará de responder en grupos. Como dueño, puedes seguir utilizándolo.',
    states: ['Activo ✅', 'Inactivo ❌'],
    already: {
      on: '*ⓘ Sin cambios*\n\nEl bot ya estaba activado en grupos.',
      off: '*ⓘ Sin cambios*\n\nEl bot ya estaba desactivado en grupos.',
    },
  },
  '#privado': {
    key: 'private',
    name: 'chats privados',
    on: '*✅ Chats privados activados*\n\nEl bot ya está habilitado en chats privados.',
    off: '*✅ Chats privados desactivados*\n\nEl bot dejará de responder en chats privados. Como dueño, puedes seguir utilizándolo.',
    states: ['Activo ✅', 'Inactivo ❌'],
    already: {
      on: '*ⓘ Sin cambios*\n\nEl bot ya estaba activado en chats privados.',
      off: '*ⓘ Sin cambios*\n\nEl bot ya estaba desactivado en chats privados.',
    },
  },
  '#limite': {
    key: 'rateLimit',
    name: 'límites',
    on: '*✅ Límites activados*\n\nLos límites de comandos están habilitados.',
    off: '*✅ Límites desactivados*\n\nLos límites de comandos se han desactivado.\n\n'
      + '*Protección del número:* se mantiene el límite de 10 comandos cada 10 s por persona.\n\n'
      + '_Para volver a activarlos:_ `#limite on`',
    states: ['Activados ✅', 'Desactivados ❌'],
    already: {
      on: '*ⓘ Sin cambios*\n\nLos límites de comandos ya estaban activados.',
      off: '*ⓘ Sin cambios*\n\nLos límites de comandos ya estaban desactivados.\n\n_Para activarlos:_ `#limite on`',
    },
  },
  '#s-links': {
    key: 'links',
    name: 'stickers desde links',
    on: '*✅ Links activados*\n\nLos usuarios pueden volver a crear stickers desde links.',
    off: '*✅ Links desactivados*\n\nLos usuarios ya no podrán crear stickers desde links. Como dueño, puedes seguir utilizándolos.',
    states: ['Activo ✅', 'Inactivo ❌'],
    already: {
      on: '*ⓘ Sin cambios*\n\nLos stickers desde links ya estaban activados.',
      off: '*ⓘ Sin cambios*\n\nLos stickers desde links ya estaban desactivados.',
    },
  },
};

function optionStatus(cmd, opt, on) {
  return [
    `*⚙️ Estado de ${opt.name}*`,
    `› Estado: ${opt.states[on ? 0 : 1]}`,
    '',
    `› \`${cmd} on\` — Activar.`,
    `› \`${cmd} off\` — Desactivar.`,
  ].join('\n');
}

async function fetchGroups(sock) {
  const all = Object.values(await sock.groupFetchAllParticipating());
  return all
    .map((g) => ({ id: g.id, name: g.subject || 'Sin nombre' }))
    .sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }) || a.id.localeCompare(b.id));
}

async function listGroups(sock, reply) {
  const groups = await fetchGroups(sock);
  if (!groups.length) return reply('*ⓘ No hay grupos*\n\nEl bot no pertenece a ningún grupo.');
  const allowed = getSetting('allowedGroups');
  const lines = groups.map((g, i) => `${i + 1}. ${g.name}${allowed.includes(g.id) ? ' ✅' : ''}`);
  let footer = allowed.length
    ? '_✅ = Grupo permitido._\n\n› `#permitir <número>` — Habilitar un grupo.\n› `#quitar <número>` — Quitar un grupo.'
    : '*Estado:* Todos los grupos habilitados.\n\nUsa `#permitir <número>` para limitar el acceso a los grupos que elijas.';
  if (getSetting('groups') === false) footer = '*Estado:* Ningún grupo habilitado.\n\nUsa `#grupos on` para activar el bot en grupos.';
  return reply(['', '╭─「 *LISTA DE GRUPOS* 」', '╰─ _Administrar acceso_', '', ...lines, '', footer].join('\n'));
}

async function groupIds(sock, reply) {
  const groups = await fetchGroups(sock);
  if (!groups.length) return reply('*ⓘ No hay grupos*\n\nEl bot no pertenece a ningún grupo.');
  const lines = groups.map((g, i) => `${i + 1}. *${g.name}*\n   ID: \`${g.id}\``);
  return reply([
    '',
    '╭─「 *ID DE GRUPOS* 」',
    '╰─ _Copiar JID para envío_',
    '',
    ...lines,
    '',
    '_Usa `#enviargrupo <número o id@g.us> <mensaje>` para enviar._',
  ].join('\n'));
}

async function sendToGroup(sock, reply, body) {
  const rest = body.trim().slice('#enviargrupo'.length).trim();
  const spaceIdx = rest.indexOf(' ');
  if (spaceIdx === -1) {
    return reply('*ⓘ Uso correcto*\n\n› `#enviargrupo <número o id@g.us> <mensaje>`\n\nConsulta los grupos e IDs con `#idgrupos` o `#listagrupos`.');
  }
  const targetArg = rest.slice(0, spaceIdx).trim();
  const msgText = rest.slice(spaceIdx + 1).trim();
  if (!msgText) {
    return reply('*⚠️ Mensaje vacío*\n\nEscribe el mensaje que deseas enviar al grupo.');
  }

  const groups = await fetchGroups(sock);
  let target = null;

  if (targetArg.endsWith('@g.us')) {
    target = groups.find((g) => g.id === targetArg) || { id: targetArg, name: targetArg };
  } else {
    const n = Number(targetArg);
    if (!Number.isInteger(n) || n < 1 || n > groups.length) {
      return reply('*⚠️ Grupo no encontrado*\n\nEl número o ID de grupo no es válido. Consulta `#idgrupos`.');
    }
    target = groups[n - 1];
  }

  await sock.sendMessage(target.id, { text: msgText });
  return reply(`*✅ Mensaje enviado*\n\n› Grupo: *${target.name}*\n› ID: \`${target.id}\``);
}

async function pickGroup(sock, reply, message, isGroup, arg, cmd) {
  if (!arg) {
    if (!isGroup) {
      await reply(`*ⓘ Selecciona un grupo*\n\n› Ejemplo: \`${cmd} 1\`\n\nConsulta los números disponibles con \`#listagrupos\`.`);
      return null;
    }
    const id = message.key.remoteJid;
    const found = (await fetchGroups(sock)).find((g) => g.id === id);
    return found || { id, name: 'este grupo' };
  }
  const n = Number(arg);
  const groups = await fetchGroups(sock);
  if (!Number.isInteger(n) || n < 1 || n > groups.length) {
    await reply('*⚠️ Grupo no encontrado*\n\nNo existe un grupo con ese número. Consulta `#listagrupos`.');
    return null;
  }
  return groups[n - 1];
}

async function permit(sock, reply, message, isGroup, arg) {
  const group = await pickGroup(sock, reply, message, isGroup, arg, '#permitir');
  if (!group) return;
  const first = !getSetting('allowedGroups').length;
  if (!allowGroup(group.id)) return reply(`*ⓘ Sin cambios*\n\nEl grupo *${group.name}* ya estaba permitido.`);
  return reply(first
    ? `*✅ Acceso restringido a un grupo*\n\n› Grupo permitido: ${group.name}\n\nEl bot dejará de responder en los demás grupos.`
    : `*✅ Grupo permitido*\n\n› Grupo: ${group.name}\n\nEl bot también responderá en este grupo.`);
}

async function remove(sock, reply, message, isGroup, arg) {
  const group = await pickGroup(sock, reply, message, isGroup, arg, '#quitar');
  if (!group) return;
  if (!removeGroup(group.id)) return reply(`*ⓘ Sin cambios*\n\nEl grupo *${group.name}* no estaba en la lista de grupos permitidos.`);
  return reply(getSetting('allowedGroups').length
    ? `*✅ Grupo deshabilitado*\n\n› Grupo: ${group.name}\n\nEl bot dejará de responder en este grupo.`
    : `*✅ Grupo eliminado de la lista*\n\n› Grupo: ${group.name}\n\nNo quedan grupos seleccionados. El bot vuelve a funcionar en todos los grupos.`);
}

const ADMIN_MENU = [
  '',
  '╭─「 *ADMINISTRACIÓN* 」',
  '╰─ _Menú para el dueño_',
  '',
  '› *#grupos on/off*',
  '   Activar o desactivar en grupos.',
  '› *#privado on/off*',
  '   Activar o desactivar en privado.',
  '› *#listagrupos*',
  '   Consultar grupos.',
  '› *#idgrupos*',
  '   Ver ID (@g.us) de cada grupo.',
  '› *#enviargrupo <número o id> <mensaje>*',
  '   Enviar un mensaje a un grupo.',
  '› *#permitir <número>*',
  '   Permitir un grupo.',
  '› *#quitar <número>*',
  '   Quitar un grupo.',
  '› *#limite on/off*',
  '   Activar o desactivar los límites.',
  '› *#s-links on/off*',
  '   Activar o desactivar stickers desde links.',
  '› *#paquete "nombre" "autor"*',
  '   Personalizar los stickers nuevos.',
  '› *#duracion*',
  '   Duración de stickers de video.',
].join('\n');

const MAX_PACK_TEXT = 60;

const PACK_USAGE = [
  '',
  '╭─「 *PAQUETE DE STICKERS* 」',
  '╰─ _Personalización predeterminada_',
  '',
  '*Nombre y autor:*',
  '`#paquete "nombre" "autor"`',
  '_Ejemplo:_ `#paquete "Mis stickers" "Juan"`',
  '',
  '*Autor automático (nombre de quien crea el sticker):*',
  '`#paquete "Mis stickers" +n`',
  '',
  '*Sin autor:*',
  '`#paquete "Mis stickers"`',
  '',
  '*Restablecer valores predeterminados:*',
  '`#paquete reset`',
].join('\n');

const NAME_EMPTY = '*⚠️ Nombre vacío*\n\nEl nombre del paquete no puede quedar vacío.';
const NAME_TOO_LONG = `*⚠️ Nombre demasiado largo*\n\nEl nombre del paquete admite hasta ${MAX_PACK_TEXT} letras.`;
const packSaved = (name, author) => `*✅ Paquete actualizado*\n\n› Paquete: ${name}\n› Autor: ${author}\n\n_Se aplicará a los stickers nuevos._`;

function setPack(reply, body) {
  const rest = body.trim().slice('#paquete'.length).trim();
  if (rest.toLowerCase() === 'reset') {
    setSetting('packName', null);
    setSetting('packAuthor', null);
    return reply('*✅ Paquete restablecido*\n\nLos stickers nuevos volverán a utilizar el nombre del paquete y el autor predeterminados.');
  }
  const withCreator = rest.match(/^[“"]([^“”"]+)[”"]\s+\+n\s*$/i);
  if (withCreator) {
    const name = withCreator[1].trim();
    if (!name) return reply(NAME_EMPTY);
    if (name.length > MAX_PACK_TEXT) return reply(NAME_TOO_LONG);
    setSetting('packName', name);
    setSetting('packAuthor', null);
    return reply(packSaved(name, 'nombre de quien crea el sticker.'));
  }
  const onlyName = rest.match(/^[“"]([^“”"]+)[”"]\s*$/);
  if (onlyName) {
    const name = onlyName[1].trim();
    if (!name) return reply(NAME_EMPTY);
    if (name.length > MAX_PACK_TEXT) return reply(NAME_TOO_LONG);
    setSetting('packName', name);
    setSetting('packAuthor', '');
    return reply(packSaved(name, 'sin autor.'));
  }
  const match = rest.match(/^[“"]([^“”"]+)[”"]\s+[“"]([^“”"]+)[”"]\s*$/);
  if (!match) return reply(PACK_USAGE);
  const [name, author] = [match[1].trim(), match[2].trim()];
  if (!name || !author) return reply('*⚠️ Campos vacíos*\n\nEl nombre y el autor no pueden quedar vacíos.');
  if (name.length > MAX_PACK_TEXT || author.length > MAX_PACK_TEXT) {
    return reply(`*⚠️ Nombre o autor demasiado largo*\n\nEl nombre y el autor admiten hasta ${MAX_PACK_TEXT} letras cada uno.`);
  }
  setSetting('packName', name);
  setSetting('packAuthor', author);
  return reply(packSaved(name, author));
}

function durationStatus() {
  const own = stickerSeconds(true);
  const forAll = getSetting('longForAll') === true;
  return [
    '',
    '╭─「 *DURACIÓN DE STICKERS* 」',
    '╰─ _Configuración de video_',
    '',
    '*Duración actual*',
    `› Dueño: hasta ${own} s.`,
    `› Usuarios: hasta ${stickerSeconds(false)} s.`,
    '',
    '*Comandos disponibles*',
    `› \`#duracion <segundos>\` — Cambiar la duración del dueño (${STICKER_SECONDS.min} a ${STICKER_SECONDS.max} s).`,
    forAll
      ? `› \`#duracion todos off\` — Restablecer el límite de usuarios a ${STICKER_SECONDS.member} s.`
      : `› \`#duracion todos on\` — Permitir a los usuarios crear stickers de hasta ${own} s.`,
    '',
    '_Los stickers más largos se generan con menor calidad para no superar 1 MB._',
  ].join('\n');
}

function setDuration(reply, arg, arg2) {
  if (!arg) return reply(durationStatus());
  if (arg === 'todos') {
    if (arg2 !== 'on' && arg2 !== 'off') return reply(durationStatus());
    const on = arg2 === 'on';
    if ((getSetting('longForAll') === true) === on) {
      return reply(on
        ? `*ⓘ Sin cambios*\n\nLos usuarios ya podían crear stickers de hasta ${stickerSeconds(false)} s, igual que el dueño.`
        : `*ⓘ Sin cambios*\n\nLos usuarios ya tenían un límite de ${stickerSeconds(false)} s.`);
    }
    setSetting('longForAll', on);
    return reply(on
      ? `*✅ Duración extendida para usuarios*\n\nLos usuarios también podrán crear stickers de video de hasta *${stickerSeconds(false)} s*.\n\n_Para restablecer el límite a ${STICKER_SECONDS.member} s:_ \`#duracion todos off\``
      : `*✅ Duración restablecida*\n\nLos stickers de video de los usuarios vuelven a tener una duración máxima de *${stickerSeconds(false)} s*.\n\n_Para compartir la duración del dueño:_ \`#duracion todos on\``);
  }
  const n = /^\d+s?$/.test(arg) ? parseInt(arg, 10) : NaN;
  if (!(n >= STICKER_SECONDS.min && n <= STICKER_SECONDS.max)) {
    return reply(`*⚠️ Duración inválida*\n\nIntroduce un número entre ${STICKER_SECONDS.min} y ${STICKER_SECONDS.max} segundos.\n\n_Ejemplo:_ \`#duracion 20\``);
  }
  setSetting('stickerSeconds', n);
  return reply([
    '*✅ Duración actualizada*',
    '',
    `› Dueño: hasta ${n} s.`,
    `› Usuarios: hasta ${stickerSeconds(false)} s.`,
  ].join('\n'));
}

const handler = async (message, sock, reply, isGroup, body) => {
  const firstToken = body.trim().split(/\s+/, 1)[0].toLowerCase();
  if (firstToken === '#paquete') return setPack(reply, body);
  if (firstToken === '#enviargrupo') {
    try {
      return await sendToGroup(sock, reply, body);
    } catch (e) {
      logger.error(`Error en #enviargrupo: ${e?.stack || e}`);
      return reply('*❌ Error al enviar mensaje*\n\nNo se pudo enviar el mensaje al grupo.');
    }
  }

  const [cmd, arg, arg2] = body.trim().toLowerCase().split(/\s+/);
  if (cmd === '#menu-owner') return reply(ADMIN_MENU);
  if (cmd === '#idgrupos') {
    try {
      return await groupIds(sock, reply);
    } catch (e) {
      logger.error(`Error en #idgrupos: ${e?.stack || e}`);
      return reply('*❌ Error al obtener IDs*\n\nNo se pudo consultar la lista de grupos.');
    }
  }
  if (cmd === '#duracion' || cmd === '#duración') return setDuration(reply, arg, arg2);
  const groupCmd = { '#listagrupos': listGroups, '#permitir': permit, '#quitar': remove }[cmd];
  if (groupCmd) {
    try {
      return await groupCmd(sock, reply, message, isGroup, arg);
    } catch (e) {
      logger.error(`Error en ${cmd}: ${e?.stack || e}`);
      return reply('*❌ Error al consultar grupos*\n\nNo se pudo obtener la lista de grupos. Inténtalo de nuevo.');
    }
  }
  const opt = OPTIONS[cmd];
  if (arg === 'on' || arg === 'off') {
    if ((getSetting(opt.key) !== false) === (arg === 'on')) return reply(opt.already[arg]);
    setSetting(opt.key, arg === 'on');
    return reply(opt[arg]);
  }
  return reply(optionStatus(cmd, opt, getSetting(opt.key) !== false));
};

module.exports = {
  command: '#grupos',
  aliases: ['#privado', '#limite', '#s-links', '#listagrupos', '#idgrupos', '#enviargrupo', '#permitir', '#quitar', '#paquete', '#duracion', '#duración', '#menu-owner'],
  ownerOnly: true,
  handler,
};
