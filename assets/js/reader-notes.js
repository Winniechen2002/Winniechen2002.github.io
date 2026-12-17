(() => {
  'use strict';
  const one = (sel, root = document) => root.querySelector(sel);
  const all = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const byId = id => document.getElementById(id);
  const script = byId('notes-client');
  if (!script || !byId('reader-actions') || !byId('comments')) return;

  const en = document.documentElement.lang === 'en';
  const lang = en ? 'en' : 'zh';
  const tr = (zh, english) => en ? english : zh;
  const locale = tr('zh-CN', 'en-AU');
  const format = new Intl.NumberFormat(locale);
  const dates = new Intl.DateTimeFormat(locale, {year:'numeric', month:'short', day:'numeric', hour:'2-digit', minute:'2-digit'});
  const heart = byId('heart');
  const picker = byId('quote-action');
  const panel = byId('passage');
  const discussion = byId('comments');
  const alternate = one('link[rel=alternate][hreflang="' + tr('en', 'zh-CN') + '"]');
  const storage = 'sydney-reader-v1:';
  const memory = new Map();
  let offlineStorage = false;
  function get(name) {
    try { return localStorage.getItem(storage + name) || memory.get(name); }
    catch { offlineStorage = true; return memory.get(name); }
  }
  function save(name, value) {
    memory.set(name, value);
    try { localStorage.setItem(storage + name, value); } catch { offlineStorage = true; }
  }
  function random(bytes) {
    return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), n => n.toString(16).padStart(2,'0')).join('');
  }
  // A revocation key is created only on interaction. The short-lived visit is unrelated.
  function credential(create) {
    let key = get('key');
    if (/^[a-f0-9]{64}$/.test(key || '')) return key;
    if (!create) return undefined;
    key = random(32);
    save('key', key);
    return key;
  }
  function visit() {
    const [id, expiry] = (get('visit') || '').split('.');
    const now = Date.now();
    if (/^[a-f0-9]{32}$/.test(id) && Number(expiry) > now && Number(expiry) <= now + 1800000) return id;
    const value = random(16);
    save('visit', value + '.' + (now + 1800000));
    return value;
  }
  function node(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  }
  function button(cls, text, click) {
    const el = node('button', cls, text);
    el.type = 'button';
    el.addEventListener('click', click);
    return el;
  }
  let toastTimer;
  function toast(message) {
    const box = one('.reader-toast');
    box.textContent = message;
    box.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { box.hidden = true; }, 3800);
  }
  const offline = tr('留言服务暂时无法连接。','Could not reach the discussion.');
  function errorMessage(err) {
    if (err.message === 'slow_down') return tr('稍等几秒再试，留言还在。','Please wait a moment before trying again.');
    if (err.message === 'not_yours') return tr('只能撤回本浏览器发表的留言。','Only comments posted from this browser can be removed.');
    if (err.message === 'invalid') return tr('请检查昵称和留言内容，最多可写 20 行。','Check your nickname and message. Up to 20 lines are allowed.');
    return offline + tr('请重试。',' Please try again.');
  }
  async function api(action, fields = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(script.dataset.endpoint, {
        method: 'POST', mode: 'cors', credentials: 'omit', cache:'no-store', referrerPolicy: 'no-referrer',
        headers: {'Content-Type': 'text/plain;charset=UTF-8'},
        body: JSON.stringify({action, key:credential(action !== 'list'), ...fields}), signal:controller.signal
      });
      const data = await response.json();
      if (!response.ok || !Number.isSafeInteger(data.likes)) throw new Error(data.error || 'offline');
      return data;
    } finally { clearTimeout(timeout); }
  }

  // Paragraph identities are local to a section and independent of images.
  // Text offsets are UTF-16, the same units used by DOM Range.
  function indexText(doc) {
    const entries = [], lookup = new Map(), counts = new Map();
    let text = '';
    for (const el of all('#read p, #read figcaption',doc)) {
      const section = el.closest('section[id], article[id]');
      if (!section) continue;
      const prefix = section.id + (el.tagName === 'P' ? '-p' : '-f');
      const number = (counts.get(prefix) || 0) + 1;
      counts.set(prefix, number);
      const key = prefix + number;
      const start = text.length, value = el.textContent;
      const info = {key, el, start, end:start + value.length, value};
      entries.push(info);
      lookup.set(key, info);
      text += value + '\n';
    }
    return {entries,lookup,text};
  }
  const book = indexText(document);
  const books = new Map([[lang,book]]);
  let gettingOther = false;
  // Never send article text to the discussion service. Fetch the other edition only
  // if someone has annotated it. Parse inert markup and read text only.
  async function loadOther() {
    const other = tr('en','zh');
    if (!alternate || books.has(other) || gettingOther || !notes.some(n=>n.anchor && n.lang === other)) return;
    gettingOther = true;
    try {
      const path = new URL(alternate.href);
      const url = new URL(path.pathname, location.origin);
      const res = await fetch(url,{credentials:'omit'});
      if (!res.ok) return;
      const doc = new DOMParser().parseFromString(await res.text(),'text/html');
      if (!doc.documentElement.lang.startsWith(other)) return;
      const data = indexText(doc);
      if (!data.entries.length) return;
      // Retain the text, not a second tree of photos/videos.
      for (const b of data.entries) b.el = null;
      books.set(other, data);
      renderNotes();
      if (panel.open) renderThread();
    } catch { /* The link to the source language remains usable. */ }
    finally { gettingOther = false; }
  }
  // Detect an edited passage rather than underlining words that are no longer the same.
  function checksum(text) {
    let value = 2166136261;
    for (let i=0; i<text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 16777619);
    return (value >>> 0).toString(16).padStart(8,'0');
  }
  function passage(n) {
    const source = books.get(n.lang);
    const el = source?.lookup.get(n.anchor);
    if (!el || n.offset >= el.value.length) return null;
    const start = el.start + n.offset;
    const value = source.text.slice(start, start + n.span);
    return value.length === n.span && checksum(value) === n.fingerprint ? value : null;
  }
  function sectionTitle(n) {
    const key = n.anchor.split('-')[0];
    const label = one('#toc a[href="#' + key + '"] span');
    return label?.textContent || tr('原文','Passage');
  }
  function selected() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount !== 1 || panel.open || byId('light')?.open) return null;
    const range = sel.getRangeAt(0);
    const read = byId('read');
    if (!read.contains(range.commonAncestorContainer)) return null;
    const first = book.entries.find(b => b.el.contains(range.startContainer));
    const last = book.entries.find(b => b.el.contains(range.endContainer));
    if (!first || !last) return null;
    function offset(block, container, end) {
      const partial = document.createRange();
      partial.selectNodeContents(block.el);
      partial.setEnd(container,end);
      return partial.toString().length;
    }
    const begin = first.start + offset(first,range.startContainer,range.startOffset);
    const finish = last.start + offset(last,range.endContainer,range.endOffset);
    const raw = book.text.slice(begin,finish);
    const value = raw.trim();
    if (!value) return null;
    const start = begin + raw.length - raw.trimStart().length;
    const block = book.entries.find(b=>b.start <= start && b.end > start);
    if (!block) return null;
    const invalid = value.length > 600 || first.key.split(/-[pf]/)[0] !== last.key.split(/-[pf]/)[0];
    return {
      data:{lang,anchor:block.key,offset:start-block.start,span:value.length,fingerprint:checksum(value)},
      invalid, range
    };
  }

  let choice, pendingChoice, timer;
  function positionChoice() {
    if (!choice || panel.open) { picker.hidden = true; return; }
    const box = choice.range.getBoundingClientRect();
    picker.hidden = box.bottom < 55 || box.top > innerHeight || !box.width;
    if (picker.hidden || window.matchMedia('(pointer:coarse), (max-width:640px)').matches) return;
    const y = box.top > 126 ? box.top-picker.offsetHeight-9 : Math.min(innerHeight-picker.offsetHeight-12,box.bottom+10);
    const x = Math.max(10, Math.min(innerWidth-picker.offsetWidth-10, (box.left+box.right-picker.offsetWidth)/2));
    picker.style.top = y + 'px';
    picker.style.left = x + 'px';
  }
  function readChoice() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      choice = selected();
      positionChoice();
      if (!choice && dirtyMarks) decorate();
    },100);
  }
  document.addEventListener('selectionchange',readChoice);
  window.addEventListener('resize',positionChoice);
  window.addEventListener('scroll',positionChoice,{passive:true});
  picker.addEventListener('pointerdown',() => { pendingChoice = choice; });
  picker.addEventListener('mousedown',e => e.preventDefault());
  picker.addEventListener('click',() => {
    const item = pendingChoice || choice;
    pendingChoice = null;
    if (!item) return;
    if (item.invalid) {
      toast(tr('请在同一小节内选取最多 600 个字符。','Select up to 600 characters in one section.'));
      return;
    }
    openThread(item.data,true);
  });
  document.addEventListener('keydown',event=>{
    if (event.key === 'Escape' && !picker.hidden) { picker.hidden = true; choice = null; }
    if (event.key === 'Enter' && event.altKey && !picker.hidden) { event.preventDefault(); picker.click(); }
  });

  let notes = [], stats = null, busy = false, reading = false, ready = false, lastRead = 0;
  let current = null, filter = 'all', limit = 10, alreadyCounted = false, stale = false;
  let dirtyMarks = false, marked = '';
  const channel = (() => {
    try { return new BroadcastChannel('sydney-comments'); } catch { return null; }
  })();
  function connection(show) {
    for (const box of all('.notes-connection')) {
      box.hidden = !show;
      one('span',box).textContent = offline;
    }
  }
  function setStats(data) {
    stats = data;
    for (const el of all('[data-total]')) el.textContent = format.format(data[el.dataset.total]);
    // On a narrow phone, keep all three actions together even with large counts.
    const digits = ['likes','count','views'].reduce((n,k) => n + format.format(data[k]).length, 0);
    byId('reader-actions').classList.toggle('long-counts', digits >= 8);
    heart.setAttribute('aria-pressed', String(!!data.liked));
    byId('heart-label').textContent = data.liked ? tr('已赞','Liked') : tr('点赞','Like');
    heart.title = data.liked ? tr('取消点赞','Unlike') : tr('喜欢这篇游记','Like this story');
  }
  function controls() {
    heart.disabled = busy;
    for (const el of all('[data-reload]')) el.disabled = busy || reading;
    for (const el of all('.note-editor button[type=submit], .withdraw')) el.disabled = busy;
    discussion.setAttribute('aria-busy', String(reading));
  }
  function requestRefresh() {
    if (document.hidden || reading || busy) { stale = true; return; }
    refresh();
  }
  async function refresh() {
    if (reading || busy) return;
    reading = true;
    stale = false;
    controls();
    const shouldCount = !alreadyCounted && !document.hidden;
    try {
      const page = await api('list', shouldCount ? {visit:visit()} : {});
      if (shouldCount) alreadyCounted = true;
      let cursor = page.before;
      const allItems = [...page.items];
      while (cursor) {
        const more = await api('list',{before:cursor});
        allItems.push(...more.items);
        if (more.before && more.before >= cursor) throw new Error('pagination');
        cursor = more.before;
      }
      // Do not let an in-flight read undo a successful post or like.
      if (busy || stale) { stale = true; return; }
      connection(false);
      // Before the first results arrive a short guestbook may hit the bottom
      // of the document. Keep a direct link aligned as the list expands.
      const alignEnd = !ready && location.hash === '#comments' &&
        discussion.getBoundingClientRect().top < innerHeight;
      setStats(page);
      if (!ready || notes.length !== allItems.length || notes.some((n,i) => n.id !== allItems[i].id || n.mine !== allItems[i].mine)) {
        notes = allItems;
        ready = true;
        draw();
        if (alignEnd && !document.activeElement?.closest('form')) discussion.scrollIntoView();
      } else loadOther();
      lastRead = Date.now();
      checkLink();
    } catch {
      connection(true);
    } finally {
      reading = false;
      controls();
      if (stale && !busy && !document.hidden) requestRefresh();
    }
  }
  async function mutate(action, fields) {
    if (busy) throw new Error('slow_down');
    busy = true;
    if (reading) stale = true;
    controls();
    try {
      const data = await api(action,fields);
      setStats(data);
      connection(false);
      if (action === 'add') {
        notes = [data.item,...notes.filter(n => n.id !== data.item.id)];
        filter = 'all'; limit = 10;
      } else if (action === 'remove') {
        notes = notes.filter(n => n.id !== fields.id);
      }
      if (action !== 'heart') draw();
      if (data.count !== notes.length || !ready) stale = true;
      channel?.postMessage('updated');
      return data;
    } finally {
      busy = false;
      controls();
      if (stale && !reading && !document.hidden) requestRefresh();
    }
  }
  heart.addEventListener('click',async () => {
    if (busy) return;
    const liked = !stats?.liked;
    heart.setAttribute('aria-busy','true');
    try {
      await mutate('heart',{liked});
      toast(liked ? tr('已点赞。','Liked.') : tr('已取消点赞。','Like removed.'));
    } catch(err) {
      if (!stats) connection(true);
      toast(errorMessage(err));
    } finally { heart.removeAttribute('aria-busy'); }
  });
  const views = byId('read-count');
  const detail = byId('count-detail');
  function explain(visible) {
    detail.hidden = !visible;
    views.setAttribute('aria-expanded',String(visible));
  }
  views.title = detail.textContent;
  views.addEventListener('click',()=>explain(detail.hidden));
  document.addEventListener('keydown',e=>{if (e.key === 'Escape') explain(false);});
  document.addEventListener('click',e=>{if (!views.contains(e.target) && !detail.contains(e.target)) explain(false);});
  all('[data-reload]').forEach(el=>el.addEventListener('click',async ()=>{
    await refresh();
    if (one('.notes-connection').hidden) toast(tr('留言已更新。','Comments refreshed.'));
  }));
  channel?.addEventListener('message',requestRefresh);
  function resume() {
    if (!document.hidden && (!alreadyCounted || stale || Date.now() - lastRead > 30000)) requestRefresh();
  }
  document.addEventListener('visibilitychange',resume);
  window.addEventListener('pageshow',e=>{if (e.persisted) resume();});
  window.addEventListener('online',requestRefresh);

  const drafts = new Map();
  function makeEditor(wrap, line) {
    const form = one('#comment-form').content.firstElementChild.cloneNode(true);
    const nick = form.elements.nickname, body = form.elements.body;
    const send = one('button',form), result = one('.note-result',form);
    const normal = send.textContent;
    if (line) body.placeholder = tr('读到这一句时，你想到了什么？','What came to mind when you read this?');
    nick.value = (get('name') || '').slice(0,24);
    let pending;
    const status = (msg,error = false) => {
      result.hidden = !msg;
      result.textContent = msg;
      result.classList.toggle('warning',error);
    };
    function counter() {
      one('.char-count',form).textContent = body.value.length >= 800 ? body.value.length + '/1000' : '';
    }
    form.addEventListener('input',()=>{
      pending = null;
      status('');
      nick.setCustomValidity('');
      body.setCustomValidity('');
      counter();
      if (line && current) {
        if (body.value) drafts.set(current.token,body.value);
        else drafts.delete(current.token);
      }
    });
    form.addEventListener('submit', async e => {
      e.preventDefault();
      if (busy) return;
      const nickname = nick.value.trim(), message = body.value.trim();
      if (!nickname || !message) {
        const field = message ? nick : body;
        field.setCustomValidity(message ? tr('请留下昵称。','Please add a nickname.') : tr('请写下留言。','Write a comment first.'));
        field.reportValidity();
        return;
      }
      const at = line ? current : null;
      if (line && (!at || !at.selection)) return;
      const id = pending || random(16);
      pending = id;
      const fields = {id,nickname,body:message,lang,...(at?.selection || {})};
      send.textContent = tr('发表中…','Posting…');
      nick.readOnly = body.readOnly = true;
      status('');
      try {
        await mutate('add',fields);
        save('name', nickname);
        pending = null;
        if (at) drafts.delete(at.token);
        for (const other of all('.note-editor input')) if (other === nick || !other.value.trim()) other.value = nickname;
        if (!line || current === at) {
          body.value = '';
          counter();
          status(offlineStorage
            ? tr('已发表。浏览器未启用存储，请在离开前撤回需要修改的留言。','Posted. Browser storage is off. You can remove it until you leave.')
            : tr('已发表，可在这台设备的同一浏览器撤回。','Posted. You can remove it from this browser.'));
        }
        if (at && panel.open && current === at) one('#line-notes').scrollIntoView({block:'nearest'});
      } catch(err) {
        status(errorMessage(err),true);
      } finally {
        send.textContent = normal;
        nick.readOnly = body.readOnly = false;
      }
    });
    wrap.append(form);
    return {
      body,
      reset(token) {
        pending = null;
        body.setCustomValidity('');
        nick.setCustomValidity('');
        body.value = drafts.get(token) || '';
        if (!nick.value) nick.value = get('name') || '';
        status('');
        counter();
      }
    };
  }
  makeEditor(byId('end-compose'),false);
  const lineEditor = makeEditor(byId('line-compose'),true);

  function excerpt(item, withLink = true) {
    const el = node('div','note-excerpt');
    const other = item.lang !== lang;
    const value = passage(item);
    const label = node('div','note-ref',sectionTitle(item) + (other ? tr(' · 英文版',' · Chinese edition') : ''));
    el.append(label);
    if (value) {
      const quote = node('blockquote','',value);
      quote.lang = item.lang === 'en' ? 'en' : 'zh-CN';
      el.append(quote);
    }
    if (withLink && book.lookup.has(item.anchor)) {
      const jump = button('jump-note',other ? tr('查看对应段落','Find this paragraph') : tr('回到原文','Show in story'),()=>reveal(item));
      label.append(jump);
    }
    if (other && item.id && alternate) {
      const link = node('a','other-quote',tr('查看英文原句','Read the original Chinese'));
      link.href = new URL(alternate.href).pathname + '#note-' + item.id;
      link.hreflang = item.lang === 'en' ? 'en' : 'zh-CN';
      el.append(link);
    } else if (!value && !other) {
      el.append(node('span','note-unavailable',tr('这段文字已经更新。','This passage has been edited.')));
    }
    return el;
  }
  function comment(item, showSource) {
    const card = node('div','reader-note');
    const row = node('div','note-by');
    const author = node('bdi','note-name',item.nickname);
    const date = node('time','',dates.format(new Date(item.created)));
    date.dateTime = new Date(item.created).toISOString();
    row.append(author,date);
    if (item.mine) {
      const remove = button('withdraw',tr('撤回','Remove'),()=>{
        if (one('.confirm-remove',card)) return;
        const bar = node('div','confirm-remove');
        const confirm = button('withdraw',tr('确认撤回','Confirm removal'),async()=>{
          try { await mutate('remove',{id:item.id}); }
          catch(err) { bar.querySelector('span').textContent = errorMessage(err); }
        });
        const cancel = button('',tr('取消','Cancel'),()=>{bar.remove();remove.focus();});
        bar.append(node('span','',tr('撤回这条留言？','Remove this comment?')),cancel,confirm);
        card.append(bar);
        cancel.focus({preventScroll:true});
      });
      row.append(remove);
    }
    const content = node('p','note-body',item.body);
    content.dir = 'auto';
    card.append(row);
    if (showSource && item.anchor) card.append(excerpt(item));
    card.append(content);
    return card;
  }
  function renderNotes() {
    const showing = notes.filter(n=>filter === 'all' || (filter === 'line') === !!n.anchor);
    const list = byId('end-notes');
    one('.notes-filters').hidden = !notes.length;
    all('[data-filter]').forEach(btn=>btn.setAttribute('aria-pressed',String(btn.dataset.filter === filter)));
    list.replaceChildren(...showing.slice(0,limit).map(n=>comment(n,true)));
    if (!showing.length && ready) list.append(node('div','no-notes',tr('还没有留言。','No comments yet.')));
    byId('more-notes').hidden = showing.length <= limit;
  }
  all('[data-filter]').forEach(btn=>btn.addEventListener('click',()=>{
    filter = btn.dataset.filter;
    limit = 10;
    renderNotes();
  }));
  byId('more-notes').addEventListener('click',()=>{limit += 10; renderNotes();});

  function openThread(data, writing) {
    if (busy || panel.open) return;
    const {anchor,offset,span,fingerprint,lang:edition} = data;
    const selection = {anchor,offset,span,fingerprint,lang:edition};
    current = {selection, token:edition + ':' + anchor + ':' + offset + ':' + fingerprint, id:data.id};
    choice = pendingChoice = null;
    picker.hidden = true;
    window.getSelection()?.removeAllRanges();
    lineEditor.reset(current.token);
    renderThread();
    panel.showModal();
    one('.paper-body',panel).scrollTop = 0;
    if (writing) lineEditor.body.focus({preventScroll:true});
    else byId('passage-close').focus({preventScroll:true});
  }
  function renderThread() {
    if (!current) return;
    const selection = current.selection;
    byId('note-source').replaceChildren(excerpt({...selection,id:current.id},false));
    const nearby = notes.filter(n => n.anchor === selection.anchor);
    byId('line-notes').replaceChildren(...nearby.map(n => comment(n,
      n.lang !== selection.lang || n.fingerprint !== selection.fingerprint || n.offset !== selection.offset
    )));
  }
  byId('passage-close').addEventListener('click',()=>panel.close());
  panel.addEventListener('click',e=>{
    if (e.target !== panel) return;
    const b=panel.getBoundingClientRect();
    if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) panel.close();
  });
  panel.addEventListener('close',()=>{current = null;});
  let flash;
  function reveal(item) {
    if (panel.open) panel.close();
    const info = book.lookup.get(item.anchor);
    if (!info) return;
    const el = info.el;
    const mark = all('mark.reader-ink',el).find(m=>m.dataset.note === item.id);
    const part = mark || el;
    const prev = one('.note-focus');
    prev?.classList.remove('note-focus');
    part.classList.add('note-focus');
    const near = Math.abs(part.getBoundingClientRect().top - innerHeight / 2) < innerHeight * 1.5;
    const smooth = near && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    part.scrollIntoView({block:'center',behavior:smooth ? 'smooth' : 'instant'});
    one('.margin-note',el)?.focus({preventScroll:true});
    clearTimeout(flash);
    flash = setTimeout(()=>part.classList.remove('note-focus'),3600);
  }
  let visited = '';
  function checkLink() {
    const link = location.hash.match(/^#note-([a-f0-9]{32})$/);
    if (!link || visited === location.hash || !ready) return;
    visited = location.hash;
    const item = notes.find(n=>n.id === link[1] && n.anchor);
    if (!item) { toast(tr('这条留言已撤回。','This comment is no longer available.')); return; }
    reveal(item);
  }
  addEventListener('hashchange',()=>{visited = ''; checkLink();});

  // Partition text nodes at every endpoint. Overlapping passages get one underline,
  // never nested marks. Existing links, emphasis and the original text survive.
  function highlight(block, parts) {
    if (!parts.length) return;
    const walker = document.createTreeWalker(block.el, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    let origin = block.start;
    for (const text of nodes) {
      const start = origin, end = origin += text.length;
      const inside = parts.filter(p=>p.start < end && p.end > start);
      if (!inside.length) continue;
      const cuts = new Set([start,end]);
      for (const p of inside) {
        cuts.add(Math.max(p.start,start)); cuts.add(Math.min(p.end,end));
      }
      const boundaries = [...cuts].sort((a,b)=>a-b);
      const out = document.createDocumentFragment();
      for (let i=1;i<boundaries.length;i++) {
        const l = boundaries[i-1], r = boundaries[i];
        const hit = inside.find(p=>p.start <= l && p.end >= r);
        const value = text.data.slice(l-start,r-start);
        if (hit) {
          const mark = node('mark','reader-ink',value);
          mark.dataset.note = hit.item.id;
          out.append(mark);
        } else out.append(document.createTextNode(value));
      }
      text.replaceWith(out);
    }
  }
  function decorate() {
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && byId('read').contains(sel.anchorNode)) { dirtyMarks = true; return; }
    dirtyMarks = false;
    const lines = notes.filter(n=>n.anchor && book.lookup.has(n.anchor));
    const fingerprint = lines.map(n=>n.id).join(':');
    if (marked === fingerprint) return;
    marked = fingerprint;
    for (const block of book.entries) {
      if (!block.el.hasAttribute('data-annotated')) continue;
      one('.margin-note',block.el)?.remove();
      for (const m of all('mark.reader-ink',block.el)) m.replaceWith(document.createTextNode(m.textContent));
      block.el.normalize();
      block.el.removeAttribute('data-annotated');
    }
    const parts = new Map(), groups = new Map();
    for (const item of lines) {
      const anchor = book.lookup.get(item.anchor);
      if (!groups.has(anchor)) groups.set(anchor,[]);
      groups.get(anchor).push(item);
      // Do not imply an exact translation boundary on the opposite edition.
      if (item.lang !== lang || !passage(item)) continue;
      const start = anchor.start + item.offset, end = start + item.span;
      for (const b of book.entries) {
        if (b.start >= end) break;
        if (b.end <= start) continue;
        if (!parts.has(b)) parts.set(b,[]);
        parts.get(b).push({start,end,item});
      }
    }
    for (const b of new Set([...groups.keys(),...parts.keys()])) {
      b.el.setAttribute('data-annotated','');
      highlight(b,parts.get(b) || []);
      const entries = groups.get(b);
      if (!entries) continue;
      const trigger = button('margin-note','',()=>openThread(entries[0],false));
      trigger.dataset.size = entries.length > 99 ? '99+' : String(entries.length);
      const title = tr('查看此段的 ' + entries.length + ' 条划线评论','Read passage comments (' + entries.length + ')');
      trigger.title = title;
      trigger.setAttribute('aria-label',title);
      b.el.append(trigger);
    }
  }
  byId('read').addEventListener('click',event=>{
    const mark = event.target.closest('mark.reader-ink');
    if (!mark || mark.closest('a') || !window.getSelection()?.isCollapsed) return;
    const item = notes.find(n => n.id === mark.dataset.note);
    if (item) openThread(item,false);
  });

  function draw() {
    renderNotes();
    if (panel.open) renderThread();
    decorate();
    loadOther();
  }
  byId('reader-actions').hidden = false;
  discussion.hidden = false;
  const tocLink = byId('toc-comments');
  if (tocLink) tocLink.hidden = false;
  if (location.hash === '#comments') requestAnimationFrame(()=>discussion.scrollIntoView());
  if (!document.hidden) refresh();
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(entries=>{
      if (entries[0]?.isIntersecting && ready && Date.now()-lastRead > 30000) requestRefresh();
    });
    observer.observe(discussion);
  }
})();
