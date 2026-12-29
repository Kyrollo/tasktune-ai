// ES-8 Tenant-Scoped Hybrid RAG Engine (EN + AR, zero paid external embedding dependency).
// Adds safe Arabic normalization, conservative light morphological stemming, and BM25-style
// lexical scoring alongside the 384-d deterministic feature-hash vector score.
// NOTE: This is NOT equivalent to a trained multilingual semantic embedding model.

export const EMBEDDING_DIM = 384;

const ARABIC_RE = /[\u0600-\u06FF]/;

const STOPWORDS_EN = new Set([
  "the", "and", "for", "that", "this", "with", "from", "into", "over", "after",
  "before", "about", "what", "which", "when", "where", "how", "are", "was", "were",
  "have", "has", "had", "not", "but", "can", "will", "would", "should", "could",
  "your", "our", "their", "its", "all", "any", "best", "get", "use", "using",
]);

const STOPWORDS_AR = new Set([
  "في", "من", "الي", "علي", "عن", "مع", "هذا", "هذه", "التي", "الذي",
  "كان", "كانت", "هو", "هي", "هم", "قد", "تم", "ان", "او", "بين",
  "كل", "بعد", "قبل", "عند", "غير", "ذلك", "تلك", "كما", "حتي", "لكن",
  "ما", "هل", "كيف", "لماذا", "اين", "متي", "يتم", "وفق", "طريق", "افضل",
]);

function normalizeArabicText(input) {
  return input
    // Strip diacritics (tashkeel), superscript alef, and tatweel
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    // Alef variants -> bare alef
    .replace(/[أإآٱ]/g, "ا")
    // Alef maqsura -> yaa
    .replace(/ى/g, "ي")
    // Taa marbuta -> haa (consistent across normalized forms)
    .replace(/ة/g, "ه");
}

function lightStemArabic(token) {
  let t = token;
  if (t.length <= 3) return t;
  // Conservative prefix stripping (keep stem >= 3 chars)
  const prefixes = ["وال", "بال", "كال", "فال", "لل", "ال"];
  for (const p of prefixes) {
    if (t.startsWith(p) && t.length - p.length >= 3) {
      t = t.slice(p.length);
      break;
    }
  }
  // Conservative suffix stripping for common plural/possessive/feminine endings
  const suffixes = ["ون", "ين", "ات", "ان", "يه", "ها", "هم", "كم", "نا", "ه"];
  for (const s of suffixes) {
    if (t.endsWith(s) && t.length - s.length >= 3) {
      t = t.slice(0, -s.length);
      break;
    }
  }
  return t;
}

export function tokenizeMultilingual(text) {
  if (typeof text !== "string") return [];
  const normalized = normalizeArabicText(text.toLowerCase())
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  if (!normalized) return [];
  const rawTokens = normalized.split(/\s+/).filter((t) => t.length >= 2);
  const out = [];
  for (const tok of rawTokens) {
    if (ARABIC_RE.test(tok)) {
      if (STOPWORDS_AR.has(tok)) continue;
      const stemmed = lightStemArabic(tok);
      if (stemmed.length >= 2 && !STOPWORDS_AR.has(stemmed)) out.push(stemmed);
    } else if (!STOPWORDS_EN.has(tok)) {
      out.push(tok);
    }
  }
  return out;
}

function fnv1a32(str, seed = 2166136261) {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export function embedText384(text) {
  const vec = new Float32Array(EMBEDDING_DIM);
  const tokens = tokenizeMultilingual(text);
  if (tokens.length === 0) return vec;
  for (const tok of tokens) {
    const idx = fnv1a32(tok) % EMBEDDING_DIM;
    const sign = (fnv1a32(tok, 0x9e3779b9) & 1) === 0 ? 1 : -1;
    vec[idx] += sign;
    if (tok.length >= 3) {
      for (let i = 0; i <= tok.length - 3; i++) {
        const tri = tok.slice(i, i + 3);
        const ti = fnv1a32(tri, 0x85ebca6b) % EMBEDDING_DIM;
        vec[ti] += 0.20 * ((fnv1a32(tri, 0xc2b2ae35) & 1) === 0 ? 1 : -1);
      }
    }
  }
  let norm = 0;
  for (let i = 0; i < EMBEDDING_DIM; i++) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm);
  if (norm > 0) {
    for (let i = 0; i < EMBEDDING_DIM; i++) vec[i] /= norm;
  }
  return vec;
}

export function cosineSimilarity(a, b) {
  let dot = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) dot += a[i] * b[i];
  return dot;
}

export function chunkDocument(text, { chunkSize = 400, overlap = 60 } = {}) {
  if (typeof text !== "string") return [];
  const trimmed = text.trim();
  if (!trimmed) return [];
  const chunks = [];
  let start = 0;
  while (start < trimmed.length) {
    const end = Math.min(trimmed.length, start + chunkSize);
    const slice = trimmed.slice(start, end).trim();
    if (slice) chunks.push(slice);
    if (end >= trimmed.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return chunks;
}

export function detectLanguage(text) {
  const hasAr = ARABIC_RE.test(text);
  const hasEn = /[A-Za-z]/.test(text);
  if (hasAr && hasEn) return "mixed";
  if (hasAr) return "ar";
  return "en";
}

function computeBm25Normalized(qTerms, docTerms, docFreq, totalDocs, avgDocLen) {
  if (qTerms.length === 0 || docTerms.length === 0 || totalDocs === 0) return 0;
  const k1 = 1.2;
  const b = 0.75;
  const tfMap = new Map();
  for (const t of docTerms) tfMap.set(t, (tfMap.get(t) || 0) + 1);

  let raw = 0;
  let maxPossible = 0;
  const uniqQ = new Set(qTerms);
  for (const term of uniqQ) {
    const df = docFreq.get(term) || 0;
    if (df === 0) continue;
    const idf = Math.log(1 + (totalDocs - df + 0.5) / (df + 0.5));
    maxPossible += idf * (k1 + 1);
    const tf = tfMap.get(term) || 0;
    if (tf > 0) {
      const denom = tf + k1 * (1 - b + b * (docTerms.length / Math.max(1, avgDocLen)));
      raw += idf * ((tf * (k1 + 1)) / denom);
    }
  }
  if (maxPossible <= 0) return 0;
  return Math.min(1, raw / maxPossible);
}

export function rankChunksHybrid({ query, chunks, tenantCompanyId, topK = 5 }) {
  const qVec = embedText384(query);
  const qTokens = tokenizeMultilingual(query);
  if (qTokens.length === 0) return [];

  // Hard defense-in-depth tenant assertion BEFORE building corpus stats or scoring
  const tenantChunks = chunks.filter((ch) => Number(ch.company_id) === Number(tenantCompanyId));
  if (tenantChunks.length === 0) return [];

  const tokenizedDocs = tenantChunks.map((ch) => tokenizeMultilingual(ch.content));
  const docFreq = new Map();
  let totalLen = 0;
  for (const toks of tokenizedDocs) {
    totalLen += toks.length;
    for (const t of new Set(toks)) docFreq.set(t, (docFreq.get(t) || 0) + 1);
  }
  const avgDocLen = totalLen / Math.max(1, tokenizedDocs.length);

  const scored = [];
  const uniqQ = new Set(qTokens);
  // Adaptive relevance gating (V3.1):
  //  - Multi-term queries (>= 3 content terms) normally require >= 2 matched terms.
  //  - Sparse 1-term match is permitted ONLY when the matched content term is rare/distinctive
  //    (df === 1 across tenant corpus AND length >= 5 chars) with strong BM25 evidence,
  //    so generic polysemous words (e.g. "نتائج") and trigram collisions stay blocked.
  const minMatchedTerms = uniqQ.size >= 3 ? 2 : 1;

  for (let i = 0; i < tenantChunks.length; i++) {
    const ch = tenantChunks[i];
    const cTokens = tokenizedDocs[i];
    const docTermSet = new Set(cTokens);
    const matched = [];
    for (const qt of uniqQ) {
      if (docTermSet.has(qt)) matched.push(qt);
    }
    const matchedTerms = matched.length;
    const cVec = embedText384(ch.content);
    const vecScore = Math.max(0, cosineSimilarity(qVec, cVec));
    const bm25Score = computeBm25Normalized(qTokens, cTokens, docFreq, tenantChunks.length, avgDocLen);
    const score = Number((0.55 * vecScore + 0.45 * bm25Score).toFixed(4));

    const lexicalPass = matchedTerms >= minMatchedTerms && bm25Score > 0;
    const rareSparseTermPass =
      uniqQ.size >= 3 &&
      matchedTerms === 1 &&
      (docFreq.get(matched[0]) || 0) === 1 &&
      matched[0].length >= 5 &&
      bm25Score >= 0.28 &&
      score >= 0.16;
    const strongVectorFallback = matchedTerms === 0 && vecScore >= 0.45;

    if (score >= 0.14 && (lexicalPass || rareSparseTermPass || strongVectorFallback)) {
      scored.push({
        chunkId: ch.id,
        collectionId: ch.collection_id,
        sourceTitle: ch.source_title,
        language: ch.language,
        score,
        _rareSparse: !lexicalPass && rareSparseTermPass,
        snippet: ch.content.slice(0, 240),
      });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  // Ambiguity guard for rare sparse hits: require clear margin if a competing hit exists
  const filtered = scored.filter((item, idx) => {
    if (!item._rareSparse) return true;
    if (idx > 0) return false;
    const next = scored[1];
    return !next || item.score - next.score >= 0.05;
  });
  return filtered
    .slice(0, Math.max(1, Math.min(Number(topK) || 5, 20)))
    .map(({ _rareSparse, ...clean }) => clean);
}
