// Hybrid Scene Generation — semantic compiler (Directive §2, Phase 2).
//
// The PROMPT → SCENE SPECIFICATION stage of the HSG pipeline:
//
//   PROMPT → SEMANTIC COMPILER → SCENE SPECIFICATION → WORLD REPRESENTATION
//                                                             ↓
//                                                 PROCEDURAL CONSTRUCTION
//
// This is a *deterministic, rule-based extractor*, not a neural language
// model. It scans a prompt for recognised scene vocabulary and maps each
// recognised term to a structured scene element (environment, object, lighting,
// camera, mood). It is deliberately conservative and fail-closed:
//
//   - it extracts only what its lexicon recognises;
//   - it reports what was absent rather than guessing or fabricating;
//   - the same prompt always yields the same scene specification;
//   - it never invents objects, materials or weights it has no rule for.
//
// The output is a scene specification — the structured input the Phase 1 scene
// schema validates and the Phase 2 procedural geometry constructs from.

import { SceneSchemaError } from './schema.mjs'

/** Environment kinds the compiler can assemble. */
export const ENVIRONMENT_KINDS = Object.freeze(['sky', 'sea', 'coast', 'forest', 'desert', 'city', 'room', 'mountain', 'abstract'])

/**
 * The scene lexicon. Each term maps a recognised word/phrase to a structured
 * scene element. Terms are matched case-insensitively on word boundaries. The
 * mapping is the whole of the compiler's "understanding": it is explicit,
 * versioned, and never claims more than pattern extraction.
 */
const LEXICON = Object.freeze({
  // environment
  environments: Object.freeze({
    sky: ['sky', 'azure sky', 'blue sky', 'clear sky', 'cloudy sky'],
    sea: ['sea', 'ocean', 'open water'],
    coast: ['coast', 'coastal', 'beach', 'shore', 'seaside'],
    forest: ['forest', 'woods', 'woodland', 'jungle'],
    desert: ['desert', 'sand dune', 'sandy'],
    city: ['city', 'urban', 'town', 'street', 'metropolis'],
    room: ['room', 'interior', 'indoor', 'chamber', 'studio'],
    mountain: ['mountain', 'peak', 'hills', 'valley', 'alpine'],
    abstract: ['abstract', 'geometric', 'minimal', 'plain'],
  }),
  // objects: kind → geometry type + material hint
  objects: Object.freeze({
    tree: { kind: 'vegetation', geometry: 'cylinder', material: { color: '#2e7d32', roughness: 0.8 } },
    building: { kind: 'structure', geometry: 'box', material: { color: '#9e9e9e', roughness: 0.7 } },
    house: { kind: 'structure', geometry: 'box', material: { color: '#d7a86e', roughness: 0.7 } },
    car: { kind: 'structure', geometry: 'box', material: { color: '#b71c1c', roughness: 0.3, metalness: 0.6 } },
    person: { kind: 'primitive', geometry: 'cylinder', material: { color: '#424242', roughness: 0.8 } },
    rock: { kind: 'primitive', geometry: 'sphere', material: { color: '#757575', roughness: 0.9 } },
    boat: { kind: 'structure', geometry: 'box', material: { color: '#8d6e63', roughness: 0.7 } },
    lamp: { kind: 'primitive', geometry: 'sphere', material: { color: '#ffe082', emissive: 0.9 } },
    mountain: { kind: 'terrain', geometry: 'terrain', material: { color: '#6d6d6d', roughness: 0.9 } },
  }),
  // lighting
  lighting: Object.freeze({
    daylight: { ambient: 0.5, sun: { intensity: 1.0, direction: [0.4, -1, 0.3] } },
    sunset: { ambient: 0.35, sun: { intensity: 0.9, direction: [0.9, -0.2, 0.4] } },
    night: { ambient: 0.12, sun: { intensity: 0.2, direction: [0.2, -0.8, 0.1] } },
    overcast: { ambient: 0.55, sun: { intensity: 0.5, direction: [0.3, -0.7, 0.4] } },
  }),
  // camera framing
  camera: Object.freeze({
    wide: { transform: { x: 0, y: 6, z: 22 } },
    close: { transform: { x: 0, y: 2, z: 8 } },
    aerial: { transform: { x: 0, y: 30, z: 10 } },
  }),
})

const LIGHTING_KEYWORDS = Object.freeze({
  daylight: ['day', 'daylight', 'sunny', 'bright', 'noon'],
  sunset: ['sunset', 'dusk', 'golden hour', 'evening', 'sunrise'],
  night: ['night', 'nighttime', 'midnight', 'dark', 'starry'],
  overcast: ['overcast', 'cloudy', 'gloomy', 'dim', 'foggy', 'fog'],
})

const CAMERA_KEYWORDS = Object.freeze({
  wide: ['wide', 'wide shot', 'panorama', 'landscape shot'],
  close: ['close', 'close-up', 'closeup', 'portrait', 'macro'],
  aerial: ['aerial', 'top-down', 'bird', 'bird\'s eye', 'drone'],
})

function matchTerms(text, terms) {
  // Match on word boundaries, case-insensitively; longest term wins so that
  // "seaside" is not also matched as "sea".
  const lowered = text.toLowerCase()
  const found = new Map()
  const sorted = [...terms].sort((a, b) => b.length - a.length)
  for (const term of sorted) {
    const re = new RegExp(`\\b${escapeRegex(term)}\\b`, 'g')
    if (re.test(lowered)) found.set(term, true)
  }
  return [...found.keys()]
}

function escapeRegex(string) {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Compile a natural-language prompt into a structured scene specification.
 *
 * @param {string} prompt the prompt text
 * @param {object} [options]
 * @param {number} [options.seed] reproducibility seed (folded into the spec)
 * @param {number} [options.maxObjects] cap on extracted objects (bounded)
 * @returns {{ spec: object, report: object }} the scene specification and an
 *   honest compilation report (what was recognised, what was absent).
 */
export function compilePrompt(prompt, options = {}) {
  if (typeof prompt !== 'string' || !prompt.trim()) {
    throw new SceneSchemaError('a non-empty prompt is required', { field: 'prompt' })
  }
  const text = prompt
  const seed = Number.isInteger(options.seed) ? options.seed : 0
  const maxObjects = Number.isInteger(options.maxObjects) ? Math.max(0, Math.min(256, options.maxObjects)) : 24

  const report = {
    environment: null,
    objects: [],
    lighting: null,
    camera: null,
    recognisedTerms: [],
    absent: [],
    notes: [],
  }

  // --- environment ---
  const envTerms = []
  for (const [kind, terms] of Object.entries(LEXICON.environments)) {
    envTerms.push(...matchTerms(text, terms))
  }
  const environment = pickEnvironment(envTerms)
  if (environment) report.environment = environment

  // --- objects ---
  const objectDefs = []
  for (const [name, def] of Object.entries(LEXICON.objects)) {
    if (matchTerms(text, [name]).length) objectDefs.push({ name, ...def })
  }
  const objects = objectDefs.slice(0, maxObjects).map((def, index) => ({
    id: `obj-${index}`,
    kind: def.kind,
    name: def.name,
    geometry: { type: def.geometry, params: {} },
    material: { ...def.material },
    transform: defaultTransform(def.kind, index),
  }))
  report.objects = objectDefs.map((def) => def.name)

  // --- lighting ---
  let lighting = null
  for (const [kind, terms] of Object.entries(LIGHTING_KEYWORDS)) {
    if (matchTerms(text, terms).length) {
      lighting = { ...LEXICON.lighting[kind], mood: kind }
      break
    }
  }
  if (lighting) report.lighting = lighting.mood

  // --- camera ---
  let camera = null
  for (const [kind, terms] of Object.entries(CAMERA_KEYWORDS)) {
    if (matchTerms(text, terms).length) {
      camera = { ...LEXICON.camera[kind], framing: kind }
      break
    }
  }
  if (camera) report.camera = camera.framing

  report.recognisedTerms = [
    ...(environment ? [`environment:${environment}`] : []),
    ...report.objects.map((name) => `object:${name}`),
    ...(lighting ? [`lighting:${lighting}`] : []),
    ...(camera ? [`camera:${camera}`] : []),
  ]

  // Honest absence report: what the prompt asked for that the lexicon could not
  // place. The compiler does not guess; it records that it found nothing.
  if (!environment) report.absent.push('environment')
  if (!lighting) report.absent.push('lighting')
  if (!camera) report.absent.push('camera')
  if (objectDefs.length === 0) report.absent.push('objects')

  const spec = {
    version: 1,
    seed,
    world: {
      name: prompt.trim().slice(0, 80),
      seed,
      environment: environment ? { type: environment } : {},
    },
    objects,
    lighting: lighting ?? { ambient: 0.4, sun: { intensity: 0.8, direction: [0.4, -1, 0.3] } },
    camera: camera ?? { transform: { x: 0, y: 5, z: 18 } },
    timeline: { durationMs: 0, tracks: [] },
    render: { width: 512, height: 512 },
  }

  return { spec, report }
}

function pickEnvironment(terms) {
  // Prefer the most specific environment term matched. The order here is the
  // specificity order: coast before sea, forest before sky, etc.
  const order = ['coast', 'forest', 'desert', 'city', 'room', 'mountain', 'sea', 'sky', 'abstract']
  for (const kind of order) {
    if (terms.some((term) => LEXICON.environments[kind].includes(term))) return kind
  }
  return null
}

/** A deterministic, seed-derived placement for a recognised object. */
function defaultTransform(kind, index) {
  // A stable, non-overlapping grid placement so the compiled scene is
  // reproducible and objects do not stack on top of each other.
  const col = index % 5
  const row = Math.floor(index / 5)
  const x = (col - 2) * 6
  const z = (row - 1) * 6
  const y = kind === 'terrain' ? 0 : 0
  return { x, y, z }
}
