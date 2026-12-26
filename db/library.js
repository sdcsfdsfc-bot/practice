const get = id => document.getElementById(id);
const list = get('list');
const preview = get('preview');
const summary = get('summary');
const search = get('filter');
let questions = [];
let current = null;

function element(tag, text, style) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (style) node.className = style;
  return node;
}

function displayed(text) {
  const content = element('div', null, 'db-content');
  const tokens = text.split(/(\$\$[\s\S]+?\$\$|(?<!\\)\$(?!\$)(?:\\.|[^$\n\\])+?\$)/g);
  tokens.forEach((token, index) => {
    if (index % 2 === 0) {
      content.append(document.createTextNode(token));
      return;
    }
    const block = token.startsWith('$$');
    const space = block ? 2 : 1;
    const formula = element(block ? 'div' : 'span', null, block ? 'block-equation' : '');
    try {
      window.temml.render(token.slice(space, -space), formula, { displayMode: block, throwOnError: true, trust: false });
    } catch {
      formula.textContent = token;
    }
    content.append(formula);
  });
  return content;
}

function select(question) {
  current = question.id;
  drawList();
  const heading = element('div', null, 'db-heading');
  const title = element('h2', [question.number + '번', question.title].join(' · '));
  const pages = question.page === question.lastPage ? question.page + '쪽' : question.page + '–' + question.lastPage + '쪽';
  const original = element('a', '원본 PDF ↗', 'button secondary small');
  original.href = '/api/db/sources/' + encodeURIComponent(question.sourceId) + '#page=' + question.page;
  original.target = '_blank';
  original.rel = 'noopener noreferrer';
  heading.append(title, original);
  const provenance = element('p', question.sourceName + ' · ' + pages, 'source-info');
  preview.replaceChildren(heading, displayed(question.body), provenance);
  if (question.solution) {
    const solution = element('details', null, 'source-info');
    solution.append(element('summary', '정답 보기'), displayed(question.solution));
    preview.append(solution);
  }
}

function drawList() {
  const query = search.value.trim().toLowerCase();
  const visible = questions.filter(q => !query || [q.title, q.body, String(q.number), q.sourceName].some(value => value.toLowerCase().includes(query)));
  list.replaceChildren();
  for (const question of visible) {
    const row = element('li');
    const control = element('button', null, 'button quiet');
    control.type = 'button';
    control.setAttribute('aria-current', String(question.id === current));
    control.append(element('span', String(question.number).padStart(2, '0'), 'db-number'), element('span', question.title));
    control.onclick = () => {
      select(question);
      preview.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    };
    row.append(control);
    list.append(row);
  }
  if (!visible.length) list.append(element('li', query ? '검색 결과가 없어요.' : '저장된 문항이 없어요.', 'muted'));
}

try {
  let offset = 0;
  do {
    const response = await fetch('/api/db/questions?offset=' + offset, { cache: 'no-store' });
    if (!response.ok) throw Error('문항 DB를 불러오지 못했어요.');
    const payload = await response.json();
    questions.push(...payload.problems);
    offset = payload.nextOffset;
  } while (offset != null);
  summary.textContent = questions.length + '개 문항 저장됨';
  search.oninput = drawList;
  if (questions.length) select(questions[0]);
  else {
    drawList();
    preview.replaceChildren(element('p', '아직 등록된 문항이 없어요.', 'muted'));
  }
} catch {
  summary.textContent = '문항 DB를 불러오지 못했어요.';
  preview.replaceChildren(element('p', '페이지를 새로고침하거나 다시 로그인해 주세요.', 'muted'));
}
