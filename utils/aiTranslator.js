'use strict';

const GEMINI_API_KEY = String(process.env.GEMINI_API_KEY || '').trim();
const GEMINI_MODEL = String(process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim();

const ALLOWED_COMMANDS = [
  '#dosis',
  '#mezcla',
  '#microgotas',
  '#goteo',
  '#signos',
  '#imc',
  '#glasgow',
  '#menu-enfermeria',
];

const SYSTEM_PROMPT = [
  'Eres un traductor de mensajes de enfermería a comandos exactos de bot.',
  'Responde ÚNICAMENTE con una sola línea de comando o con NONE.',
  'No expliques nada, no uses markdown ni bloques de código.',
  'Comandos permitidos:',
  '- #dosis <indicada> <conc_frasco> <ml_frasco> [mg|UI] [farmaco]',
  '- #mezcla <vol_ml> <pct_deseado> [pct_menor] [pct_mayor]',
  '- #microgotas <vol_ml> <horas>',
  '- #goteo <vol_ml> <horas>',
  '- #signos [adulto|ped|rn]',
  '- #imc <peso_kg> <talla_m>',
  '- #glasgow',
  '- #menu-enfermeria',
  'Si el mensaje no es una consulta o cálculo de enfermería claro, responde NONE.',
].join('\n');

async function translateToNursingCommand(text) {
  const clean = String(text || '').trim();
  if (!clean || clean.startsWith('#') || !GEMINI_API_KEY) return null;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: [{ role: 'user', parts: [{ text: clean }] }],
      generationConfig: {
        temperature: 0,
        maxOutputTokens: 80,
      },
    }),
  });

  if (!res.ok) return null;

  const data = await res.json().catch(() => null);
  const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const line = String(raw).replace(/`/g, '').trim().split(/\r?\n/)[0].trim();

  if (!line || line.toUpperCase() === 'NONE') return null;

  const cmd = line.split(/\s+/, 1)[0].toLowerCase();
  if (!ALLOWED_COMMANDS.includes(cmd)) return null;

  return line;
}

module.exports = { translateToNursingCommand };
