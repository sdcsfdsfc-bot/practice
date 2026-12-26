// The original upload is registered once by the owner-private site.
if (location.protocol === 'https:') {
  fetch('/api/db/questions', { cache: 'no-store' }).catch(() => {});
}
