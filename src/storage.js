const opened = new Promise((resolve, reject) => {
  const request = indexedDB.open('question-desk', 1);
  request.onupgradeneeded = () => {
    for (const name of ['sources', 'problems']) {
      request.result.createObjectStore(name, { keyPath: 'id' });
    }
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
  request.onblocked = () => reject(new Error('다른 탭의 문항 비서를 닫고 다시 열어 주세요.'));
});

async function transaction(names, mode, operation) {
  const db = await opened;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(names, mode);
    const result = operation(tx);
    tx.oncomplete = () => resolve(result?.result);
    tx.onabort = () => reject(tx.error || new Error('브라우저 저장에 실패했어요.'));
  });
}

export function allProblems() {
  return transaction(['problems'], 'readonly', tx => tx.objectStore('problems').getAll());
}

export function getSource(id) {
  return transaction(['sources'], 'readonly', tx => tx.objectStore('sources').get(id));
}

export function writeProblem(problem) {
  return transaction(['problems'], 'readwrite', tx => tx.objectStore('problems').put(problem));
}

export function importBatch(sources, problems) {
  return transaction(['sources', 'problems'], 'readwrite', tx => {
    for (const source of sources) tx.objectStore('sources').put(source);
    for (const problem of problems) tx.objectStore('problems').put(problem);
  });
}
