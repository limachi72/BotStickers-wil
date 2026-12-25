'use strict';

const { stickerSeconds } = require('../config/settings');

const USER_MENU = [
  '╭─「 *BOTSTICKERS* 」',
  '╰─ _Menú de comandos_',
  '',
  '*CREAR STICKERS*',
  '',
  '› *#s*',
  '   Imagen o video a sticker.',
  '› *#s "hola"*',
  '   Sticker con texto inferior.',
  '› *#s+a*',
  '   Sticker de video con sonido.',
  '› *#s <link>*',
  '   Sticker desde un enlace.',
  '› *#s <link> completo*',
  '   Video sin recortar.',
  '',
  '_Plataformas compatibles:_ TikTok, Facebook, X, YouTube, Instagram y Pinterest.',
  '',
  '*EDITAR Y CONVERTIR*',
  '',
  '› *#toimg*',
  '   Sticker a imagen.',
  '› *#tomp4*',
  '   Sticker animado a video.',
  '› *#cmp3*',
  '   Video a MP3.',
  '› *#recortar*',
  '   Video en formato 1:1.',
  '   Modos: `barras` y `blur`.',
  '› *#s-audio*',
  '   Agregar o cambiar el sonido de un sticker.',
  '› *#sr*',
  '   Reaccionar a un mensaje con un sticker.',
  '› *#s-name "paquete" "autor"*',
  '   Cambiar nombre y autor.',
  '',
  '*GRUPOS Y ENVÍOS*',
  '',
  '› *#idgrupos*',
  '   Lista los IDs (@g.us) de los grupos.',
  '› *#enviargrupo <id o número> <texto>*',
  '   Envía un mensaje a un grupo o chat.',
  '› *#pausa / #reanudar*',
  '   Silencia o reactiva el bot en el chat (dueño).',
  '› *#estado-pausa*',
  '   Muestra si el chat está pausado o activo.',
  '› *#status / #ping / #estado*',
  '   Muestra uptime, RAM y conexión a Supabase (dueño).',
  '',
  '*ⓘ ¿Cómo usarlo?*',
  'Envía el comando junto a una foto o video, o responde al archivo con el comando correspondiente.',
];

const handler = async (message, sock, reply, isGroup, body, owner = false) => {
  const lines = [...USER_MENU, '', `_Duración máxima del sticker de video: ${stickerSeconds(owner)} s._`];
  if (owner) lines.push('', '_Menú para el dueño:_ `#menu-owner`');
  await reply(`\n${lines.join('\n')}`);
};

module.exports = { command: '#menu', aliases: ['#ayuda', '#help', '#comandos'], handler };
