const BASENAME = /[/\\]/;
const fileKey = name => name.split(BASENAME).at(-1).normalize('NFC').toLowerCase();
const isRecord = value => value && typeof value === 'object' && !Array.isArray(value);
const asText = value => typeof value === 'string' ? value : null;

export function sourceKind(file) {
  if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') return 'pdf';
  if (/\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(file.name) || /^image\/(jpeg|png|webp|gif|bmp|avif)$/.test(file.type)) return 'image';
  return null;
}

export function readBatch(raw, files) {
  const cleaned = raw.trim().replace(/^\uFEFF/, '');
  const fenced = cleaned.match(/^```(?:json)?\s*\n([\s\S]*?)\n```\s*$/i);
  let batch;
  try {
    batch = JSON.parse(fenced?.[1] ?? cleaned);
  } catch {
    throw new Error('JSON을 읽을 수 없어요. 중괄호, 따옴표와 수식의 역슬래시를 확인해 주세요.');
  }
  if (batch?.version !== 1 || !Array.isArray(batch.problems) || !batch.problems.length) {
    throw new Error('version이 1이고 problems에 문항이 들어 있는 JSON을 올려 주세요.');
  }

  const available = new Map();
  for (const file of files) {
    const kind = sourceKind(file);
    const key = fileKey(file.name);
    if (!kind) throw new Error(`${file.name}은 지원하는 PDF 또는 사진 파일이 아니에요.`);
    if (available.has(key)) throw new Error(`이름이 같은 원본이 두 개 있어요: ${file.name}`);
    available.set(key, { id: crypto.randomUUID(), name: file.name, kind, blob: file });
  }
  const sources = new Map();
  const timestamp = Date.now();
  const problems = batch.problems.map((item, index) => {
    const label = `JSON의 ${index + 1}번째 문항`;
    if (!isRecord(item) || !asText(item.body)?.trim()) {
      throw new Error(`${label}에 본문(body)이 필요해요.`);
    }
    const filename = asText(item.source?.file);
    if (!filename?.trim()) throw new Error(`${label}에 원본 파일 이름(source.file)이 필요해요.`);
    const source = available.get(fileKey(filename));
    if (!source) throw new Error(`원본 파일을 함께 올려 주세요: ${filename}`);
    const pages = item.source.pages;
    if (!Array.isArray(pages) || !pages.length || !pages.every(page => Number.isSafeInteger(page) && page > 0)) {
      throw new Error(`${label}의 원본 페이지에는 1 이상의 정수를 넣어 주세요.`);
    }
    if (source.kind === 'image' && pages.some(page => page !== 1)) {
      throw new Error(`${filename}은 사진이에요. 이 파일의 원본 페이지는 [1]로 지정해 주세요.`);
    }
    const choices = optionalList(item.choices, label, 'choices').map((option, optionIndex) => {
      if (typeof option === 'string') return { label: optionLabel(optionIndex), text: option };
      if (!isRecord(option) || typeof option.text !== 'string') throw new Error(`${label}의 보기 ${optionIndex + 1}번을 읽을 수 없어요.`);
      return { label: asText(option.label) || optionLabel(optionIndex), text: option.text };
    });
    const figures = optionalList(item.figures, label, 'figures').map((figure, figureIndex) => {
      const fallback = `그림${figureIndex + 1}`;
      if (typeof figure === 'string') return { id: fallback, location: figure, page: pages[0] };
      if (!isRecord(figure)) throw new Error(`${label}의 그림 ${figureIndex + 1}번 정보가 올바르지 않아요.`);
      const figureName = asText(figure.id) || asText(figure.name) || asText(figure.label) || fallback;
      return {
        id: figureName.replace(/^\[\[|\]\]$/g, ''),
        location: asText(figure.location) || '',
        page: Number.isSafeInteger(figure.page) && figure.page > 0 ? figure.page : pages[0],
        image: typeof figure.image === 'string' && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(figure.image) ? figure.image : undefined,
      };
    });
    const reviewNotes = optionalList(item.review_notes, label, 'review_notes').map(note => {
      if (typeof note === 'string') return note;
      if (isRecord(note)) return [note.page ? `${note.page}쪽` : '', note.note || note.message || note.location || ''].filter(Boolean).join(' · ') || JSON.stringify(note);
      throw new Error(`${label}의 검토 메모는 문자열로 적어 주세요.`);
    });
    for (const field of ['answer', 'solution']) {
      if (item[field] != null && typeof item[field] !== 'string') throw new Error(`${label}의 ${field} 값은 문자열 또는 null이어야 해요.`);
    }
    sources.set(source.id, source);
    return {
      id: crypto.randomUUID(), sourceId: source.id, source: { file: source.name, pages: [...new Set(pages)] },
      number: asText(item.number) || (Number.isFinite(item.number) ? String(item.number) : String(index + 1)),
      body: item.body, choices, answer: asText(item.answer) ?? '', solution: asText(item.solution) ?? '',
      figures, reviewNotes: reviewNotes.join('\n'), status: 'draft', createdAt: timestamp + index,
    };
  });
  return { problems, sources: [...sources.values()] };
}

function optionalList(value, label, key) {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new Error(`${label}의 ${key} 값은 배열이어야 해요.`);
  return value;
}

export function optionLabel(index) {
  return '①②③④⑤⑥⑦⑧⑨⑩'[index] ?? String(index + 1);
}
