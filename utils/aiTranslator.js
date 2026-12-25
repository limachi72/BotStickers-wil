'use strict';

const GEMINI_API_KEY = String(process.env.GEMINI_API_KEY || '').trim();
const GEMINI_MODEL = String(process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim();

const ALLOWED_PREFIXES = [
  '#dosis',
  '#mezcla',
  '#aligacion',
  '#microgotas',
  '#ugtt',
  '#goteo',
  '#signos',
  '#sv',
  '#imc',
  '#glasgow',
  '#enfermeria',
  '#menu-enfermeria',
];

const SYSTEM_PROMPT = [
  'Eres un traductor estricto de consultas de enfermería a comandos del bot.',
  'Devuelve ÚNICAMENTE UNA línea con el comando exacto, sin markdown, sin explicaciones y sin texto extra.',
  'Si no puedes mapearlo con seguridad, responde exactamente: NONE',
  '',
  'Reglas de conversión:',
  '- "mil" = 1000, "millón" / "millon" = 1000000.',
  '- Tipo A (mg -> ml): #dosis <indicada> <conc_frasco> <ml_frasco> mg <farmaco>',
  '  Ej: "amoxi 180 mg, frasco 250/5" -> #dosis 180 250 5 mg amoxi',
  '- Tipo B (UI -> ml): #dosis <indicada_ui> <conc_frasco_ui> <ml_frasco> UI <farmaco>',
  '  Ej: "peni proca 260 mil UI, frasco 400 mil en 5" -> #dosis 260000 400000 5 UI peni_proca',
  '  Ej: "500 mil UI peni EV, frasco 1 millón/10 ml" -> #dosis 500000 1000000 10 UI peni_EV',
  '- Tipo C (mezcla dextrosa): #mezcla <vol_ml> <pct_deseado> <pct_menor> <pct_mayor>',
  '  Ej: "dx 7% 130 ml con 5 y 10" -> #mezcla 130 7 5 10',
  '- Tipo D (microgotas): #microgotas <vol_ml> <horas>',
  '  Ej: "130 ml en 6 h microgotas" -> #microgotas 130 6',
  '  Ej: "Se prescribe pasar 120 ml de solución salina en 4 horas con microgotero" -> #microgotas 120 4',
].join('\n');

function normalizeNumberToken(raw, unitHint = '') {
  const clean = String(raw || '').trim().toLowerCase().replace(',', '.');
  const num = Number(clean);
  if (!Number.isFinite(num)) return null;
  if (unitHint === 'millon' || unitHint === 'millón') return num * 1000000;
  if (unitHint === 'mil') return num * 1000;
  return num;
}

function fastLocalTranslate(input) {
  const text = String(input || '').trim();
  const lower = text.toLowerCase();

  // Tipo D: microgotas / ugotas / microgotero
  if (/\b(micro|microgotas|ugotas|microgotero)\b/.test(lower)) {
    const volMatch = lower.match(/(\d+(?:[.,]\d+)?)\s*ml/);
    const hrMatch = lower.match(/(\d+(?:[.,]\d+)?)\s*(?:h|hr|hrs|hora|horas)\b/);
    if (volMatch && hrMatch) {
      return `#microgotas ${volMatch[1].replace(',', '.')} ${hrMatch[1].replace(',', '.')}`;
    }
  }

  // Tipo C: mezcla dextrosa / dx / "120 ml al 8%"
  if (/\b(dx|dextrosa)\b/.test(lower) && /%/.test(lower) || /\d+(?:[.,]\d+)?\s*ml\s+al\s+\d+(?:[.,]\d+)?\s*%/.test(lower)) {
    const volMatch = lower.match(/(\d+(?:[.,]\d+)?)\s*ml/);
    const pctMatch = lower.match(/(?:al\s*)?(\d+(?:[.,]\d+)?)\s*%/);
    if (volMatch && pctMatch) {
      return `#mezcla ${volMatch[1].replace(',', '.')} ${pctMatch[1].replace(',', '.')} 5 10`;
    }
  }

  // Tipo B: UI / mil / millón
  if (/\b(ui|mil|mill[oó]n|peni|proca|benza)\b/.test(lower)) {
    const indMatch = lower.match(/(\d+(?:[.,]\d+)?)\s*(mil|mill[oó]n)?\s*ui/i);
    const ratioMatch = lower.match(/(\d+(?:[.,]\d+)?)\s*(mil|mill[oó]n)?\s*(?:\/|en)\s*(\d+(?:[.,]\d+)?)/i);
    if (indMatch && ratioMatch) {
      const ind = normalizeNumberToken(indMatch[1], indMatch[2]);
      const conc = normalizeNumberToken(ratioMatch[1], ratioMatch[2]);
      const ml = Number(ratioMatch[3].replace(',', '.'));
      if (ind && conc && ml) {
        const drug = (lower.match(/\b(peni(?:\s+\w+)?|proca[ií]nica|benza)\b/i)?.[1] || 'UI')
          .replace(/\s+/g, '_');
        return `#dosis ${ind} ${conc} ${ml} UI ${drug}`;
      }
    }
  }

  // Tipo A: mg -> ml (corregido: separa dosis indicada de concentración y ml del frasco)
  if (/\bmg\b/.test(lower)) {
    const indMatch = lower.match(/(\d+(?:[.,]\d+)?)\s*mg/i);
    const ratioMatch = lower.match(/(?:frasco|ampolla|viene|en)\s*(\d+(?:[.,]\d+)?)\s*(?:\/|en)\s*(\d+(?:[.,]\d+)?)/i);
    if (indMatch && ratioMatch) {
      const ind = indMatch[1].replace(',', '.');
      const conc = ratioMatch[1].replace(',', '.');
      const ml = ratioMatch[2].replace(',', '.');
      const drug = (lower.match(/^([a-z0-9áéíóúñ]+)/i)?.[1] || 'farmaco');
      return `#dosis ${ind} ${conc} ${ml} mg ${drug}`;
    }
  }

  return null;
}

function sanitizeCommand(rawText) {
  if (!rawText) return null;
  let line = String(rawText)
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/```/g, ''))
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean);

  if (!line) return null;
  line = line.replace(/^`+|`+$/g, '').trim();
  if (/^none$/i.test(line)) return null;

  const lower = line.toLowerCase();
  const valid = ALLOWED_PREFIXES.some((p) => lower === p || lower.startsWith(`${p} `));
  return valid ? line : null;
}

async function translateToNursingCommand(text) {
  const input = String(text || '').trim();
  if (!input) return null;

  // 1) Intento local sin gastar cuota de Gemini
  const localCmd = fastLocalTranslate(input);
  if (localCmd) return localCmd;

  // 2) Fallback a Gemini solo si no matcheó el parser rápido
  if (!GEMINI_API_KEY) {
    throw new Error('Falta GEMINI_API_KEY en el entorno.');
  }

  const endpoint =
    '[https://generativelanguage.googleapis.com/v1beta/models/](https://generativelanguage.googleapis.com/v1beta/models/)' +
    encodeURIComponent(GEMINI_MODEL) +
    ':generateContent?key=' +
    encodeURIComponent(GEMINI_API_KEY);

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: [{ role: 'user', parts: [{ text: input }] }],
      generationConfig: {
        temperature: 0,
        maxOutputTokens: 80,
      },
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const apiMsg = data?.error?.message || `HTTP ${res.status}`;
    throw new Error(`Gemini ${res.status}: ${apiMsg}`);
  }

  const parts = data?.candidates?.[0]?.content?.parts || [];
  const rawOutput = parts.map((p) => p?.text || '').join(' ').trim();
  const cmd = sanitizeCommand(rawOutput);

  if (!cmd) {
    throw new Error(`Salida no válida de Gemini (${GEMINI_MODEL}): "${rawOutput.slice(0, 120)}"`);
  }
  return cmd;
}

module.exports = { translateToNursingCommand };
