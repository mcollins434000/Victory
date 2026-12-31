import { openRoom, isPreview } from './store.js';
import { newCode, parseCode, prettyCode } from './crypto.js';
import { daysSince, spelledOut, nextAnniversary, todayIso } from './dates.js';

const app = document.getElementById('app');
const SAVED = 'two-of-us';
const other = (side) => (side === 'a' ? 'b' : 'a');
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

let installPrompt = null;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; });

// ---------- helpers ----------

// Text always goes in as text nodes, so nothing either of you types can become markup.
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k in el && !k.startsWith('aria')) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false));
  return el;
}

let toastTimer;
function toast(text) {
  const t = document.getElementById('toast');
  t.textContent = text;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), 3200);
}

function onStoreError(e) {
  console.error(e);
  toast(e?.code === 'permission-denied'
    ? 'The database refused that. Check the rules in SETUP.md, step 3.'
    : 'Something went wrong. Close the app and open it again.');
}

const load = () => { try { return JSON.parse(localStorage.getItem(SAVED)); } catch { return null; } };
const save = (s) => localStorage.setItem(SAVED, JSON.stringify(s));

function when(t) {
  const d = new Date(t);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const ago = daysSince(todayIso(d));
  if (ago <= 0) return time;
  if (ago === 1) return `Yesterday, ${time}`;
  const year = d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric';
  return `${d.toLocaleDateString([], { month: 'short', day: 'numeric', year })}, ${time}`;
}

const circles = (cls = '') => h('div', { class: `pair ${cls}`, 'aria-hidden': 'true' }, h('i'), h('i'));

async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied'); }
  catch { toast('Couldn’t copy. Press and hold the code instead.'); }
}

async function shareInvite(code) {
  const url = `${location.origin}${location.pathname}#join=${code}`;
  if (!navigator.share) return copy(url);
  try { await navigator.share({ title: 'Two of Us', text: 'Our private app. Keep this link between us.', url }); }
  catch (e) { if (e.name !== 'AbortError') copy(url); }
}

// Runs an async action once at a time, with its button disabled meanwhile.
const busy = (btn, fn) => async (e) => {
  e?.preventDefault();
  if (btn.disabled) return;
  btn.disabled = true;
  try { await fn(); } finally { btn.disabled = false; }
};

function dialog(...kids) {
  const d = h('dialog', { onclose: () => d.remove() }, h('div', { class: 'stack' }, kids));
  d.addEventListener('click', (e) => e.target === d && d.close());
  document.body.append(d);
  d.showModal();
  return d;
}

function confirmThen(question, action, fn) {
  const d = dialog(h('h2', {}, question), h('div', { class: 'row' },
    h('button', { class: 'btn', onclick: () => { d.close(); fn(); } }, action),
    h('button', { class: 'btn plain', onclick: () => d.close() }, 'Cancel')));
}

// ---------- setup ----------

const screen = (...kids) => app.replaceChildren(h('div', { class: 'setup stack' }, kids));

function installHelp() {
  if (standalone) return null;
  if (isIos) {
    return h('div', { class: 'card' }, h('h2', {}, 'Put it on your iPhone first'),
      h('ol', { class: 'steps' },
        h('li', {}, 'Open this page in Safari.'),
        h('li', {}, 'Tap Share, then Add to Home Screen.'),
        h('li', {}, 'Open Two of Us from your Home Screen and set it up there.')),
      h('p', { class: 'small soft' }, 'The iPhone keeps the Home Screen app separate from Safari, so anything you set up here won’t carry over.'));
  }
  const btn = h('button', { class: 'btn plain', onclick: async () => {
    if (!installPrompt) return toast('Open Chrome’s ⋮ menu and tap Add to Home screen.');
    installPrompt.prompt();
    await installPrompt.userChoice;
    installPrompt = null;
  } }, 'Install on this phone');
  return h('div', {}, btn);
}

function welcome() {
  const invited = location.hash.includes('join=') ? parseCode(location.hash) : null;
  if (invited) return joinScreen(invited);
  screen(circles(), h('h1', {}, 'Two of Us'),
    h('p', { class: 'soft' }, 'Notes, pictures and a way back to each other. Only your two phones can read it.'),
    installHelp(),
    h('button', { class: 'btn wide', onclick: startScreen }, 'Start ours'),
    h('button', { class: 'btn plain wide', onclick: () => joinScreen() }, 'I have a code'));
}

function profileFields(p = { a: '', b: '', since: '' }, labels = ['Your name', 'Their name']) {
  const name = (value, autocomplete) => h('input', { value, maxLength: 30, required: true, autocomplete });
  const a = name(p.a, 'given-name');
  const b = name(p.b, 'off');
  const since = h('input', { type: 'date', value: p.since, max: todayIso(), required: true });
  const error = h('p', { class: 'error', role: 'alert' });
  return {
    fields: [h('label', {}, labels[0], a), h('label', {}, labels[1], b),
      h('label', {}, 'The day you got together', since), error],
    fail: (text) => { error.textContent = text; },
    read() {
      const v = { a: a.value.trim(), b: b.value.trim(), since: since.value };
      if (!v.a || !v.b) error.textContent = 'Add both names.';
      else if (!v.since) error.textContent = 'Pick the day you got together.';
      else if (daysSince(v.since) < 0) error.textContent = 'That day hasn’t happened yet.';
      else { error.textContent = ''; return v; }
      return null;
    },
  };
}

function startScreen() {
  const form = profileFields();
  const go = h('button', { class: 'btn wide' }, 'Create');
  screen(h('h1', {}, 'About you two'),
    h('form', { class: 'stack', noValidate: true, onsubmit: busy(go, async () => {
      const profile = form.read();
      if (!profile) return;
      if (!navigator.onLine && !isPreview) return form.fail('You need a connection for this step.');
      const code = newCode();
      try {
        const room = await openRoom(code, onStoreError);
        await room.setProfile(profile);
        save({ code, side: 'a', profile });
        inviteScreen(code, profile.b);
      } catch (e) {
        console.error(e);
        form.fail('Couldn’t set it up. Check your connection and try again.');
      }
    }) }, form.fields, go),
    h('button', { class: 'link', onclick: welcome }, 'Back'));
}

function inviteScreen(code, partner) {
  screen(circles(), h('h1', {}, `Now bring ${partner} in`),
    h('p', {}, `Send this privately. It’s the only key to everything in here, so nobody but ${partner} should have it.`),
    h('div', { class: 'code' }, prettyCode(code)),
    h('button', { class: 'btn wide', onclick: () => shareInvite(code) }, 'Send invite link'),
    h('button', { class: 'btn plain wide', onclick: () => copy(prettyCode(code)) }, 'Copy code'),
    h('p', { class: 'small soft' }, 'Keep a copy somewhere safe. If you both lose the code and your phones, nobody can recover what’s inside.'),
    h('button', { class: 'btn plain wide', onclick: start }, 'Go to the app'));
}

function joinScreen(code) {
  const input = h('input', { value: code ? prettyCode(code) : '', autocomplete: 'off', autocapitalize: 'characters', spellcheck: false });
  const error = h('p', { class: 'error', role: 'alert' });
  const go = h('button', { class: 'btn wide' }, 'Continue');
  screen(h('h1', {}, 'Join with your code'),
    installHelp(),
    code && isIos && !standalone && h('button', { class: 'btn plain', onclick: () => copy(prettyCode(code)) }, 'Copy code to paste there'),
    h('form', { class: 'stack', noValidate: true, onsubmit: busy(go, async () => {
      error.textContent = '';
      const parsed = parseCode(input.value);
      if (!parsed) { error.textContent = 'That code doesn’t look complete. It has 20 letters and numbers.'; return; }
      try {
        const profile = await (await openRoom(parsed, onStoreError)).getProfile();
        if (!profile) { error.textContent = 'Nothing found for that code. Check it letter by letter.'; return; }
        whoScreen(parsed, profile);
      } catch (e) {
        console.error(e);
        error.textContent = 'Couldn’t connect. Check your connection and try again.';
      }
    }) }, h('label', {}, 'Code or invite link', input), error, go),
    h('button', { class: 'link', onclick: () => { history.replaceState(null, '', location.pathname); welcome(); } }, 'Back'));
}

function whoScreen(code, profile) {
  const pick = (side) => h('button', { class: 'btn wide', onclick: () => { save({ code, side, profile }); start(); } }, profile[side]);
  screen(circles(), h('h1', {}, 'Which one are you?'), pick('b'), pick('a'));
}

// ---------- pictures ----------

const MAX_PICTURE = 900_000; // Firestore holds 1 MiB per item

async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    for (const [edge, quality] of [[1600, .82], [1400, .72], [1100, .65], [800, .55]]) {
      const scale = Math.min(1, edge / Math.max(img.naturalWidth, img.naturalHeight));
      const c = h('canvas', {
        width: Math.max(1, Math.round(img.naturalWidth * scale)),
        height: Math.max(1, Math.round(img.naturalHeight * scale)),
      });
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', quality));
      if (blob && blob.size <= MAX_PICTURE) return new Uint8Array(await blob.arrayBuffer());
    }
    throw new Error('Picture is too large');
  } finally { URL.revokeObjectURL(url); }
}

const pictureUrls = new Map();
function pictureUrl(p) {
  if (!pictureUrls.has(p.id)) pictureUrls.set(p.id, URL.createObjectURL(new Blob([p.blob], { type: 'image/jpeg' })));
  return pictureUrls.get(p.id);
}

// ---------- the app ----------

let running = null;

async function start() {
  running?.close();
  history.replaceState(null, '', location.pathname);
  navigator.storage?.persist?.();
  const me = load();
  if (!me) return welcome();
  const { code, side } = me;
  let profile = me.profile;
  const name = (s) => profile[s];
  const partner = () => name(other(side));

  const room = await openRoom(code, onStoreError);
  running = room;
  const data = { notes: [], photos: [], mend: [] };
  const max = { notes: 100, photos: 30, mend: 300 };
  const more = {};
  const seenKey = `two-of-us-seen-${side}`;
  const seen = JSON.parse(localStorage.getItem(seenKey) || '{}');
  let tab = 'us';

  // Writes show up straight away and are sent when there's signal, so don't wait for them.
  const add = (kind, item, blob) => room.add(kind, { by: side, ...item }, blob).catch(onStoreError);
  const remove = (kind, id) => room.remove(kind, id).catch(onStoreError);

  // --- Us
  const us = h('div', { class: 'scroll' });
  function drawUs() {
    const days = daysSince(profile.since);
    const next = nextAnniversary(profile.since);
    const note = data.notes.find((n) => n.by !== side);
    const photo = data.photos[0];
    const hero = circles('hero');
    hero.removeAttribute('aria-hidden');
    hero.append(h('span', { class: 'name a' }, name('a')), h('span', { class: 'name b' }, name('b')),
      h('span', { class: 'count' }, h('b', {}, days.toLocaleString()), days === 1 ? 'day' : 'days'));
    us.replaceChildren(hero,
      h('div', { class: 'facts' },
        h('h2', {}, spelledOut(profile.since)),
        h('p', { class: 'soft' }, next.inDays === 0
          ? `Happy anniversary. ${next.years} ${next.years === 1 ? 'year' : 'years'} today.`
          : `${next.inDays} ${next.inDays === 1 ? 'day' : 'days'} until ${next.years === 1 ? 'one year' : next.years + ' years'}, ${next.date.toLocaleDateString([], { month: 'long', day: 'numeric', timeZone: 'UTC' })}`)),
      h('div', { class: 'stack' },
        note && h('button', { class: 'peek', onclick: () => show('notes') },
          h('span', { class: 'small soft' }, `Last note from ${partner()}`),
          h('p', {}, note.text.length > 160 ? note.text.slice(0, 160) + '…' : note.text)),
        photo && h('button', { class: 'peek', onclick: () => show('photos') },
          h('span', { class: 'small soft' }, 'Latest picture'),
          h('img', { src: pictureUrl(photo), alt: photo.caption || `Picture from ${name(photo.by)}` })),
        !note && !photo && h('button', { class: 'btn plain', onclick: () => show('notes') }, `Write ${partner()} the first note`)));
  }

  // --- Notes
  const noteList = h('div', { class: 'scroll' });
  const noteInput = h('textarea', { rows: 1, maxLength: 5000, 'aria-label': 'Note', oninput: grow });
  function grow() { noteInput.style.height = 'auto'; noteInput.style.height = noteInput.scrollHeight + 3 + 'px'; }
  const notes = h('div', { class: 'view' }, noteList, h('form', { class: 'compose', onsubmit: (e) => {
    e.preventDefault();
    const text = noteInput.value.trim();
    if (!text) return;
    add('notes', { text });
    noteInput.value = '';
    grow();
  } }, noteInput, h('button', { class: 'btn' }, 'Send')));
  let newestNote = null;
  function drawNotes() {
    noteInput.placeholder = `Write to ${partner()}`;
    if (!data.notes.length) {
      noteList.replaceChildren(h('div', { class: 'empty' }, h('h2', {}, 'No notes yet'),
        h('p', { class: 'soft' }, `Say something ${partner()} will find later.`)));
      return;
    }
    const fromBottom = noteList.scrollHeight - noteList.scrollTop;
    noteList.replaceChildren(h('div', { class: 'notes' },
      more.notes && h('button', { class: 'link', onclick: () => { max.notes += 100; watch('notes'); } }, 'Show older notes'),
      [...data.notes].reverse().map((n) => h('div', { class: `item ${n.by === side ? 'mine' : ''}` },
        h('p', { class: `note ${n.by}` }, n.text),
        h('div', { class: 'meta' }, n.pending ? 'Sending…' : when(n.t),
          n.by === side && h('button', { class: 'link', onclick: () => confirmThen('Delete this note for both of you?', 'Delete', () => remove('notes', n.id)) }, 'Delete'))))));
    const isNew = data.notes[0].id !== newestNote;
    newestNote = data.notes[0].id;
    noteList.scrollTop = isNew ? noteList.scrollHeight : noteList.scrollHeight - fromBottom;
  }

  // --- Photos
  const photoList = h('div', { class: 'scroll' });
  const picker = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: () => {
    const file = picker.files[0];
    picker.value = '';
    if (file) addPhoto(file);
  } });
  const photos = h('div', { class: 'view' }, photoList,
    h('div', { class: 'compose' }, picker, h('button', { class: 'btn wide', onclick: () => picker.click() }, 'Add a picture')));
  async function addPhoto(file) {
    toast('Getting it ready…');
    let bytes;
    try { bytes = await shrink(file); }
    catch (e) { console.error(e); return toast('That file couldn’t be opened as a picture. Try another.'); }
    const url = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
    const caption = h('input', { maxLength: 200 });
    const d = dialog(h('img', { src: url, alt: 'The picture you picked' }),
      h('form', { class: 'stack', onsubmit: (e) => {
        e.preventDefault();
        add('photos', { caption: caption.value.trim() }, bytes);
        d.close();
      } }, h('label', {}, 'Caption (optional)', caption),
      h('div', { class: 'row' }, h('button', { class: 'btn' }, `Share with ${partner()}`),
        h('button', { class: 'btn plain', type: 'button', onclick: () => d.close() }, 'Cancel'))));
    d.addEventListener('close', () => URL.revokeObjectURL(url));
  }
  function viewPhoto(p) {
    const d = dialog(h('img', { src: pictureUrl(p), alt: p.caption || `Picture from ${name(p.by)}` }),
      p.caption && h('p', {}, p.caption),
      h('p', { class: 'small soft' }, `${name(p.by)}, ${when(p.t)}`),
      h('div', { class: 'row' },
        h('button', { class: 'btn', onclick: () => d.close() }, 'Close'),
        h('button', { class: 'btn plain', onclick: () => savePhoto(p) }, 'Save'),
        p.by === side && h('button', { class: 'link danger', onclick: () => {
          d.close();
          confirmThen('Delete this picture for both of you?', 'Delete', () => remove('photos', p.id));
        } }, 'Delete')));
  }
  async function savePhoto(p) {
    const file = new File([p.blob], `two-of-us-${todayIso(new Date(p.t))}.jpg`, { type: 'image/jpeg' });
    // On iPhone the share sheet is the only way into the Photos app.
    if (isIos && navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file] }).catch(() => {});
    h('a', { href: pictureUrl(p), download: file.name }).click();
  }
  function drawPhotos() {
    photoList.replaceChildren(data.photos.length
      ? h('div', { class: 'stack' }, h('div', { class: 'grid' }, data.photos.map((p) =>
        h('button', { class: p.by, onclick: () => viewPhoto(p) },
          h('img', { src: pictureUrl(p), alt: p.caption || `Picture from ${name(p.by)}` })))),
      more.photos && h('button', { class: 'btn plain', onclick: () => { max.photos += 30; watch('photos'); } }, 'Show older pictures'))
      : h('div', { class: 'empty' }, h('h2', {}, 'No pictures yet'), h('p', { class: 'soft' }, 'The first one goes on your front page too.')));
  }

  // --- Mend. Entries are only ever added (open, reply, okay), so you can both
  // act at the same moment without wiping out what the other just wrote.
  const NEEDS = ['Some space', 'A hug', 'To talk it out', 'An apology', 'Just to be heard'];
  const mendBody = h('div', {});
  const mendPair = circles('mend-pair');
  const mend = h('div', { class: 'scroll' }, mendPair, mendBody);
  const drafts = {};
  const mendForm = newMendForm();

  function newMendForm() {
    const radios = (group, legend, options) => h('fieldset', { class: 'chips' }, h('legend', {}, legend),
      options.map(([value, text], i) => h('label', {}, h('input', { type: 'radio', name: group, value, checked: i === 0 }), text)));
    const text = h('textarea', { rows: 4, maxLength: 5000 });
    const label = h('span', {}, 'What happened, and how did it feel?');
    const needs = radios('need', 'What would help right now?', NEEDS.map((n) => [n, n]));
    const error = h('p', { class: 'error', role: 'alert' });
    const form = h('form', { class: 'stack', onchange: () => {
      const hurt = form.elements.kind.value === 'hurt';
      needs.hidden = !hurt;
      label.textContent = hurt ? 'What happened, and how did it feel?' : 'What are you sorry for?';
    }, onsubmit: (e) => {
      e.preventDefault();
      const said = text.value.trim();
      if (!said) { error.textContent = 'Write a line or two first.'; return; }
      error.textContent = '';
      const kind = form.elements.kind.value;
      add('mend', { type: 'open', kind, text: said, need: kind === 'hurt' ? form.elements.need.value : null });
      form.reset();
      form.dispatchEvent(new Event('change'));
    } }, radios('kind', 'What’s going on?', [['hurt', 'I’m upset'], ['sorry', 'I messed up']]),
    h('label', {}, label, text), needs, error, h('button', { class: 'btn wide' }, 'Send'));
    return form;
  }

  function mendCases() {
    const log = [...data.mend].reverse();
    return log.filter((e) => e.type === 'open').map((o) => ({
      ...o,
      replies: log.filter((e) => e.type === 'reply' && e.ref === o.id),
      okay: log.find((e) => e.type === 'okay' && e.ref === o.id),
      hurtSide: o.kind === 'hurt' ? o.by : other(o.by),
    })).reverse();
  }

  const mendStory = (c) => [
    h('div', { class: 'row' }, h('span', { class: `tag ${c.by}` }, name(c.by)),
      h('span', { class: 'small soft' }, c.pending ? 'Sending…' : when(c.t))),
    h('h2', {}, c.kind === 'hurt' ? `${name(c.by)} is upset` : `${name(c.by)} is sorry`),
    h('p', { style: 'white-space: pre-wrap' }, c.text),
    c.need && h('p', {}, h('b', {}, 'What would help: '), c.need),
    c.replies.map((r) => h('div', { class: `reply ${r.by}` },
      h('div', { class: 'small soft' }, `${name(r.by)}, ${r.pending ? 'sending…' : when(r.t)}`), r.text)),
  ];

  function mendCard(c) {
    const input = h('textarea', { rows: 2, maxLength: 5000, value: drafts[c.id] || '', oninput: () => { drafts[c.id] = input.value; } });
    return h('div', { class: 'card', 'data-case': c.id }, mendStory(c),
      h('form', { class: 'stack', onsubmit: (e) => {
        e.preventDefault();
        const text = input.value.trim();
        if (!text) return;
        delete drafts[c.id];
        input.value = '';
        add('mend', { type: 'reply', ref: c.id, text });
      } }, h('label', {}, 'Reply', input), h('button', { class: 'btn plain' }, 'Send reply')),
      // Only the person who was hurt gets to say it's over.
      c.hurtSide === side
        ? h('button', { class: 'btn', onclick: () => add('mend', { type: 'okay', ref: c.id }) }, 'We’re okay now')
        : h('p', { class: 'small soft' }, `${partner()} decides when this is settled.`));
  }

  function drawMend() {
    const cases = mendCases();
    const open = cases.filter((c) => !c.okay);
    const done = cases.filter((c) => c.okay);
    mendPair.classList.toggle('apart', open.length > 0);
    // Keep the cursor where it is if a message lands mid-sentence.
    const active = document.activeElement;
    const typing = active?.tagName === 'TEXTAREA' && active.closest('[data-case]')?.dataset.case;
    const caret = typing && active.selectionStart;
    const wasOpen = mendBody.querySelector('details.past')?.open;
    const formOpen = mendBody.querySelector('details.another')?.open;
    mendBody.replaceChildren(h('div', { class: 'stack' },
      open.length ? open.map(mendCard) : h('h2', { style: 'text-align:center' }, 'You two are good'),
      open.length ? h('details', { class: 'another', open: !!formOpen }, h('summary', {}, 'Something else'), mendForm) : mendForm,
      done.length > 0 && h('details', { class: 'past', open: !!wasOpen },
        h('summary', {}, `Settled (${done.length})`),
        h('div', { class: 'stack' }, done.map((c) => h('div', { class: 'card' }, mendStory(c),
          h('p', { class: 'small soft' }, `Settled ${when(c.okay.t)}`)))))));
    if (typing) {
      const t = mendBody.querySelector(`[data-case="${typing}"] textarea`);
      t?.focus();
      t?.setSelectionRange(caret, caret);
    }
  }

  // --- Settings
  function settings() {
    const form = profileFields(profile, ['First name', 'Second name']);
    const d = dialog(h('h2', {}, 'Settings'),
      h('form', { class: 'stack', noValidate: true, onsubmit: (e) => {
        e.preventDefault();
        const next = form.read();
        if (!next) return;
        room.setProfile(next).catch(onStoreError);
        d.close();
      } }, form.fields, h('button', { class: 'btn wide' }, 'Save')),
      h('h2', {}, 'Your code'),
      h('p', { class: 'small soft' }, 'Use it to join from a new phone. Anyone who has it can read everything, so keep it between you.'),
      h('div', { class: 'code' }, prettyCode(code)),
      h('div', { class: 'row' }, h('button', { class: 'btn plain', onclick: () => copy(prettyCode(code)) }, 'Copy code'),
        h('button', { class: 'btn plain', onclick: () => shareInvite(code) }, 'Send invite link')),
      installHelp(),
      h('div', { class: 'row' },
        h('button', { class: 'link', onclick: () => d.close() }, 'Close'),
        h('button', { class: 'link danger', onclick: () => {
          d.close();
          confirmThen('Sign out on this phone? You’ll need your code to get back in.', 'Sign out', () => {
            room.close();
            running = null;
            localStorage.removeItem(SAVED);
            welcome();
          });
        } }, 'Sign out on this phone')));
  }

  // --- Shell
  const views = { us, notes, photos, mend };
  const draw = { us: drawUs, notes: drawNotes, photos: drawPhotos, mend: drawMend };
  const titles = { us: 'Us', notes: 'Notes', photos: 'Pictures', mend: 'Make up' };
  const mini = h('span', {});
  mini.innerHTML = '<svg viewBox="0 0 26 18" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="9" cy="9" r="7.5"/><circle cx="17" cy="9" r="7.5"/></svg>';
  mini.style.display = 'grid';
  const title = h('h1');
  const mainEl = h('main');
  const tabs = Object.fromEntries(Object.keys(views).map((k) => [k, h('button', {
    class: k === 'mend' ? 'mini' : '', 'aria-label': titles[k], onclick: () => show(k),
  }, k === 'mend' ? mini : titles[k])]));

  function markNew() {
    for (const kind of Object.keys(data)) {
      const latest = data[kind].find((i) => i.by !== side)?.t || 0;
      if (kind === tab && document.visibilityState === 'visible' && latest > (seen[kind] || 0)) {
        seen[kind] = latest;
        localStorage.setItem(seenKey, JSON.stringify(seen));
      }
      const fresh = latest > (seen[kind] || 0);
      tabs[kind].toggleAttribute('data-new', fresh);
      tabs[kind].setAttribute('aria-label', titles[kind] + (fresh ? ', something new' : ''));
    }
  }
  function show(k) {
    tab = k;
    title.textContent = titles[k];
    for (const [n, b] of Object.entries(tabs)) n === k ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
    mainEl.replaceChildren(views[k]);
    if (k === 'notes') newestNote = null; // land on the latest note
    draw[k]();
    markNew();
  }
  const refresh = () => {
    if (running !== room) return;
    if (tab === 'us') drawUs(); // the day count may have rolled over
    markNew();
  };
  function watch(kind) {
    room.watch(kind, max[kind], (items, hasMore) => {
      if (running !== room) return;
      data[kind] = items;
      more[kind] = hasMore;
      if (tab === kind || tab === 'us') draw[tab]();
      markNew();
    });
  }

  app.replaceChildren(...[
    isPreview && h('div', { class: 'preview' }, h('span', {}, 'Preview, only on this device'),
      h('button', { class: 'link', onclick: () => { save({ ...load(), side: other(side) }); start(); } }, `See it as ${partner()}`)),
    h('header', { class: 'top' }, title, h('button', { class: 'link', onclick: settings }, 'Settings')),
    mainEl, h('nav', { 'aria-label': 'Main' }, Object.values(tabs)),
  ].filter(Boolean));
  document.onvisibilitychange = refresh;
  show('us');
  room.watchProfile((p) => {
    if (running !== room) return;
    profile = p;
    save({ ...load(), profile: p });
    draw[tab]();
  });
  Object.keys(data).forEach(watch);
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(console.error);
if (load()) start().catch(onStoreError); else welcome();
