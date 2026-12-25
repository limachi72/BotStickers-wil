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
  '*ENFERMERÍA (RESUMEN)*',
  '',
  '› *#menu-enfermeria*',
  '   Muestra todos los cálculos (dosis, mezcla, microgotas, signos, IMC, Glasgow).',
  '› *#modo-enfermeria / #modo-normal*',
  '   Activa o desactiva el modo de turno en el chat (dueño).',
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

const NURSING_MENU = [
  '╭─「 *MENÚ ENFERMERÍA* 」',
  '╰─ _Cálculos y turno_',
  '',
  '*CÁLCULOS (PASO A PASO)*',
  '› *#dosis <indicada> <frasco_conc> <frasco_ml> [mg|UI] [fármaco]*',
  '   Regla de tres con comprobación.',
  '› *#mezcla <vol_ml> <pct_deseado> [pct_menor] [pct_mayor]*',
  '   Regla de aligación (ej. dextrosa 5% y 10%).',
  '› *#microgotas <vol_ml> <horas>*',
  '   Velocidad de infusión y redondeo clínico.',
  '',
  '*CONSULTA RÁPIDA*',
  '› *#signos [adulto|ped|rn]*',
  '   Signos vitales de referencia.',
  '› *#goteo <vol_ml> <horas>*',
  '   Bomba (mL/h), macrogoteo y microgoteo.',
  '› *#imc <peso_kg> <talla_m>*',
  '   IMC y clasificación.',
  '› *#glasgow*',
  '   Escala de coma de Glasgow.',
  '',
  '*TURNO*',
  '› *#modo-enfermeria / #turno-enf*',
  '   Deja el chat solo en enfermería (dueño).',
  '› *#modo-normal / #turno-normal*',
  '   Vuelve a modo normal (dueño).',
  '› *#modo-estado / #turno-estado*',
  '   Revisa modo y pausa del chat (dueño).',
];

const handler = async (message, sock, reply, isGroup, body, owner = false) => {
  const cmd = String(body || '').trim().split(/\s+/, 1)[0].toLowerCase();

  if (cmd === '#menu-enfermeria' || cmd === '#menuenf') {
    return reply(`\n${NURSING_MENU.join('\n')}`);
  }

  const lines = [...USER_MENU, '', `_Duración máxima del sticker de video: ${stickerSeconds(owner)} s._`];
  if (owner) lines.push('', '_Menú para el dueño:_ `#menu-owner`');
  await reply(`\n${lines.join('\n')}`);
};

module.exports = {
  command: '#menu',
  aliases: ['#ayuda', '#help', '#comandos', '#menu-enfermeria', '#menuenf'],
  handler,
};
