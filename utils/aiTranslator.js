'use strict';

const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').trim();
const GEMINI_MODEL = (process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();

const ALLOWED_COMMANDS = new Set([
  '#dosis',
  '#mezcla',
  '#microgotas',
  '#signos',
  '#goteo',
  '#imc',
  '#glasgow',
]);

const COMMAND_PROMPT = `
Eres el traductor de un bot de enfermería en WhatsApp.
El usuario escribe en lenguaje natural, con faltas de ortografía o abreviaturas.
Tu trabajo es identificar qué comando necesita y devolver ÚNICAMENTE un JSON válido (sin markdown, sin explicaciones).

Comandos disponibles y formato de args:
- #mezcla -> "volumen_total pct_objetivo pct_bajo pct_alto" (ej: "500 9 5 10")
- #goteo -> "volumen_ml tiempo_horas" (ej: "120 4")
- #microgotas -> "volumen_ml tiempo_horas" (ej: "120 4")
- #dosis -> parámetros según la fórmula de dosis
- #signos -> valores de signos vitales
- #imc -> "peso_kg altura_m"
- #glasgow -> puntajes ocular verbal motora

Reglas:
1. Si entiendes la intención y están los datos, devuelve: {"command":"#nombre","args":"..."}
2. Si entiendes la intención pero FALTAN datos (ej: "dosificar solucion dextrosa de 5%"), devuelve: {"command":"ask","args":"Indica el volumen (mL) y el tiempo (horas) o la dosis que necesitas calcular."}
3. Si no corresponde a esos comandos, devuelve: {"command":"none","args":""}
`.trim();

const ASSIST_PROMPT = `
Responde de forma breve, clara y educativa para apoyo académico en enfermería.
No inventes dosis ni protocolos clínicos específicos; si falta contexto, pide el dato faltante.
`.trim();

function buildGeminiEndpoint() {
  const base = 'https://generativelanguage.googleapis.com/v1beta/models/';
  const model = encodeURIComponent(GEMINI_MODEL || 'gemini-3.5-flash-lite');
  const key = encodeURIComponent(GEMINI_API_KEY);
  return `${base}${model}:generateContent?key=${key}`;
}

async function callGemini({ systemPrompt, userText, maxOutputTokens = 180, temperature = 0.2 }) {
  if (!GEMINI_API_KEY) {
    throw new Error('Falta GEMINI_API_KEY en el entorno.');
  }

  const endpoint = buildGeminiEndpoint();
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: systemPrompt }],
      },
      contents: [
        {
          role: 'user',
          parts: [{ text: userText }],
        },
      ],
      generationConfig: {
        maxOutputTokens,
        temperature,
      },
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const apiMsg = data?.error?.message || `HTTP ${res.status}`;
    throw new Error(`Gemini ${res.status}: ${apiMsg}`);
  }

  const parts = data?.candidates?.[0]?.content?.parts || [];
  return parts.map((p) => p?.text || '').join('').trim();
}

function normalizeCommandName(cmd = '') {
  const trimmed = String(cmd).trim().toLowerCase();
  if (!trimmed || trimmed === 'none') return '';
  if (trimmed === 'ask') return 'ask';
  const withHash = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
  return ALLOWED_COMMANDS.has(withHash) ? withHash : '';
}

function parseLocalCommand(text = '') {
  const clean = String(text).trim();
  if (!clean) return null;

  const mezclaMatch = clean.match(
    /mezcl\w*\s+(\d+)\s*(?:al|a)\s*(\d+)\s*(?:con|y)?\s*(\d+)\s*(?:y|,|\s)+(\d+)/i
  );
  if (mezclaMatch) {
    return {
      command: '#mezcla',
      args: `${mezclaMatch[1]} ${mezclaMatch[2]} ${mezclaMatch[3]} ${mezclaMatch[4]}`,
    };
  }

  const goteoMatch = clean.match(
    /(\d+(?:[.,]\d+)?)\s*ml.*?(?:en|por)\s*(\d+(?:[.,]\d+)?)\s*h(?:oras?|rs?)?/i
  );
  if (goteoMatch) {
    const vol = goteoMatch[1].replace(',', '.');
    const hrs = goteoMatch[2].replace(',', '.');
    const cmd = /micro/i.test(clean) ? '#microgotas' : '#goteo';
    return {
      command: cmd,
      args: `${vol} ${hrs}`,
    };
  }

  return null;
}

async function translateToCommand(text = '') {
  const local = parseLocalCommand(text);
  if (local) return local;

  if (!GEMINI_API_KEY) {
    return { command: 'none', args: '' };
  }

  try {
    const raw = await callGemini({
      systemPrompt: COMMAND_PROMPT,
      userText: text,
      maxOutputTokens: 120,
      temperature: 0,
    });
    const cleaned = raw.replace(/```json|```/gi, '').trim();
    const parsed = JSON.parse(cleaned);
    const normalized = normalizeCommandName(parsed?.command);

    if (normalized) {
      return {
        command: normalized,
        args: typeof parsed.args === 'string' ? parsed.args.trim() : '',
      };
    }
  } catch (err) {
    console.warn(`[aiTranslator] Error: ${err.message}`);
  }

  return { command: 'none', args: '' };
}

async function translateToNursingCommand(text = '') {
  const result = await translateToCommand(text);
  const cmd = normalizeCommandName(result?.command);
  if (!cmd) return '';
  if (cmd === 'ask') {
    return result.args ? `ASK: ${result.args}` : 'ASK: Indica los datos faltantes.';
  }
  return result.args ? `${cmd} ${result.args}` : cmd;
}

async function assistNursingQuery(text = '') {
  if (!GEMINI_API_KEY) {
    return 'Configura GEMINI_API_KEY en Render para habilitar respuestas de apoyo.';
  }

  try {
    return await callGemini({
      systemPrompt: ASSIST_PROMPT,
      userText: text,
      maxOutputTokens: 220,
      temperature: 0.3,
    });
  } catch (err) {
    console.warn(`[aiTranslator] Error: ${err.message}`);
    return 'No pude consultar el asistente en este momento.';
  }
}

module.exports = {
  parseLocalCommand,
  translateToCommand,
  translateToNursingCommand,
  assistNursingQuery,
};
