import { allProblems, getSource, importBatch, writeProblem } from './storage.js';
import { optionLabel, readBatch } from './import.js';
import { SourceViewer } from './viewer.js';

const byId = id => document.getElementById(id);
const viewer = new SourceViewer();
const editor = byId('editor-form');
const preview = byId('problem-preview');
const dialog = byId('import-dialog');
const importForm = byId('import-form');
const fields = {
  number: byId('problem-number'), body: byId('problem-body'), answer: byId('problem-answer'),
  solution: byId('problem-solution'), reviewNotes: byId('problem-notes'),
};
let problems = [];
let active = null;
let edited = null;
let dirty = false;
let saving = false;
let previewing = false;
let section = 'review';
let selection = 0;
let toastTimer;

function node(tag, className, content) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content !== undefined) element.textContent = content;
  return element;
}

function button(text, className, action, label) {
  const control = node('button', className, text);
  control.type = 'button';
  if (label) control.setAttribute('aria-label', label);
  control.onclick = action;
  return control;
}

function toast(text) {
  clearTimeout(toastTimer);
  const message = byId('toast');
  message.textContent = text;
  message.hidden = false;
  toastTimer = setTimeout(() => { message.hidden = true; }, 4400);
}

function hasUnread(problem) {
  const text = [problem.body, problem.answer, problem.solution, ...problem.choices.map(choice => choice.text)];
  return text.some(content => /\[\[\s*확인\s*필요\s*\]\]/.test(content));
}

function statusOf(problem) {
  if (problem.status === 'saved') return ['저장됨', 'saved'];
  if (problem.reviewNotes.trim() || hasUnread(problem) || missingFigures(problem).length) return ['확인 필요', 'flagged'];
  return ['미검토', ''];
}

function renderQueue() {
  const saved = problems.filter(problem => problem.status === 'saved').length;
  byId('library-count').textContent = saved;
  byId('queue-stat').hidden = !problems.length;
  byId('empty-workspace').hidden = Boolean(problems.length);
  byId('desk').hidden = !problems.length;
  byId('progress-label').textContent = `${problems.length}문항 중 ${saved}문항 저장`;
  byId('progress-bar').max = problems.length || 1;
  byId('progress-bar').value = saved;
  byId('problem-count').textContent = problems.length;
  const list = byId('queue-list');
  const fragment = document.createDocumentFragment();
  for (const problem of problems) {
    const item = node('li');
    const control = button('', 'queue-item', () => void selectProblem(problem.id));
    control.setAttribute('aria-current', String(problem.id === active?.id));
    const caption = node('span', 'item-name');
    caption.append(node('strong', '', `${problem.number}번`), node('small', '', problem.source.file));
    const [label, kind] = statusOf(problem);
    control.append(caption, node('span', `neutral-pill ${kind}`, label));
    item.append(control);
    fragment.append(item);
  }
  list.replaceChildren(fragment);
  renderLibrary();
}

function renderLibrary() {
  const list = byId('library-results');
  const filter = byId('library-search').value.trim().toLowerCase();
  const saved = problems.filter(problem => problem.status === 'saved');
  const matching = saved.filter(problem => [problem.number, problem.body, problem.source.file].some(value => value.toLowerCase().includes(filter)));
  byId('export-button').disabled = !saved.length;
  list.replaceChildren();
  if (!matching.length) {
    list.append(node('p', 'library-empty', saved.length ? '검색 결과가 없어요.' : '아직 저장한 문항이 없어요.'));
    return;
  }
  for (const problem of matching) {
    const row = node('div', 'library-item');
    const detail = node('div');
    detail.append(node('strong', '', `${problem.number}번 · ${problem.body.replace(/\s+/g, ' ')}`), node('span', 'muted', problem.source.file));
    row.append(detail, button('다시 열기', 'button secondary small', () => {
      if (active?.id === problem.id) {
        setSection('review');
        return;
      }
      if (!mayLeave()) return;
      dirty = false;
      setSection('review');
      void selectProblem(problem.id);
    }));
    list.append(row);
  }
}

function setSection(name) {
  section = name;
  for (const key of ['review', 'library']) {
    const selected = name === key;
    const tab = byId(`${key}-tab`);
    tab.classList.toggle('active', selected);
    tab.setAttribute('aria-pressed', String(selected));
    byId(`${key}-workspace`).hidden = !selected;
  }
  if (name === 'library') renderLibrary();
  else requestAnimationFrame(() => void viewer.paint());
}

function mayLeave() {
  return !saving && (!dirty || window.confirm('저장하지 않은 수정 내용을 버리고 이동할까요?'));
}

async function selectProblem(id) {
  if (active?.id === id || !mayLeave()) return;
  const next = problems.find(problem => problem.id === id);
  if (!next) return;
  const request = ++selection;
  active = next;
  edited = structuredClone(next);
  dirty = false;
  setPreview(false);
  renderQueue();
  fillEditor();
  byId('editor-scroll').scrollTop = 0;
  if (viewer.source?.id !== next.sourceId) viewer.close();
  try {
    const source = await getSource(next.sourceId);
    if (request === selection) await viewer.open(source, next.source.pages);
  } catch (error) {
    if (request === selection) toast(error.message || '원본을 읽을 수 없어요.');
  }
}

function fillEditor() {
  for (const [key, input] of Object.entries(fields)) input.value = edited[key] ?? '';
  byId('problem-pages').value = edited.source.pages.join(', ');
  const [label, kind] = statusOf(edited);
  const badge = byId('editor-status');
  badge.className = `neutral-pill ${kind}`;
  badge.textContent = label;
  byId('save-draft').hidden = active.status === 'saved';
  renderChoices();
  renderFigures();
  renderNotice();
  updateChange();
}

function renderNotice() {
  if (!edited) return;
  const notice = byId('editor-notice');
  const warnings = [];
  if (hasUnread(edited)) warnings.push('본문, 보기 또는 해설의 [[확인 필요]] 표시를 확인해 주세요.');
  const images = missingFigures(edited);
  if (images.length) warnings.push(`원본에서 연결할 그림 · ${images.join(', ')}`);
  if (edited.reviewNotes.trim()) warnings.push(edited.reviewNotes.trim());
  notice.textContent = warnings.join(' ');
  notice.hidden = !warnings.length || !previewing;
}

function updateChange() {
  byId('change-label').textContent = dirty ? '수정 중' : (active?.status === 'saved' ? '저장됨' : '');
}

function modified() {
  dirty = true;
  renderNotice();
  updateChange();
}

function renderChoices() {
  const list = byId('choice-list');
  list.replaceChildren();
  edited.choices.forEach((choice, index) => {
    const row = node('div', 'choice-row');
    const label = node('input');
    const value = node('input');
    label.value = choice.label;
    label.setAttribute('aria-label', `${index + 1}번 보기 기호`);
    value.value = choice.text;
    value.setAttribute('aria-label', `${index + 1}번 보기 내용`);
    label.oninput = () => { choice.label = label.value; modified(); };
    value.oninput = () => { choice.text = value.value; modified(); };
    row.append(label, value, button('×', 'icon-button', () => {
      edited.choices.splice(index, 1);
      modified();
      renderChoices();
    }, `${index + 1}번 보기 삭제`));
    list.append(row);
  });
}

function usedFigureIds(problem) {
  const fields = [problem.body, problem.solution, ...problem.choices.map(choice => choice.text)];
  return [...new Set(fields.flatMap(text =>
    [...text.matchAll(/\[\[\s*(그림\s*[^\]\n]+)\s*\]\]/g)].map(match => match[1].trim())
  ))];
}

function missingFigures(problem) {
  const ids = new Set(problem.figures.filter(figure => figure.image).map(figure => figure.id));
  return usedFigureIds(problem).filter(id => !ids.has(id));
}

function renderFigures() {
  const list = byId('figure-list');
  list.replaceChildren();
  const untitled = missingFigures(edited).filter(id => !edited.figures.some(figure => figure.id === id));
  for (const figure of [...edited.figures, ...untitled.map(id => ({ id }))]) {
    const row = node('div', 'figure-row');
    if (figure.image) {
      const thumb = node('img');
      thumb.src = figure.image;
      thumb.alt = figure.id;
      row.append(thumb);
    }
    const description = figure.image ? `${figure.id} · ${figure.page}쪽` : `${figure.id} · ${figure.location || '이미지 연결 필요'}`;
    row.append(node('span', 'figure-meta', description));
    row.append(button(figure.image ? '다시 자르기' : '원본에서 자르기', 'button secondary small', () => startCrop(figure.id)));
    if (figure.image) {
      row.append(button('×', 'icon-button', () => {
        delete figure.image;
        modified();
        renderFigures();
      }, `${figure.id} 이미지 연결 해제`));
    }
    list.append(row);
  }
  if (!list.childElementCount) list.append(node('span', 'muted', '연결된 그림이 없어요.'));
}

function startCrop(id, insertMarker = false) {
  if (!edited || viewer.source?.id !== edited.sourceId) {
    toast('먼저 원본을 열어 주세요.');
    return;
  }
  const target = edited;
  if (!viewer.crop(result => {
    if (target !== edited) return;
    const figure = edited.figures.find(value => value.id === id);
    if (figure) Object.assign(figure, result);
    else edited.figures.push({ id, location: '', ...result });
    if (insertMarker) {
      edited.body = `${edited.body.trimEnd()}\n\n[[${id}]]`;
      fields.body.value = edited.body;
    }
    modified();
    renderFigures();
    if (previewing) renderPreview();
  })) toast('원본 미리보기가 준비되면 다시 시도해 주세요.');
  else {
    toast('원본에서 그림 영역을 드래그하세요.');
    byId('source-heading').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}

function renderText(value, figures) {
  const out = node('div', 'formatted');
  const pattern = /(\[\[[^\]\n]+\]\]|\$\$[\s\S]+?\$\$|(?<!\\)\$(?!\$)(?:\\.|[^$\\\n])+?\$|\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\])/g;
  for (const [index, part] of value.split(pattern).entries()) {
    if (index % 2 === 0) {
      out.append(document.createTextNode(part));
    } else if (part.startsWith('[[')) {
      const label = part.slice(2, -2).trim();
      const figure = figures.find(item => item.id === label);
      if (figure?.image) {
        const image = node('img');
        image.src = figure.image;
        image.alt = label;
        out.append(image);
      } else out.append(node('span', 'flag-text', part));
    } else {
      const block = part.startsWith('$$') || part.startsWith('\\[');
      const delimiter = part.startsWith('$') && !block ? 1 : 2;
      const math = node(block ? 'div' : 'span');
      const tex = part.slice(delimiter, -delimiter);
      try {
        window.temml.render(tex, math, { displayMode: block, throwOnError: true, trust: false });
      } catch {
        math.textContent = part;
        math.className = 'flag-text';
        math.title = '수식 미리보기를 표시할 수 없어요.';
      }
      out.append(math);
    }
  }
  return out;
}

function renderPreview() {
  if (!edited) return;
  preview.replaceChildren(node('h3', '', `${edited.number || '–'}번`), renderText(edited.body, edited.figures));
  if (edited.choices.length) {
    const list = node('div');
    for (const choice of edited.choices) {
      const row = node('div', 'preview-choice');
      row.append(node('span', '', choice.label), renderText(choice.text, edited.figures));
      list.append(row);
    }
    preview.append(list);
  }
  for (const [key, label] of [['answer', '정답'], ['solution', '해설']]) {
    if (!edited[key]) continue;
    const field = node('section');
    field.append(node('h3', '', label), renderText(edited[key], edited.figures));
    preview.append(field);
  }
}

function setPreview(show) {
  previewing = show;
  byId('preview-button').setAttribute('aria-pressed', String(show));
  byId('preview-button').textContent = show ? '편집으로 돌아가기' : '미리보기';
  editor.hidden = show;
  preview.hidden = !show;
  if (show) renderPreview();
  renderNotice();
}

function parsedPages() {
  const value = byId('problem-pages').value.trim();
  if (!/^\d+(?:\s*,\s*\d+)*$/.test(value)) return null;
  const pages = [...new Set(value.split(',').map(Number))];
  return pages.every(page => Number.isSafeInteger(page) && page > 0 && (!viewer.pdf || page <= viewer.pdf.numPages) && (!viewer.image || page === 1)) ? pages : null;
}

async function save(status) {
  if (!edited || saving) return;
  const pages = parsedPages();
  if (!pages) {
    toast('원본 범위 안의 페이지 번호를 쉼표로 구분해 입력해 주세요.');
    setPreview(false);
    byId('problem-pages').focus();
    return;
  }
  if (!edited.body.trim() || !edited.number.trim()) {
    toast('문항 번호와 문제 본문을 입력해 주세요.');
    return;
  }
  if (status === 'saved' && (hasUnread(edited) || missingFigures(edited).length > 0)) {
    setPreview(true);
    toast('확인 필요 표시를 수정하고 본문의 그림을 연결한 뒤 저장해 주세요.');
    return;
  }
  const current = {
    ...structuredClone(edited), status, updatedAt: Date.now(),
    number: edited.number.trim(), source: { ...edited.source, pages },
  };
  const controls = [byId('save-problem'), byId('save-draft')];
  saving = true;
  controls.forEach(control => { control.disabled = true; });
  const snapshot = JSON.stringify(edited);
  try {
    await writeProblem(current);
    problems = problems.map(problem => problem.id === current.id ? current : problem);
    active = current;
    dirty = JSON.stringify(edited) !== snapshot;
    if (!dirty) {
      edited = structuredClone(current);
      fillEditor();
      if (previewing) renderPreview();
    } else updateChange();
    renderQueue();
    const following = problems.find(problem => problem.createdAt > current.createdAt && problem.status === 'draft');
    toast(status === 'saved' ? (following && !dirty ? '문항을 저장했어요. 다음 문항을 열어요.' : '보관함에 문항을 저장했어요.') : '임시 저장했어요.');
    saving = false;
    if (status === 'saved' && following && !dirty) void selectProblem(following.id);
  } catch (error) {
    toast(error.name === 'QuotaExceededError' ? '브라우저 저장 공간이 부족해요.' : (error.message || '문항을 저장하지 못했어요.'));
  } finally {
    saving = false;
    controls.forEach(control => { control.disabled = false; });
  }
}

function openImport() {
  if (!dialog.open) {
    byId('import-error').hidden = true;
    dialog.showModal();
  }
}

function closeImport() {
  if (!byId('import-submit').disabled) dialog.close();
}

function importError(text) {
  const warning = byId('import-error');
  warning.textContent = text;
  warning.hidden = !text;
}

async function addBatch(raw, sources) {
  const data = readBatch(raw, sources);
  await importBatch(data.sources, data.problems);
  problems = [...problems, ...data.problems];
  dirty = false;
  setSection('review');
  await selectProblem(data.problems[0].id);
  toast(`${data.problems.length}개 문항을 가져왔어요.`);
}

async function onImport(event) {
  event.preventDefault();
  if (!mayLeave()) return;
  const submit = byId('import-submit');
  const pasted = byId('json-text').value;
  const file = byId('json-file').files[0];
  const sources = [...byId('source-files').files];
  if (!pasted.trim() && !file) {
    importError('문항 JSON 파일을 선택하거나 내용을 붙여 넣어 주세요.');
    return;
  }
  submit.disabled = true;
  importError('');
  try {
    await addBatch(pasted.trim() ? pasted : await file.text(), sources);
    importForm.reset();
    dialog.close();
  } catch (error) {
    importError(error.name === 'QuotaExceededError' ? '브라우저 저장 공간이 부족해요. 더 작은 파일로 다시 시도해 주세요.' : error.message);
  } finally {
    submit.disabled = false;
  }
}

function exportSaved() {
  const selected = problems.filter(problem => problem.status === 'saved');
  if (!selected.length) return;
  const data = {
    version: 1,
    problems: selected.map(problem => ({
      source: problem.source, number: problem.number, body: problem.body, choices: problem.choices,
      answer: problem.answer || null, solution: problem.solution || null, figures: problem.figures,
      review_notes: problem.reviewNotes ? problem.reviewNotes.split('\n') : [],
    })),
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' }));
  const link = node('a');
  link.href = url;
  link.download = 'saved-problems.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}

async function openSample() {
  const control = byId('sample-button');
  control.disabled = true;
  try {
    const canvas = node('canvas');
    canvas.width = 980;
    canvas.height = 1130;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#173b30';
    ctx.font = '700 46px sans-serif';
    ctx.fillText('이차함수 연습', 77, 135);
    ctx.fillStyle = '#62746c';
    ctx.font = '24px sans-serif';
    ctx.fillText('원본 대조용 예시', 78, 185);
    ctx.strokeStyle = '#98b6a6';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(78, 220);
    ctx.lineTo(900, 220);
    ctx.stroke();
    const rows = [
      ['1', '함수 f(x) = x² − 4x + 3의 최솟값을 구하시오.', '정답  −1'],
      ['2', '함수 y = (x − 2)² + 1의 꼭짓점을 고르시오.', '① (0, 1)   ② (2, 1)   ③ (2, 0)'],
      ['3', '방정식 x² − 9 = 0의 모든 해를 구하시오.', '정답  x = −3 또는 x = 3'],
    ];
    rows.forEach(([number, text, answer], index) => {
      const top = 303 + index * 242;
      ctx.fillStyle = '#12664f';
      ctx.font = '700 32px sans-serif';
      ctx.fillText(number, 78, top);
      ctx.fillStyle = '#152a2b';
      ctx.font = '32px sans-serif';
      ctx.fillText(text, 136, top, 760);
      ctx.font = '27px sans-serif';
      ctx.fillText(answer, 136, top + 66, 760);
    });
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('예시 이미지를 만들 수 없어요.');
    const name = '예시_이차함수.png';
    const source = { file: name, pages: [1] };
    const sample = { version: 1, problems: [
      { source, number: '1', body: '함수 $f(x)=x^2-4x+[[확인 필요]]$의 최솟값을 구하시오.', choices: [], answer: '$-1$', solution: null, figures: [], review_notes: ['원본 1번의 상수항을 확인하세요.'] },
      { source, number: '2', body: '함수 $y=(x-2)^2+1$의 꼭짓점을 고르시오.', choices: [{ label: '①', text: '$(0,1)$' }, { label: '②', text: '$(2,1)$' }, { label: '③', text: '$(2,0)$' }], answer: null, solution: null, figures: [], review_notes: [] },
      { source, number: '3', body: '방정식 $x^2-9=0$의 모든 해를 구하시오.', choices: [], answer: '$x=-3$ 또는 $x=3$', solution: null, figures: [], review_notes: [] },
    ] };
    await addBatch(JSON.stringify(sample), [new File([blob], name, { type: 'image/png' })]);
  } catch (error) {
    toast(error.message || '예시를 열지 못했어요.');
  } finally {
    control.disabled = false;
  }
}

byId('review-tab').onclick = () => setSection('review');
byId('library-tab').onclick = () => setSection('library');
byId('import-button').onclick = openImport;
byId('empty-import').onclick = openImport;
byId('import-close').onclick = closeImport;
byId('import-cancel').onclick = closeImport;
byId('sample-button').onclick = () => void openSample();
byId('export-button').onclick = exportSaved;
byId('library-search').oninput = renderLibrary;
byId('preview-button').onclick = () => setPreview(!previewing);
byId('add-choice').onclick = () => {
  edited.choices.push({ label: optionLabel(edited.choices.length), text: '' });
  modified();
  renderChoices();
  byId('choice-list').lastElementChild.querySelectorAll('input')[1].focus();
};
byId('add-figure').onclick = () => {
  const used = new Set([...edited.figures.map(figure => figure.id), ...usedFigureIds(edited)]);
  let next = 1;
  while (used.has(`그림${next}`)) next++;
  startCrop(`그림${next}`, true);
};
byId('save-draft').onclick = () => void save('draft');
byId('save-problem').onclick = () => void save('saved');
byId('problem-pages').oninput = () => {
  if (!edited) return;
  const pages = parsedPages();
  if (pages) {
    edited.source.pages = pages;
    if (viewer.source?.id === edited.sourceId) viewer.setPages(pages);
  }
  modified();
};
for (const [key, input] of Object.entries(fields)) {
  input.oninput = () => {
    edited[key] = input.value;
    modified();
    if (key === 'body' || key === 'solution') renderFigures();
  };
}
editor.addEventListener('submit', event => event.preventDefault());
importForm.addEventListener('submit', event => void onImport(event));
dialog.addEventListener('cancel', event => { if (byId('import-submit').disabled) event.preventDefault(); });
window.addEventListener('beforeunload', event => {
  if (dirty || saving) {
    event.preventDefault();
    event.returnValue = '';
  }
});

try {
  problems = (await allProblems()).sort((a, b) => a.createdAt - b.createdAt);
  renderQueue();
  const first = problems.find(problem => problem.status === 'draft') || problems[0];
  if (first && section === 'review') await selectProblem(first.id);
} catch (error) {
  toast(error.message || '이 브라우저의 저장 공간을 열지 못했어요.');
}
