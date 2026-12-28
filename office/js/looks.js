// How each figure looks. Written by hand for the thirteen bots and for CEO JB, never from a random number, so a
// bot looks the same every time and no two share an outline. No DOM and no Three.js in this file.
//
// The role is read from the clothes (outfit, prop, colour family); the bot from its shape (build, head, top, face).

export const BUILDS = ['tall', 'stocky', 'slim', 'round'];
export const HEADS = ['round', 'square', 'capsule', 'dome'];
export const TOPS = ['antenna', 'twin-antenna', 'cap', 'beanie', 'headphones', 'visor', 'hard-hat', 'headset', 'bun', 'mohawk', 'none', 'ears'];
export const FACES = ['dots', 'bar', 'glasses', 'wide', 'sleepy'];

const look = (build, head, top, face, outfit, prop, colour, accent, height) => ({ build, head, top, face, outfit, prop, colour, accent, height });

const TABLE = {
  // Seniors: a blazer and a tablet, in blues.
  'senior-1': look('tall', 'square', 'antenna', 'glasses', 'blazer', 'tablet', '#2f5fd0', '#a9c1ff', 2.05),
  'senior-2': look('stocky', 'round', 'visor', 'bar', 'blazer', 'tablet', '#1c7fb5', '#9fe0ff', 1.8),
  'senior-3': look('slim', 'capsule', 'bun', 'dots', 'blazer', 'tablet', '#4d4fc6', '#c6c2ff', 1.95),
  // Juniors: a hoodie and a laptop, in warm colours.
  'junior-1': look('slim', 'round', 'beanie', 'wide', 'hoodie', 'laptop', '#ee8a3a', '#ffd9a8', 1.7),
  'junior-2': look('round', 'dome', 'headphones', 'dots', 'hoodie', 'laptop', '#df5a4e', '#ffc2b8', 1.65),
  'junior-3': look('tall', 'capsule', 'cap', 'sleepy', 'hoodie', 'laptop', '#e3ad2f', '#fff0b3', 1.9),
  // TA/QA: a lab coat and a clipboard, in greens.
  'taqa-1': look('stocky', 'square', 'twin-antenna', 'glasses', 'lab-coat', 'clipboard', '#2fae7a', '#c4f5dd', 1.75),
  'taqa-2': look('tall', 'dome', 'none', 'bar', 'lab-coat', 'clipboard', '#4a9a55', '#d3f2c9', 2.0),
  'taqa-3': look('round', 'capsule', 'mohawk', 'wide', 'lab-coat', 'clipboard', '#7cb342', '#e6f7c2', 1.7),
  // The two branch engineers: a vest, a hard hat and a wrench.
  'dev-branch': look('stocky', 'square', 'hard-hat', 'bar', 'vest', 'wrench', '#e0a100', '#fff1a8', 1.8),
  'qa-branch': look('tall', 'round', 'hard-hat', 'dots', 'vest', 'wrench', '#d46a1f', '#ffd0a6', 2.0),
  // The PR checker: a trench coat and a magnifier.
  'pr-checker': look('slim', 'dome', 'cap', 'glasses', 'trench', 'magnifier', '#8a6f4d', '#ead9bd', 1.85),
  // The Ticket listener: a polo, a headset and a phone.
  listener: look('round', 'round', 'headset', 'wide', 'polo', 'phone', '#c2477f', '#ffc7df', 1.7),
  // CEO JB: a suit and a mug.
  ceo: look('tall', 'round', 'none', 'glasses', 'suit', 'mug', '#22263a', '#c9a227', 2.0),
  // CodeRabbit is drawn as a rabbit.
  coderabbit: look('round', 'round', 'ears', 'dots', 'fur', 'carrot', '#f2efe9', '#ff8a5c', 1.6),
};

const ENGINE = { claude: '#c96f3b', codex: '#2f9c8f' };
const VISITOR_TOPS = ['none', 'cap', 'beanie', 'headphones'];

// A session JB runs by hand, and any actor the table does not know: a visitor in a grey hoodie with a lanyard.
// Its shape comes from its pid, so two of them differ; its colour from its engine.
function visitor(actor) {
  const n = Math.abs(Number(actor?.pid) || 0);
  return { ...look(BUILDS[n % 4], HEADS[(n >> 2) % 4], VISITOR_TOPS[(n >> 4) % 4], FACES[n % FACES.length], 'hoodie', 'lanyard', ENGINE[actor?.kind] ?? '#7d8597', '#9aa0ad', 1.7 + (n % 4) * 0.08), visitor: true };
}

// actor = a bot of /api/state ({ id, … }), { id: 'ceo' }, or a hand-run session ({ id, kind, pid }).
export function lookOf(actor) {
  const known = TABLE[actor?.id];
  return known ? { ...known } : visitor(actor);
}

// The ink with the higher contrast on a colour: black or white.
export function labelInk(colour) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(colour ?? ''));
  if (!m) return '#ffffff';
  const lin = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const n = parseInt(m[1], 16); const L = 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return (L + 0.05) / 0.05 >= 1.05 / (L + 0.05) ? '#000000' : '#ffffff';
}
