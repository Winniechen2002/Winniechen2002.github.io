(() => {
  'use strict';

  const byId = id => document.getElementById(id);
  const dialog = byId('light');
  const photos = [...document.querySelectorAll('.chapter .photo')];
  const videos = [...document.querySelectorAll('video')];
  const toc = byId('toc');
  const entries = [...toc.querySelectorAll('nav a')];
  const chapters = entries.map(a => byId(a.hash.slice(1)));
  const language = document.querySelector('.language-switch');
  const active = byId('active');
  const story = byId('read');
  const issue = active.textContent;
  let index = 0;
  let current = -2;
  let previousWidth = innerWidth;
  let atCommentHeading = false;

  function showPhoto(i) {
    index = (i + photos.length) % photos.length;
    const photo = photos[index];
    const source = photo.querySelector('img');
    byId('big').alt = source.alt;
    byId('big').src = source.currentSrc || source.src;
    byId('where').textContent = photo.dataset.title;
    byId('num').textContent = (index + 1) + ' / ' + photos.length;
    if (!dialog.open) {
      videos.forEach(v => v.pause());
      dialog.showModal();
    }
  }
  photos.forEach((photo, i) => photo.addEventListener('click', () => showPhoto(i)));
  const cover = document.querySelector('.hero .photo');
  const coverIndex = photos.findIndex(p => p.querySelector('img').src === cover.querySelector('img').src);
  cover.addEventListener('click', () => showPhoto(Math.max(coverIndex, 0)));
  byId('close').addEventListener('click', () => dialog.close());
  byId('big').addEventListener('click', () => dialog.close());
  byId('prev').addEventListener('click', () => showPhoto(index - 1));
  byId('next').addEventListener('click', () => showPhoto(index + 1));
  dialog.addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      showPhoto(index + (e.key === 'ArrowRight' ? 1 : -1));
    }
  });

  let start;
  dialog.addEventListener('touchstart', e => {
    start = e.touches.length === 1 ? e.touches[0] : null;
  }, {passive:true});
  dialog.addEventListener('touchend', e => {
    if (!start || e.touches.length) return;
    const dx = e.changedTouches[0].clientX - start.clientX;
    const dy = e.changedTouches[0].clientY - start.clientY;
    if (Math.abs(dx) > 65 && Math.abs(dy) < Math.abs(dx) * .7) {
      showPhoto(index + (dx < 0 ? 1 : -1));
    }
    start = null;
  }, {passive:true});
  videos.forEach(v => v.addEventListener('play', () => {
    videos.forEach(other => { if (v !== other) other.pause(); });
  }));

  function updateReadingPosition() {
    // Keep the composer in view when rotation or a panel resize reflows the story.
    if (previousWidth !== innerWidth) {
      previousWidth = innerWidth;
      const here = chapters[current];
      if (atCommentHeading && here?.id === 'comments' && !document.activeElement?.closest('form')) {
        here.scrollIntoView({block:'start', behavior:'instant'});
      }
    }
    // The length of the conversation should never change reading progress.
    const full = story.getBoundingClientRect().bottom + window.scrollY - window.innerHeight;
    const fraction = full > 0 ? Math.max(0, Math.min(1, window.scrollY / full)) : 0;
    byId('progress').style.transform = 'scaleX(' + fraction + ')';
    const atBottom = document.documentElement.scrollHeight - innerHeight - window.scrollY < 3;
    let n = -1;
    chapters.forEach((chapter, i) => {
      if (!chapter || chapter.hidden) return;
      const top = chapter.getBoundingClientRect().top;
      if (top <= Math.max(innerHeight * .32, 90) || (chapter.id === 'comments' && atBottom)) n = i;
    });
    atCommentHeading = chapters[n]?.id === 'comments' && chapters[n].getBoundingClientRect().top >= 0;
    if (n === current) return;
    current = n;
    if (language) language.hash = n < 0 ? '' : entries[n].hash;
    active.textContent = n < 0 ? issue : entries[n].querySelector('i').textContent + '　' + entries[n].querySelector('span').textContent;
    entries.forEach((entry, i) => {
      if (i === n) entry.setAttribute('aria-current', 'location');
      else entry.removeAttribute('aria-current');
    });
  }
  for (const event of ['load', 'scroll', 'resize', 'hashchange', 'pageshow']) {
    addEventListener(event, updateReadingPosition, {passive:true});
  }
  updateReadingPosition();
  document.addEventListener('click', e => {
    if (!toc.contains(e.target) || e.target.closest('#toc nav a')) toc.open = false;
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && toc.open) {
      toc.open = false;
      toc.querySelector('summary').focus();
    }
  });
})();
