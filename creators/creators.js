/* Glutea Creators portal. Plain JavaScript, no build step. Talks to Supabase (public anon key; every rule is enforced
   by the database policies in supabase/migrations/0006_creators.sql). Text is always inserted with textContent, never HTML. */
(function () {
  'use strict';
  var SUPABASE_URL = 'https://ihacmfqsghmslkwewxjs.supabase.co';
  var SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImloYWNtZnFzZ2htc2xrd2V3eGpzIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTM5Mjg2NzYsImV4cCI6MjEwOTUwNDY3Nn0.McFa8Lf-VLbdVpdeEuplPlywwjLJ9vN3QwhDTUCkvzM';
  var PORTAL_URL = location.origin + '/creators/';

  var sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  var appEl = document.getElementById('app');
  var navEl = document.getElementById('nav');
  var barEl = document.getElementById('bar');

  var user = null, isAdmin = false, profile = null, campaigns = [], curId = null, adminCampId = null;
  var pendingVerify = null, recovering = false, loadedUid;
  var attn = { n: 0, items: [], waiting: 0, dm: 0, dmAdmin: 0 };
  var guideCache = {};
  var skTimer = null, barTimer = null;

  // ---------- small helpers ----------
  function h(tag, attrs) {
    var el = document.createElement(tag);
    var a = attrs || {};
    Object.keys(a).forEach(function (k) {
      var v = a[k];
      if (v === null || v === undefined || v === false) return;
      if (k === 'class') el.className = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else el.setAttribute(k, v === true ? '' : v);
    });
    for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }
  function add(el, kid) {
    if (kid === null || kid === undefined || kid === false) return;
    if (Array.isArray(kid)) { kid.forEach(function (k) { add(el, k); }); return; }
    el.appendChild(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  var curPage = '';
  function profileCta() {
    var done = profile && profile.avatar_path && profile.bio;
    return h('div', { class: 'profile-cta' },
      h('span', {}, h('b', {}, done ? '🙋‍♀️ Your creator profile' : '🙋‍♀️ Add your photo and bio'),
        h('small', {}, done ? 'Update your photo, bio and handles any time.' : 'Show your face and links, and get featured on the Glutea Creators page.')),
      h('a', { class: 'btn', href: '#/profile' }, done ? 'Edit my profile' : 'Set up my profile'));
  }
  function render() {
    clearTimeout(skTimer);
    appEl.textContent = '';
    if (user && !isAdmin && curPage !== 'profile' && curPage !== 'reset') add(appEl, profileCta());
    for (var i = 0; i < arguments.length; i++) add(appEl, arguments[i]);
    window.scrollTo(0, 0);
  }
  function skeleton() {
    appEl.textContent = '';
    add(appEl, [h('div', { class: 'sk sk-title' }), h('div', { class: 'sk sk-line' }), h('div', { class: 'sk sk-card' }), h('div', { class: 'sk sk-card' })]);
  }
  function barStart() { clearTimeout(barTimer); barEl.classList.add('on'); barEl.style.width = '22%'; barTimer = setTimeout(function () { barEl.style.width = '68%'; }, 250); }
  function barDone() { clearTimeout(barTimer); barEl.style.width = '100%'; barTimer = setTimeout(function () { barEl.classList.remove('on'); barEl.style.width = '0'; }, 300); }
  function go(hash) { if (location.hash === hash) route(); else location.hash = hash; }
  function ext(url, text) {
    if (!/^https?:\/\//i.test(url || '')) return h('span', {}, url || '');
    return h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, text || url);
  }

  // Clean handle from "@name", "name" or a full profile link. Returns '' if it does not look like a handle.
  function handleOf(s) {
    var x = String(s || '').trim().replace(/^https?:\/\/(www\.)?(instagram|tiktok)\.com\//i, '').replace(/^@/, '').split(/[/?#\s]/)[0].replace(/^@/, '');
    return /^[A-Za-z0-9._]{1,40}$/.test(x) ? x : '';
  }
  function socialLink(s, base) {
    var hd = handleOf(s);
    if (!hd) return h('span', {}, s || '-');
    return h('a', { href: base + hd, target: '_blank', rel: 'noopener noreferrer' }, '@' + hd + ' ↗');
  }
  // Buttons to contact an applicant: Gmail draft, Mail app, copy email, and Instagram DM profile.
  function reachOut(a) {
    var first = String(a.name || '').trim().split(/\s+/)[0] || 'there';
    var subject = 'Your Glutea creator application';
    var body = 'Hi ' + first + ',\n\nThank you so much for applying to be a Glutea creator! ';
    var email = String(a.email || '').trim();
    var okMail = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(email);
    var row = h('p', { class: 'actions' });
    if (okMail) {
      row.appendChild(h('a', { class: 'btn', target: '_blank', rel: 'noopener noreferrer', href: 'https://mail.google.com/mail/?view=cm&fs=1&to=' + encodeURIComponent(email) + '&su=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body) }, '✉️ Reply in Gmail'));
      row.appendChild(document.createTextNode(' '));
      row.appendChild(h('a', { class: 'btn alt', href: 'mailto:' + email + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body) }, 'Mail app'));
      row.appendChild(document.createTextNode(' '));
      var cp = h('button', { class: 'pill-btn', type: 'button' }, '📋 Copy email');
      cp.addEventListener('click', function () {
        var done = function (ok) { cp.textContent = ok ? 'Copied ✓' : email; setTimeout(function () { cp.textContent = '📋 Copy email'; }, ok ? 1800 : 6000); };
        try { navigator.clipboard.writeText(email).then(function () { done(true); }, function () { done(false); }); } catch (e) { done(false); }
      });
      row.appendChild(cp);
    }
    var ig = handleOf(a.instagram);
    if (ig) { row.appendChild(document.createTextNode(' ')); row.appendChild(h('a', { class: 'pill-btn', href: 'https://www.instagram.com/' + ig, target: '_blank', rel: 'noopener noreferrer' }, '📸 Open Instagram to DM')); }
    return row;
  }
  function fmtDate(x) { try { return new Date(x).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); } catch (e) { return ''; } }
  function statusLine(p) {
    var t = p.in_campaign ? '✅ In campaign' : '⏳ Account only, not in campaign yet';
    if (p.last_sign_in_at) t += ' · last signed in ' + fmtDate(p.last_sign_in_at);
    if (p.assistant_questions !== undefined) {
      var q = Number(p.assistant_questions) || 0, sc = Number(p.body_scans) || 0;
      if (q || sc || p.last_backup_at) {
        t += ' · 📱 used the app: ' + q + ' assistant question' + (q === 1 ? '' : 's') + ', ' + sc + ' scan' + (sc === 1 ? '' : 's') + (p.last_backup_at ? ', backup ' + fmtDate(p.last_backup_at) : '');
      } else t += ' · no app activity seen';
    }
    return t;
  }
  function versionOf(s, all) { var n = 1, cur = s, guard = 0; while (cur && cur.previous_id && guard++ < 50) { cur = all.filter(function (x) { return x.id === cur.previous_id; })[0]; if (cur) n++; } return n; }
  function vidName(s) { return s.title ? s.title : 'Video ' + s.number; }
  function sentLine(s) { var t = fmtTime(s.draft_sent_at || s.created_at), first = fmtTime(s.created_at); return 'Sent ' + t + (s.draft_sent_at && s.draft_sent_at !== s.created_at && fmtTime(s.draft_sent_at) !== first ? ' (new version; first sent ' + first + ')' : ''); }
  function fmtTime(x) { try { return new Date(x).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); } catch (e) { return ''; } }
  function note(text, kind) { return h('div', { class: 'msg' + (kind ? ' ' + kind : ''), role: kind === 'err' ? 'alert' : 'status' }, text); }
  function setNote(slot, text, kind) { slot.textContent = ''; if (text) slot.appendChild(note(text, kind)); }
  function field(label, input, hint) { return h('label', {}, label, hint ? h('small', {}, hint) : null, input); }
  function clean(s, max) { return (s || '').trim().slice(0, max || 500); }
  function busy(btn, on, label) { btn.disabled = on; btn.classList.toggle('loading', on); if (label) btn.textContent = label; }
  function pageHead(title, em, lead) { return h('header', { class: 'page page-head' }, h('h1', {}, title, em ? h('em', {}, em) : null), lead ? h('p', { class: 'lead' }, lead) : null); }
  function empty(emoji, text) { return h('div', { class: 'panel empty' }, h('span', { class: 'big' }, emoji), h('p', { class: 'muted' }, text)); }

  var STATUS = { submitted: '⏳ Waiting for review', changes_requested: '✏️ Changes requested', approved: '✅ Approved, ready to post', posted: '🎉 Posted' };
  function pill(s) { return h('span', { class: 'status ' + s }, STATUS[s] || s); }
  function nice(err) {
    var m = (err && (err.message || err.code || '')) + '';
    if (/bad-code/.test(m)) return 'That code did not work. Check it and try again.';
    if (/too-many-tries/.test(m)) return 'Too many tries. Please wait an hour and try again, or email support@glutea.app.';
    if (/Invalid login/i.test(m)) return 'That email and password do not match.';
    if (/Email not confirmed/i.test(m)) return 'Please confirm your email first. Check your inbox for the message we sent.';
    if (/already registered|already been registered/i.test(m)) return 'That email already has an account. Try signing in.';
    if (/rate limit|too many/i.test(m)) return 'Too many tries. Please wait a few minutes.';
    if (/password/i.test(m) && /characters|weak|short/i.test(m)) return 'Please use a longer password (at least 8 characters).';
    if (/token|expired|invalid/i.test(m)) return 'That code is wrong or has expired. Ask for a new one.';
    if (/row-level security|not-allowed|permission/i.test(m)) return 'That is not allowed right now.';
    return 'Something went wrong. Please try again, or email support@glutea.app.';
  }
  // Turns plain text into paragraphs, bullet lists and numbered lists (safe: only text nodes).
  function richText(text) {
    var box = h('div', { class: 'richtext' });
    String(text || '').split(/\n{2,}/).forEach(function (block) {
      var lines = block.split('\n').filter(function (l) { return l.trim() !== ''; });
      if (!lines.length) return;
      var bullets = lines.filter(function (l) { return /^- /.test(l); });
      var nums = lines.filter(function (l) { return /^\d+\. /.test(l); });
      if (bullets.length === lines.length) box.appendChild(h('ul', {}, lines.map(function (l) { return h('li', {}, l.slice(2)); })));
      else if (nums.length === lines.length) box.appendChild(h('ol', {}, lines.map(function (l) { return h('li', {}, l.replace(/^\d+\. /, '')); })));
      else if (bullets.length > 0 && lines[0].indexOf('- ') !== 0) {
        box.appendChild(h('p', {}, lines[0]));
        box.appendChild(h('ul', {}, lines.slice(1).map(function (l) { return h('li', {}, l.replace(/^- /, '')); })));
      } else box.appendChild(h('p', {}, lines.join(' ')));
    });
    return box;
  }
  function emojiFor(title) {
    var t = String(title).toLowerCase();
    var map = [['what glutea', '🍑'], ['look for', '🔎'], ['how a campaign', '🗺️'], ['one rule', '💖'], ['length', '⏱️'], ['hook', '🪝'], ['shot', '🎥'], ['health', '🩺'], ['disclosure', '🏷️'], ['draft', '📝']];
    for (var i = 0; i < map.length; i++) if (t.indexOf(map[i][0]) > -1) return map[i][1];
    return '✨';
  }

  // ---------- "seen" tracking so new answers from the owner show up as a badge ----------
  function seenMap() { try { return JSON.parse(localStorage.getItem('glutea-seen') || '{}'); } catch (e) { return {}; } }
  function markSeen(id) { try { var m = seenMap(); m[id] = new Date().toISOString(); localStorage.setItem('glutea-seen', JSON.stringify(m)); } catch (e) { /* fine */ } clearTimeout(seenTimer); seenTimer = setTimeout(function () { loadAttention().then(drawNav); }, 50); }
  var seenTimer = null;
  async function loadAttention() {
    attn = { n: 0, items: [], waiting: 0, dm: 0, dmAdmin: 0 };
    if (!user) return;
    try {
      var jobs = [];
      if (isAdmin) jobs.push(Promise.all([
        sb.from('submissions').select('id, status, superseded, created_at, draft_sent_at').eq('superseded', false),
        sb.from('submission_messages').select('submission_id, created_at').eq('from_admin', false).order('created_at', { ascending: false }).limit(500),
      ]).then(function (rs) {
        var seen = seenMap(), ids = {};
        (rs[0].data || []).forEach(function (v) {
          if (v.status !== 'submitted') return;
          var t = v.draft_sent_at || v.created_at, k = 'v:' + v.id;
          if (!seen[k] || new Date(t) > new Date(seen[k])) ids[v.id] = true;
        });
        var live = {}; (rs[0].data || []).forEach(function (v) { live[v.id] = true; });
        var done = {};
        (rs[1].data || []).forEach(function (m) {
          if (done[m.submission_id] || !live[m.submission_id]) return; done[m.submission_id] = true;
          var k = 'v:' + m.submission_id;
          if (!seen[k] || new Date(m.created_at) > new Date(seen[k])) ids[m.submission_id] = true;
        });
        attn.waiting = Object.keys(ids).length;
      }));
      if (isAdmin) jobs.push(sb.from('creator_dm').select('creator_id, from_admin, created_at').order('created_at', { ascending: false }).limit(1000).then(function (r) {
        var seen = seenMap(), done = {};
        (r.data || []).forEach(function (m) {
          if (done[m.creator_id]) return; done[m.creator_id] = true;
          var k = 'dm:' + m.creator_id;
          if (!m.from_admin && (!seen[k] || new Date(m.created_at) > new Date(seen[k]))) attn.dmAdmin++;
        });
      }));
      else jobs.push(sb.from('creator_dm').select('created_at').eq('from_admin', true).order('created_at', { ascending: false }).limit(1).then(function (r) {
        var m = (r.data || [])[0], seen = seenMap();
        if (m && (!seen.dm || new Date(m.created_at) > new Date(seen.dm))) attn.dm = 1;
      }));
      if (isMember()) {
        jobs.push(Promise.all([
          sb.from('submissions').select('id, number, status, superseded').eq('user_id', user.id),
          sb.from('submission_messages').select('submission_id, created_at').eq('from_admin', true),
        ]).then(function (rs) {
          var subs = rs[0].data || [], msgs = rs[1].data || [], seen = seenMap(), latest = {};
          msgs.forEach(function (m) { if (!latest[m.submission_id] || new Date(m.created_at) > new Date(latest[m.submission_id])) latest[m.submission_id] = m.created_at; });
          subs.forEach(function (s) {
            if (s.superseded) return;
            var unread = !!latest[s.id] && (!seen[s.id] || new Date(latest[s.id]) > new Date(seen[s.id]));
            var act = s.status === 'changes_requested' || s.status === 'approved';
            if (unread || act) { attn.n++; attn.items.push({ id: s.id, number: s.number, status: s.status, unread: unread }); }
          });
        }));
      }
      await Promise.all(jobs);
    } catch (e) { /* badges are a bonus */ }
  }
  function needsYou(id) { return attn.items.some(function (i) { return i.id === id; }); }

  // ---------- session ----------
  async function currentUid() { var s = (await sb.auth.getSession()).data.session; return s ? s.user.id : null; }
  async function loadUser() {
    var s = (await sb.auth.getSession()).data.session;
    user = s ? s.user : null;
    isAdmin = false; profile = null; campaigns = []; guideCache = {};
    loadedUid = user ? user.id : null;
    if (!user) return;
    var res = await Promise.all([
      sb.rpc('am_i_admin'),
      sb.from('creator_profiles').select('*').eq('user_id', user.id).maybeSingle(),
      sb.from('campaigns').select('*').order('created_at', { ascending: true }),
    ]);
    isAdmin = res[0].data === true;
    profile = res[1].data;
    campaigns = res[2].data || [];
    if (!profile) {
      var nm = clean((user.user_metadata && user.user_metadata.display_name) || (user.email || '').split('@')[0], 80) || 'Creator';
      var ins = await sb.from('creator_profiles').insert({ user_id: user.id, display_name: nm }).select().maybeSingle();
      profile = ins.data || { display_name: nm };
    }
    if (!curId || !campaigns.some(function (x) { return x.id === curId; })) curId = campaigns.length ? campaigns[0].id : null;
  }
  async function refreshCampaigns() {
    var c = await sb.from('campaigns').select('*').order('created_at', { ascending: true });
    campaigns = c.data || campaigns;
  }
  function curCampaign() { return campaigns.filter(function (c) { return c.id === curId; })[0] || null; }
  function isMember() { return campaigns.length > 0; }

  function drawNav() {
    navEl.textContent = '';
    if (!user) {
      navEl.appendChild(h('a', { class: 'pill-btn', href: '#/signin' }, 'Sign in'));
      navEl.appendChild(h('a', { class: 'pill-btn on', href: '#/signup' }, '✨ Create account'));
      return;
    }
    if (isMember()) navEl.appendChild(h('a', { class: 'pill-btn', href: '#/hub' }, '💗 My campaign', attn.n ? h('span', { class: 'dot' }, String(attn.n)) : null));
    if (!isAdmin) navEl.appendChild(h('a', { class: 'pill-btn', href: '#/profile' }, '🙋‍♀️ My profile'));
    if (!isAdmin) navEl.appendChild(h('a', { class: 'pill-btn', href: '#/messages' }, '💬 Messages', attn.dm ? h('span', { class: 'dot' }, '1') : null));
    if (isAdmin) navEl.appendChild(h('a', { class: 'pill-btn', href: '#/admin' }, '👑 Owner', attn.waiting + attn.dmAdmin ? h('span', { class: 'dot' }, String(attn.waiting + attn.dmAdmin)) : null));
    navEl.appendChild(h('button', { class: 'pill-btn', type: 'button', onclick: async function () { await sb.auth.signOut(); user = null; isAdmin = false; campaigns = []; loadedUid = null; attn = { n: 0, items: [], waiting: 0, dm: 0, dmAdmin: 0 }; drawNav(); go('#/'); } }, 'Sign out'));
  }

  // ---------- router ----------
  var routing = 0;
  async function route() {
    var my = ++routing;
    barStart();
    clearTimeout(skTimer);
    skTimer = setTimeout(skeleton, 150);
    var hash = location.hash || '#/';
    if (/access_token|refresh_token|type=recovery|error_description/.test(hash)) { hash = '#/'; history.replaceState(null, '', location.pathname); }
    var parts = hash.replace(/^#\/?/, '').split('/');
    var page = parts[0] || '';
    curPage = page;
    try {
      var uid = await currentUid();
      if (uid !== loadedUid || (uid && !profile)) await loadUser();
      if (my !== routing) return;
      await loadAttention();
      if (my !== routing) return;
      drawNav();
      if (recovering && user) await viewNewPassword();
      else if (page === 'signin') viewSignIn();
      else if (page === 'signup') viewSignUp();
      else if (page === 'reset') viewReset();
      else if (!user) viewLanding();
      else if (page === 'join') await viewJoin();
      else if (page === 'messages') await viewMessages();
      else if (page === 'profile') await viewProfile();
      else if (page === 'hub') await viewHub(parts[1] || 'brief');
      else if (page === 'new') viewNewVideo();
      else if (page === 'video') await viewVideo(parts[1]);
      else if (page === 'admin') { if (isAdmin) await viewAdmin(parts[1] || 'review', parts[2]); else go('#/'); }
      else if (isMember()) go('#/hub');
      else await viewJoin();
    } catch (e) {
      render(note('Something went wrong loading this page. Please refresh, or email support@glutea.app.', 'err'));
    } finally {
      if (my === routing) { clearTimeout(skTimer); barDone(); }
    }
  }

  // ---------- public landing + application ----------
  function viewLanding() {
    var slot = h('div', {});
    var f = h('form', { onsubmit: async function (ev) {
      ev.preventDefault();
      var btn = f.querySelector('button.btn'); busy(btn, true, 'Sending…'); setNote(slot, '');
      if (f.hp.value) { busy(btn, false, 'Send my application 💌'); return; }
      var row = {
        name: clean(f.nm.value, 120), email: clean(f.em.value, 254), instagram: clean(f.ig.value, 80) || null, tiktok: clean(f.tt.value, 80) || null,
        followers: clean(f.fo.value, 40) || null, location: clean(f.lo.value, 120) || null, about: clean(f.ab.value, 1500) || null,
      };
      var r = await sb.from('creator_applications').insert(row);
      if (r.error) { setNote(slot, 'We could not send that. Please check your name and email, or email support@glutea.app.', 'err'); busy(btn, false, 'Send my application 💌'); return; }
      f.reset(); busy(btn, false, 'Send my application 💌');
      setNote(slot, '🎉 Thank you! We got your application and will get back to you within 2 to 3 days to let you know if we would like you on this campaign or one coming up.', 'ok');
    } },
      h('div', { class: 'row' }, field('Your name', h('input', { name: 'nm', required: true, maxlength: 120, autocomplete: 'name' })), field('Email', h('input', { name: 'em', type: 'email', required: true, maxlength: 254, autocomplete: 'email' }))),
      h('div', { class: 'row' }, field('📸 Instagram handle', h('input', { name: 'ig', maxlength: 80, placeholder: '@yourname' })), field('🎵 TikTok handle', h('input', { name: 'tt', maxlength: 80, placeholder: '@yourname (optional)' }))),
      h('div', { class: 'row' }, field('Followers (about)', h('input', { name: 'fo', maxlength: 40, placeholder: 'for example 5K' })), field('📍 Where do you live?', h('input', { name: 'lo', maxlength: 120, placeholder: 'City, state' }))),
      field('Tell us about you', h('textarea', { name: 'ab', maxlength: 1500, placeholder: 'What do you post? How do you train? Anything else we should know.' })),
      h('div', { class: 'hp', 'aria-hidden': 'true' }, h('input', { name: 'hp', tabindex: '-1', autocomplete: 'off' })),
      h('button', { class: 'btn', type: 'submit' }, 'Send my application 💌'));
    function step(em, title, text) { return h('div', { class: 'step' }, h('div', { class: 'em' }, em), h('b', {}, title), h('span', { class: 't' }, text)); }
    render(
      h('section', { class: 'hero' },
        h('span', { class: 'float a' }, '💗'), h('span', { class: 'float b' }, '🍑'), h('span', { class: 'float c' }, '✨'), h('span', { class: 'float d' }, '🔥'),
        h('h1', {}, 'Glutea ', h('em', {}, 'Creators')),
        h('p', {}, 'Make real, honest Reels about training your glutes with Glutea, the glute app made for women. Get paid for content that already feels like you.'),
        h('p', {}, h('a', { class: 'btn', href: '#/signup' }, '✨ Create account'), ' ', h('a', { class: 'pill-btn', href: '#/signin' }, 'Sign in'))),
      h('div', { class: 'perks' }, h('span', { class: 'chip' }, '💸 Paid per Reel'), h('span', { class: 'chip' }, '🎁 Free Glutea membership'), h('span', { class: 'chip' }, '🎬 Your voice, your style'), h('span', { class: 'chip' }, '💌 Clear feedback')),
      h('h2', {}, '🗺️ How it works'),
      h('div', { class: 'steps' },
        step('🔑', 'Join', 'Create an account and enter your campaign code, or apply below.'),
        step('📖', 'Learn', 'Read the brief and guide: hooks, ideas and the simple rules.'),
        step('💌', 'Send a draft', 'Share a link to your video. We reply with feedback.'),
        step('🎉', 'Post and get paid', 'Post as a Collab with @glutea.app and we pay after approval.')),
      h('div', { class: 'panel pink' },
        h('h2', {}, '🙋‍♀️ Already part of a campaign?'),
        h('p', {}, 'Create your account, then enter the campaign code we sent you. Your brief, guide, drafts and feedback all live here.'),
        h('p', {}, h('a', { class: 'btn', href: '#/signup' }, 'Create account'))),
      h('div', { class: 'panel' },
        h('h2', {}, '💌 Want to become a Glutea creator?'),
        h('p', { class: 'muted' }, 'Tell us about you and your Instagram and TikTok. We reply within 2 to 3 days. Glutea is in the United States for now, so we are looking for creators with US audiences. Small accounts are welcome.'),
        f, slot),
      h('p', { class: 'note' }, 'Glutea is for general fitness and education. It is not medical advice. Paid partnerships are always clearly labeled.'));
  }

  // ---------- auth ----------
  function viewSignIn() {
    var slot = h('div', {});
    var f = h('form', { onsubmit: async function (ev) {
      ev.preventDefault(); var btn = f.querySelector('button.btn'); busy(btn, true, 'Signing in…'); setNote(slot, '');
      var r = await sb.auth.signInWithPassword({ email: clean(f.em.value, 254), password: f.pw.value });
      if (r.error) { setNote(slot, nice(r.error), 'err'); busy(btn, false, 'Sign in'); return; }
      go('#/');
    } },
      field('Email', h('input', { name: 'em', type: 'email', required: true, autocomplete: 'email' })),
      field('Password', h('input', { name: 'pw', type: 'password', required: true, autocomplete: 'current-password' })),
      h('button', { class: 'btn', type: 'submit' }, 'Sign in'));
    render(pageHead('👋 Welcome ', 'back'),
      h('div', { class: 'panel' }, f, slot, h('p', { class: 'small' }, h('a', { href: '#/reset' }, 'Forgot your password?'), ' · ', h('a', { href: '#/signup' }, 'Create account'))));
  }

  function viewSignUp() {
    var slot = h('div', {});
    var f = h('form', { onsubmit: async function (ev) {
      ev.preventDefault(); var btn = f.querySelector('button.btn'); busy(btn, true, 'Creating…'); setNote(slot, '');
      if (f.pw.value.length < 8) { setNote(slot, 'Please use a password with at least 8 characters.', 'err'); busy(btn, false, 'Create account'); return; }
      var email = clean(f.em.value, 254);
      var r = await sb.auth.signUp({ email: email, password: f.pw.value, options: { data: { display_name: clean(f.nm.value, 80) }, emailRedirectTo: PORTAL_URL } });
      if (r.error) { setNote(slot, nice(r.error), 'err'); busy(btn, false, 'Create account'); return; }
      if (r.data.session) { go('#/'); return; }
      pendingVerify = { email: email, type: 'signup' };
      viewVerify();
    } },
      field('Your name', h('input', { name: 'nm', required: true, maxlength: 80, autocomplete: 'name' })),
      field('Email', h('input', { name: 'em', type: 'email', required: true, autocomplete: 'email' })),
      field('Password', h('input', { name: 'pw', type: 'password', required: true, minlength: 8, autocomplete: 'new-password' }), 'At least 8 characters.'),
      h('button', { class: 'btn', type: 'submit' }, 'Create account'));
    render(pageHead('✨ Create your ', 'account', 'After you sign in you can enter your campaign code.'),
      h('div', { class: 'panel' }, f, slot,
        h('p', { class: 'small' }, 'By creating an account you agree to the ', h('a', { href: '/creators/privacy/' }, 'creator privacy notice'), ' and our ', h('a', { href: '/terms/' }, 'terms'), '. Already have one? ', h('a', { href: '#/signin' }, 'Sign in'))));
  }

  // Confirms an email with the code (or the link) that was just sent, or finishes a password reset.
  function viewVerify() {
    var slot = h('div', {});
    var isReset = pendingVerify && pendingVerify.type === 'recovery';
    var f = h('form', { onsubmit: async function (ev) {
      ev.preventDefault(); var btn = f.querySelector('button.btn'); busy(btn, true, 'Checking…'); setNote(slot, '');
      if (isReset && f.pw.value.length < 8) { setNote(slot, 'Please use a password with at least 8 characters.', 'err'); busy(btn, false, 'Continue'); return; }
      var r = await sb.auth.verifyOtp({ email: pendingVerify.email, token: clean(f.code.value, 20).replace(/\s/g, ''), type: pendingVerify.type });
      if (r.error) { setNote(slot, nice(r.error), 'err'); busy(btn, false, 'Continue'); return; }
      if (isReset) {
        var u = await sb.auth.updateUser({ password: f.pw.value });
        if (u.error) { setNote(slot, nice(u.error), 'err'); busy(btn, false, 'Continue'); return; }
      }
      pendingVerify = null; go('#/');
    } },
      field('Code from the email', h('input', { name: 'code', required: true, inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 20 })),
      isReset ? field('New password', h('input', { name: 'pw', type: 'password', required: true, minlength: 8, autocomplete: 'new-password' }), 'At least 8 characters.') : null,
      h('button', { class: 'btn', type: 'submit' }, 'Continue'));
    render(pageHead('📬 Check your ', 'email'),
      h('div', { class: 'panel' },
        h('p', {}, 'We sent a message to ', h('b', {}, pendingVerify.email), '. If it has a button or link, tap that. If it has a code, enter it below.'), f, slot,
        h('p', { class: 'small' }, 'Nothing arrived? Check spam, or email support@glutea.app.')));
  }

  function viewNewPassword() {
    var slot = h('div', {});
    var f = h('form', { onsubmit: async function (ev) {
      ev.preventDefault(); var btn = f.querySelector('button.btn'); busy(btn, true, 'Saving…'); setNote(slot, '');
      if (f.pw.value.length < 8) { setNote(slot, 'Please use a password with at least 8 characters.', 'err'); busy(btn, false, 'Save password'); return; }
      var u = await sb.auth.updateUser({ password: f.pw.value });
      if (u.error) { setNote(slot, nice(u.error), 'err'); busy(btn, false, 'Save password'); return; }
      recovering = false; go('#/');
    } }, field('New password', h('input', { name: 'pw', type: 'password', required: true, minlength: 8, autocomplete: 'new-password' }), 'At least 8 characters.'), h('button', { class: 'btn', type: 'submit' }, 'Save password'));
    render(pageHead('🔐 Choose a new ', 'password'), h('div', { class: 'panel' }, f, slot));
  }

  function viewReset() {
    var slot = h('div', {});
    var f = h('form', { onsubmit: async function (ev) {
      ev.preventDefault(); var btn = f.querySelector('button.btn'); busy(btn, true, 'Sending…'); setNote(slot, '');
      var email = clean(f.em.value, 254);
      var r = await sb.auth.resetPasswordForEmail(email, { redirectTo: PORTAL_URL });
      if (r.error) { setNote(slot, nice(r.error), 'err'); busy(btn, false, 'Send reset email'); return; }
      pendingVerify = { email: email, type: 'recovery' };
      viewVerify();
    } },
      field('Email', h('input', { name: 'em', type: 'email', required: true, autocomplete: 'email' })),
      h('button', { class: 'btn', type: 'submit' }, 'Send reset email'));
    render(pageHead('🔑 Reset your ', 'password'),
      h('div', { class: 'panel' }, h('p', {}, 'Enter your email. We will send you a link or code to choose a new password.'), f, slot,
        h('p', { class: 'small' }, h('a', { href: '#/signin' }, 'Back to sign in'))));
  }

  // ---------- signed in, no campaign yet ----------
  async function guideBlock(onlyOverview) {
    var key = onlyOverview ? 'o' : 'a';
    var rows = guideCache[key];
    if (!rows) {
      var q = sb.from('guide_sections').select('*').order('sort', { ascending: true });
      if (onlyOverview) q = q.eq('tier', 'overview');
      rows = (await q).data || [];
      guideCache[key] = rows;
    }
    var box = h('div', {});
    rows.forEach(function (s, i) {
      var d = h('details', { class: 'sec' }, h('summary', {}, h('span', { class: 'ic' }, emojiFor(s.title)), s.title), richText(s.body));
      if (onlyOverview || i === 0) d.setAttribute('open', '');
      box.appendChild(d);
    });
    return box;
  }

  async function viewJoin() {
    var slot = h('div', {});
    var f = h('form', { onsubmit: async function (ev) {
      ev.preventDefault(); var btn = f.querySelector('button.btn'); busy(btn, true, 'Checking…'); setNote(slot, '');
      var r = await sb.rpc('join_campaign', { p_code: clean(f.code.value, 40) });
      if (r.error) { setNote(slot, nice(r.error), 'err'); busy(btn, false, 'Join campaign 🎉'); return; }
      curId = r.data; await loadUser(); drawNav(); go('#/hub');
    } },
      field('Campaign code', h('input', { name: 'code', required: true, maxlength: 40, autocapitalize: 'characters', autocomplete: 'off', placeholder: 'Enter your code' })),
      h('button', { class: 'btn', type: 'submit' }, 'Join campaign 🎉'));
    var guide = await guideBlock(true);
    render(h('section', { class: 'hero' },
        h('span', { class: 'float a' }, '💗'), h('span', { class: 'float b' }, '🍑'), h('span', { class: 'float c' }, '✨'), h('span', { class: 'float d' }, '🔥'),
        h('h1', {}, 'Welcome, ', h('em', {}, (profile && profile.display_name) || 'creator'), ' 👋'),
        h('p', {}, 'Enter the campaign code we sent you to open your campaign.')),
      h('div', { class: 'panel' }, f, slot, h('p', { class: 'small' }, 'No code yet? We are always looking for new creators. ', h('a', { href: '#/' }, 'Apply on the Creators page'), ' and we will get back to you in 2 to 3 days.')),
      h('h2', {}, '📖 A quick overview'), guide);
  }

  // ---------- creator hub ----------
  function attentionBanner() {
    if (!attn.items.length) return null;
    var it = attn.items[0];
    var text = it.status === 'changes_requested' ? '✏️ Video ' + it.number + ' needs a few changes.' :
      it.status === 'approved' ? '🎉 Video ' + it.number + ' is approved. Time to post it!' : '💌 You have a new message on video ' + it.number + '.';
    if (attn.items.length > 1) text += ' (+' + (attn.items.length - 1) + ' more)';
    return h('div', { class: 'alert' }, h('span', { class: 'big' }, '🔔'), h('span', {}, text), h('a', { class: 'pill-btn on', href: attn.items.length === 1 ? '#/video/' + it.id : '#/hub/videos' }, 'Open'));
  }

  async function viewHub(tab) {
    var c = curCampaign();
    if (!c) return viewJoin();
    var tabs = h('div', { class: 'tabs' },
      [['brief', '📋 Brief'], ['guide', '💡 Guide'], ['app', '📱 The app'], ['videos', '🎬 My videos']].map(function (t) {
        return h('a', { class: 'pill-btn' + (tab === t[0] ? ' on' : ''), href: '#/hub/' + t[0] }, t[1], t[0] === 'videos' && attn.n ? h('span', { class: 'dot' }, String(attn.n)) : null);
      }));
    var head = h('header', { class: 'page page-head' }, h('h1', {}, '💗 ', c.name),
      campaigns.length > 1 ? h('p', {}, campaigns.map(function (x) { return h('button', { class: 'pill-btn' + (x.id === curId ? ' on' : ''), type: 'button', onclick: function () { curId = x.id; route(); } }, x.name); })) : null);
    var banner = attentionBanner();
    if (tab === 'guide') {
      return render(head, banner, tabs, await guideBlock(false));
    }
    if (tab === 'app') return render(head, banner, tabs, appTour());
    if (tab === 'videos') {
      var r = await sb.from('submissions').select('*').eq('campaign_id', c.id).eq('user_id', user.id).order('number', { ascending: true }).order('created_at', { ascending: true });
      var list = r.data || [];
      return render(head, banner, tabs,
        h('p', {}, h('a', { class: 'btn', href: '#/new' }, '🎬 New video')),
        list.filter(function (x) { return !x.superseded; }).length ? h('div', { class: 'list' }, list.filter(function (x) { return !x.superseded; }).sort(function (a, b) { return (a.draft_sent_at || a.created_at) < (b.draft_sent_at || b.created_at) ? 1 : -1; }).map(function (s) {
          return h('a', { class: 'item', href: '#/video/' + s.id }, h('span', {}, h('b', {}, vidName(s) + ' · ' + (s.platform === 'tiktok' ? '🎵 TikTok' : '📸 Instagram')), h('span', { class: 'sub' }, 'Video ' + s.number + ' · ' + sentLine(s))), h('span', { class: 'right' }, needsYou(s.id) ? h('span', { class: 'dot' }, '!') : null, pill(s.status)));
        })) : empty('🎥', 'No videos yet. When your first draft is ready, tap New video and paste a link to it.'));
    }
    // brief
    render(head, banner, tabs,
      h('div', { class: 'panel' },
        c.summary ? h('p', { class: 'lead' }, c.summary) : null,
        h('div', { class: 'chips' }, c.suggested_length ? h('span', { class: 'chip' }, '⏱️ ' + c.suggested_length) : null, c.due_note ? h('span', { class: 'chip' }, '📅 ' + c.due_note) : null),
        c.brief ? richText(c.brief) : null),
      h('div', { class: 'panel pink thanks' },
        h('h2', {}, '💗 Thank you for being here'),
        h('p', { class: 'lead' }, 'You are helping us launch Glutea, a small, independent app built for women who want to train smarter, with a focus on glutes, and understand their bodies. Thank you for the time and care you put into your content. It means a lot to us.'),
        h('ul', {}, [
          h('li', {}, h('b', {}, 'Where this is going. '), 'We are building Glutea in the open, with real women using it. What you create is the first look many people will get of the app, and your honest take shapes how we grow.'),
          h('li', {}, h('b', {}, 'Future campaigns. '), 'If this campaign goes well, we plan to keep working with the creators who made it great, with more Reels, longer partnerships and first pick of new collabs. We cannot promise anything yet, but we remember who showed up.'),
          h('li', {}, h('b', {}, 'Your own code. '), 'We are working on personal creator codes. When someone downloads the app and uses your code, you could earn a share of the sale. This is not set in stone yet, and we will share the details with you before anything starts.')]),
        h('p', {}, 'Make it yours, make it real, and have fun with it. We cannot wait to see it. 🍑')),
      h('div', { class: 'callout' }, h('b', { class: 't' }, '⚠️ Before you film'), h('p', {}, 'Read the Guide, especially the health and disclosure rules. If you are not sure about something, send us your draft and ask.')),
      h('p', {}, h('a', { class: 'btn', href: '#/hub/guide' }, '💡 Open the guide'), ' ', h('a', { class: 'pill-btn', href: '#/new' }, 'Send a draft')),
      reelTips());
  }


  // Optional video lesson, played right on the page. Nothing from YouTube loads until she taps play.
  function reelTips() {
    var VID = 's8602PzsUtE';
    var wrap = h('div', { class: 'video-wrap' });
    function cover() {
      wrap.textContent = '';
      wrap.appendChild(h('button', { class: 'video-cover', type: 'button', 'aria-label': 'Play the video: Reel tips', onclick: function () { play(0); } },
        h('img', { src: '/assets/wordmark.png', alt: 'Glutea' }),
        h('span', { class: 'play' }, '▶'),
        h('span', { class: 'cap' }, 'Watch now for more tips')));
    }
    function play(start) {
      wrap.textContent = '';
      wrap.appendChild(h('iframe', {
        src: 'https://www.youtube-nocookie.com/embed/' + VID + '?rel=0&autoplay=1&start=' + start,
        title: 'Why some Instagram Reels explode (and most do not)',
        allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen', allowfullscreen: true,
        referrerpolicy: 'strict-origin-when-cross-origin' }));
    }
    cover();
    return h('div', { class: 'panel' },
      h('h2', {}, '🎥 Optional: tips for Reels that get seen'),
      h('p', {}, 'Not sure how to make your Reel stand out? This video explains why some Instagram Reels take off and most do not: hooking people in the first seconds, starting a conversation, and why videos work. It is not required. It is just here if you want some guidance before you film.'),
      h('p', {}, h('b', {}, 'Short on time? '), 'The most useful part starts at about 18:00, where she explains the three moments every strong video has: ', h('b', {}, 'hook, itch and payoff'), '. About 6 minutes.'),
      h('p', {}, h('button', { class: 'btn', type: 'button', onclick: function () { play(1076); } }, '⏩ Play the 3 key moments (from 18:00)'), ' ',
        h('button', { class: 'pill-btn', type: 'button', onclick: function () { play(0); } }, '▶️ Play the whole video')),
      wrap,
      h('p', {}, h('a', { class: 'pill-btn', href: 'Glutea-Reel-Tips.pdf', target: '_blank', rel: 'noopener' }, '📄 Or read the 3-minute summary (PDF)'), ' ',
        h('a', { class: 'small', href: 'https://www.youtube.com/watch?v=' + VID + '&t=1076s', target: '_blank', rel: 'noopener noreferrer' }, 'Open on YouTube instead')),
      h('p', { class: 'small' }, 'Playing the video loads it from YouTube. These are one creator\'s views, not guarantees. Our health and disclosure rules in the Guide still apply, including no weight-loss or medical claims.'));
  }


  // ---------- "The app" tab: what is free, what is behind membership, and what to film ----------
  var APP_SCREENS = [
    { sec: 'free', img: 'today', tag: 'Free', title: 'Your workout, ready', see: 'The Today screen: a glute workout ready to start, a quote of the day, and quick check-ins for sleep, mind, body, fuel and training.',
      free: 'Your first workout each week is free, at the gym or at home. No account needed.',
      ideas: ['"Open Glutea with me": show the screen, tap Start workout, film your first set.', 'A 5-minute glute session with the "just 5 minutes" button.'] },
    { sec: 'free', img: 'workout', h: 578, tag: 'Free', title: 'Log every set', see: 'Inside a workout: how you feel today, each exercise with a Watch button for the how-to video, sets and reps, and "Log weight" so your numbers are saved.',
      free: 'Free for your first workout. Members get this for every training day, plus the plate calculator button (top right).',
      ideas: ['Film a set, then log the weight on screen.', '"Stop about 3 reps before you can\'t do another": show how the app coaches effort.'] },
    { sec: 'free', img: 'cycle', tag: 'Free', title: 'Train with your cycle (optional)', see: 'Cycle Sync: your cycle day and phase, a heads-up before your period, a quick way to log how you feel, and a recovery check that can suggest an easier day.',
      free: 'Cycle and period tracking with phases is free. It is optional, so the app works whether or not you track a cycle.',
      ideas: ['"How I train in each phase": your own experience, in your words.', 'A day your body asked for an easier session, and what you did.'] },
    { sec: 'free', img: 'progress', tag: 'Free', title: 'Celebrate every win', see: 'Progress: your level, streaks, workouts done, personal records, plus weight and lift tracking.',
      free: 'Progress tracking is free.',
      ideas: ['Your streak, level and best lifts after a few weeks.', 'Logging a heavy set and seeing the personal record appear.'] },
    { sec: 'free', img: 'ask', tag: 'Free + Membership', title: 'Ask anything', see: 'A friendly assistant for training, recovery and cycle questions, in English or Spanish, typing or talking. A switch lets it use your recent logs and workouts.',
      free: 'A few questions a week are free. Members get up to 30 a day.',
      ideas: ['Ask it real questions on camera ("How do I grow my glutes faster?", "Should I train on my period?") and react to the answer.', 'Say it is general information, not medical advice.'] },
    { sec: 'member', img: 'program', tag: 'Membership', title: 'A plan for every level', see: 'Your program: pick beginner, intermediate or advanced, gym, private gym or home, and your training days.',
      free: 'Free: the first workout. Membership: the whole plan, with a fresh routine every 2 weeks.',
      ideas: ['"My glute week in Glutea": show your plan and your days.', 'Gym or home: how the plan changes when you pick each.'] },
    { sec: 'member', img: 'plan', h: 578, tag: 'Membership', title: 'Every training day, planned', see: 'Your training days (you choose which) and every workout in the week: focus muscles, number of exercises, how long it takes, and sets and reps for each move with a Watch button.',
      free: 'Membership unlocks every training day. Free covers the first workout only.',
      ideas: ['Walk through your whole week: "Tuesday quads and hamstrings, Wednesday glutes..."', '"What a 4-day glute split looks like" using your own plan.'] },
    { sec: 'member', img: 'library', h: 578, tag: 'Membership', title: 'The exercise library', see: 'Every exercise grouped by muscle: glutes (43), hamstrings (39), quads (37), calves, inner and outer thighs, plus core, upper body and home. Filter by gear: bands, dumbbells, machines, cables, barbell or bodyweight.',
      free: 'Free shows a few top picks per muscle. Members get every exercise with how-to guides.',
      ideas: ['"Every glute exercise in one app": scroll the list and pick your favorites.', 'Pick a piece of gear (bands or dumbbells) and show what the app suggests.'] },
    { sec: 'member', img: 'learn', h: 578, tag: 'Membership', title: 'Build your own workout', see: 'The Learn tab: the coach builds a plan from a few questions, you can create your own workout and split, open the muscle guide, and find home workout gear with shopping links.',
      free: 'The muscle guide is free. The plan builder, your own workout builder and the home gear guide are for members.',
      ideas: ['"I built my own leg day in the app": show choosing the exercises.', 'Home gym haul: show the gear guide for a small budget setup.'] },
    { sec: 'member', img: 'ready', h: 578, tag: 'Membership', title: 'Ready-made home workouts', see: 'Full home workouts you can follow: glutes and legs, core, upper body, full body and quick sessions, each with minutes and number of moves.',
      free: 'Members only.',
      ideas: ['"A 25-minute no-gear glute workout" done with the app on screen.', 'A quick one on a busy day using the Quick category.'] },
    { sec: 'member', img: 'plate', h: 578, tag: 'Membership', title: 'Plate calculator', see: 'Type the weight you want to lift and it shows which plates go on each side of the bar, with a picture. Works in lb or kg and with different bars.',
      free: 'Members only.',
      ideas: ['"No more gym math": load the bar for hip thrusts using the screen.', 'Show a beginner loading a barbell for the first time.'] },
    { sec: 'member', img: 'insights', tag: 'Membership', title: 'See your patterns', see: 'Insights from your own logs: days logged, cycle length and workouts, so you can see how you feel in each phase.',
      free: 'Members only.',
      ideas: ['"What a month of logging showed me" using your own screen.', 'Your energy and training on different days of your cycle.'] },
    { sec: 'member', img: 'health', h: 578, tag: 'Membership', title: 'Health checks', see: 'Short question sets on topics like cycle changes, heavy periods, PMS, PCOS signs, thyroid signs and perimenopause. They look for common signs and are not a diagnosis.',
      free: 'Members only.',
      ideas: ['"Something I never knew to check": take one check on camera and share how it felt.', 'Always say: it is not a diagnosis, and talk to a doctor about any concern. Do not say the app detects or diagnoses a condition.'] },
    { sec: 'member', img: 'scan', h: 578, tag: 'Membership', title: 'Body scan', see: 'Three photos (front, side, back) give a rough range and your trend over time. Progress photos stay on the phone and are never uploaded.',
      free: 'Members only.',
      ideas: ['Show the privacy point: photos stay on your phone.', 'Describe it as an estimate, not a measurement, and never promise a result.'] }
  ];
  function appTour() {
    function tag(t) { return h('span', { class: 'tag ' + (t === 'Free' ? 'tag-free' : t === 'Membership' ? 'tag-member' : 'tag-both') }, t === 'Free' ? '✅ Free' : t === 'Membership' ? '⭐ Membership' : '✅ Free + ⭐ Membership'); }
    function shot(s) {
      return h('div', { class: 'panel shot', 'data-kind': s.tag === 'Free' ? 'free' : s.tag === 'Membership' ? 'member' : 'both' },
        h('img', { class: 'shot-img', src: 'app/' + s.img + '.jpg', alt: s.title + ' screen of the Glutea app', width: '280', height: String(s.h || 608), loading: 'lazy' }),
        h('div', { class: 'shot-body' },
          tag(s.tag), h('h3', {}, s.title),
          h('p', {}, s.see),
          h('p', { class: 'small' }, h('b', {}, 'Free or member: '), s.free),
          h('b', { class: 't' }, '🎬 Ideas'), h('ul', {}, s.ideas.map(function (x) { return h('li', {}, x); }))));
    }
    var shotsBox = h('div', { class: 'shots' },
      h('h2', { class: 'sec-h', 'data-head': '1' }, '✅ Start with the free parts'),
      APP_SCREENS.filter(function (s) { return s.sec === 'free'; }).map(shot),
      h('h2', { class: 'sec-h', 'data-head': '1' }, '⭐ What is behind membership'),
      h('p', { class: 'small', 'data-head': '1' }, 'These are the screens that make people want the full app. Show what each one does for you.'),
      APP_SCREENS.filter(function (s) { return s.sec === 'member'; }).map(shot));
    var countEl = h('span', { class: 'small' }, '');
    var btns = {};
    function applyFilter(f) {
      var n = 0;
      Array.prototype.forEach.call(shotsBox.children, function (el) {
        if (el.getAttribute('data-head')) { el.hidden = f !== 'all'; return; }
        var kind = el.getAttribute('data-kind');
        var show = f === 'all' || (f === 'free' && (kind === 'free' || kind === 'both')) || (f === 'member' && (kind === 'member' || kind === 'both'));
        el.hidden = !show; if (show) n++;
      });
      Object.keys(btns).forEach(function (k) { btns[k].className = 'pill-btn' + (k === f ? ' on' : ''); });
      countEl.textContent = n + ' screens';
    }
    var filterBar = h('div', { class: 'filterbar' },
      [['all', 'All'], ['free', '✅ Free'], ['member', '⭐ Membership']].map(function (x) {
        btns[x[0]] = h('button', { class: 'pill-btn', type: 'button', onclick: function () { applyFilter(x[0]); } }, x[1]);
        return btns[x[0]];
      }), countEl);
    applyFilter('all');
    return h('div', {},
      h('div', { class: 'panel pink' },
        h('h2', {}, '📱 Talking about the app'),
        h('p', { class: 'lead' }, 'Glutea is free to download, and you get a real workout for free. The rest of the plan and the extra tools are part of a membership. The strongest content shows the free part first, then the member screens that make people want more.'),
        h('div', { class: 'two' },
          h('div', {}, h('h3', {}, '✅ Free'), h('ul', {}, [
            'Download, no account needed', 'Your first workout each week (gym or home)', 'Cycle and period tracking with phases (optional)', 'Daily check-ins and the muscle guide', 'Progress tracking: streaks, levels and records', 'A few assistant questions each week'].map(function (x) { return h('li', {}, x); }))),
          h('div', {}, h('h3', {}, '⭐ Membership'), h('ul', {}, [
            'Every training day of your plan', 'All exercises, how-to guides and your own workout builder', 'Ready-made home workouts, the home gear guide and the plate calculator', 'Cycle insights and health checks', 'AI body scan (an estimate from photos)', 'Up to 30 assistant questions a day'].map(function (x) { return h('li', {}, x); }))),
        ),
        h('p', { class: 'small' }, 'New members may get a 7-day free trial (one per Apple ID). The price shown in the app is the real one, so please do not quote a price. You get a free membership, so use the member screens yourself.')),
      h('div', { class: 'callout' }, h('b', { class: 't' }, '🎯 A simple video shape'), h('p', {}, '1. Hook (one line). 2. Show the free part: open the app and start your workout. 3. Show one member screen and say what it does for you. 4. End with "free to download, the rest is in the membership."')),
      filterBar,
      shotsBox,
      h('p', { class: 'small' }, 'Need a different screen or a screen recording? ', h('a', { href: '#/messages' }, 'Message us'), ' and we will send it.'),
      h('div', { class: 'callout warn' }, h('b', { class: 't' }, '⚠️ Please keep it honest'), h('ul', {}, [
        'No medical claims: Glutea does not diagnose or treat anything, and the health checks and assistant are general information.',
        'No weight-loss promises or before and after claims. The body scan is an estimate.',
        'Cycle tracking is optional. Never suggest everyone needs it.',
        'Use the Collab and paid-partnership label on every post.'].map(function (x) { return h('li', {}, x); }))));
  }

  function viewNewVideo() {
    var c = curCampaign();
    if (!c) return viewJoin();
    var slot = h('div', {});
    var f = h('form', { onsubmit: async function (ev) {
      ev.preventDefault(); var btn = f.querySelector('button.btn'); busy(btn, true, 'Sending…'); setNote(slot, '');
      var link = clean(f.link.value, 600);
      if (!/^https?:\/\//i.test(link)) { setNote(slot, 'Please paste a full link that starts with https://', 'err'); busy(btn, false, 'Send draft 🚀'); return; }
      var r = await sb.from('submissions').insert({ campaign_id: c.id, user_id: user.id, number: parseInt(f.num.value, 10) || 1, title: clean(f.ttl.value, 80) || null, platform: f.pf.value, draft_url: link, draft_note: clean(f.nt.value, 1500) || null }).select().maybeSingle();
      if (r.error || !r.data) { setNote(slot, nice(r.error), 'err'); busy(btn, false, 'Send draft 🚀'); return; }
      notify('submitted', r.data.id);
      go('#/video/' + r.data.id);
    } },
      field('Name of this video', h('input', { name: 'ttl', type: 'text', required: true, maxlength: 80, placeholder: 'Example: My glute week, or Cycle tracking' }), 'A short name so we can tell your videos apart.'),
      h('div', { class: 'row' },
        field('Video number', h('input', { name: 'num', type: 'number', min: '1', max: '20', value: '1', required: true })),
        field('Platform', h('select', { name: 'pf' }, h('option', { value: 'instagram' }, '📸 Instagram Reel'), h('option', { value: 'tiktok' }, '🎵 TikTok')))),
      field('Link to your draft', h('input', { name: 'link', type: 'url', required: true, maxlength: 600, placeholder: 'https://…' }), 'Upload the video to iCloud, Google Drive or Dropbox, turn on link sharing, and paste the link.'),
      field('Notes for us', h('textarea', { name: 'nt', maxlength: 1500, placeholder: 'Caption idea, questions, anything you want us to look at.' })),
      h('button', { class: 'btn', type: 'submit' }, 'Send draft 🚀'));
    render(pageHead('🎬 Send a ', 'draft', 'We will review it and answer within about 3 days.'),
      h('div', { class: 'panel' }, f, slot), h('p', {}, h('a', { href: '#/hub/videos' }, '← Back to my videos')));
  }

  async function notify(kind, id) {
    try { await sb.functions.invoke('creator-notify', { body: { kind: kind, submission_id: id } }); } catch (e) { /* email is a bonus, the portal still shows everything */ }
  }

  async function notifyDm(creatorId) {
    try { await sb.functions.invoke('creator-notify', { body: { kind: 'dm', creator_id: creatorId } }); } catch (e) { /* email is a bonus */ }
  }

  // ---------- private one-on-one messages ----------
  async function viewMessages() {
    var r = await sb.from('creator_dm').select('*').eq('creator_id', user.id).order('created_at', { ascending: true });
    var ms = r.data || [];
    markSeen('dm');
    var slot = h('div', {});
    var f = h('form', { onsubmit: async function (ev) {
      ev.preventDefault(); var t = clean(f.msg.value, 2000); if (!t) return;
      var btn = f.querySelector('button.btn'); busy(btn, true, 'Sending…'); setNote(slot, '');
      var m = await sb.from('creator_dm').insert({ creator_id: user.id, from_admin: false, body: t });
      if (m.error) { setNote(slot, nice(m.error), 'err'); busy(btn, false, 'Send message'); return; }
      notifyDm(user.id); route();
    } }, field('Message to Glutea', h('textarea', { name: 'msg', maxlength: 2000, required: true, placeholder: 'Ask a question or share an update.' })), h('button', { class: 'btn', type: 'submit' }, 'Send message'));
    render(pageHead('💬 ', 'Messages', 'A private conversation between you and the Glutea team. We answer here and by email.'),
      h('div', { class: 'panel' }, ms.length ? thread(ms, false) : h('p', { class: 'muted' }, '💬 No messages yet. When we write to you, it will show up here and in your email.'), f, slot),
      isMember() ? h('p', {}, h('a', { href: '#/hub' }, '← Back to my campaign')) : null);
  }

  function thread(msgs, meIsAdmin) {
    return h('div', { class: 'thread' }, msgs.map(function (m) {
      var mine = meIsAdmin ? m.from_admin : !m.from_admin;
      return h('div', { class: 'bubble' + (mine ? ' me' : '') }, h('span', { class: 'who' }, (m.from_admin ? '💗 Glutea' : '🙋‍♀️ Creator') + ' · ' + fmtTime(m.created_at)), m.body);
    }));
  }

  async function viewVideo(id) {
    if (!id) return go('#/hub/videos');
    var rs = await Promise.all([
      sb.from('submissions').select('*').eq('id', id).eq('user_id', user.id).maybeSingle(),
      sb.from('submission_messages').select('*').eq('submission_id', id).order('created_at', { ascending: true }),
    ]);
    var s = rs[0].data;
    if (!s) return render(note('We could not find that video.', 'err'), h('p', {}, h('a', { href: '#/hub/videos' }, '← Back to my videos')));
    var ms = rs[1].data || [];
    markSeen(id);
    var slot = h('div', {});
    var action = null;

    if (s.status === 'changes_requested' && !s.superseded) {
      var f = h('form', { onsubmit: async function (ev) {
        ev.preventDefault(); var btn = f.querySelector('button.btn'); busy(btn, true, 'Sending…'); setNote(slot, '');
        var link = clean(f.link.value, 600);
        if (!/^https?:\/\//i.test(link)) { setNote(slot, 'Please paste a full link that starts with https://', 'err'); busy(btn, false, 'Send updated draft 🚀'); return; }
        var u = await sb.from('submissions').insert({ campaign_id: s.campaign_id, user_id: user.id, number: s.number, title: s.title, platform: s.platform, draft_url: link, draft_note: clean(f.nt.value, 1500) || null, previous_id: s.id }).select().maybeSingle();
        if (u.error || !u.data) { setNote(slot, nice(u.error), 'err'); busy(btn, false, 'Send updated draft 🚀'); return; }
        notify('submitted', u.data.id); go('#/video/' + u.data.id);
      } },
        h('h3', {}, '✏️ Send your updated draft'),
        field('Link to the new version', h('input', { name: 'link', type: 'url', required: true, maxlength: 600, value: s.draft_url })),
        field('What did you change?', h('textarea', { name: 'nt', maxlength: 1500 })),
        h('button', { class: 'btn', type: 'submit' }, 'Send updated draft 🚀'));
      action = h('div', { class: 'panel' }, f, slot);
    } else if (s.superseded) {
      action = h('div', { class: 'panel' }, h('p', { class: 'muted' }, '📁 This is an older version. You sent a newer one, so check your videos list for the latest.'));
    } else if (s.status === 'approved') {
      var f2 = h('form', { onsubmit: async function (ev) {
        ev.preventDefault(); var btn = f2.querySelector('button.btn'); busy(btn, true, 'Saving…'); setNote(slot, '');
        var link = clean(f2.pl.value, 600);
        if (!/^https?:\/\//i.test(link)) { setNote(slot, 'Please paste the full link to your post.', 'err'); busy(btn, false, 'I posted it 🎉'); return; }
        var u = await sb.from('submissions').update({ status: 'posted', posted_url: link }).eq('id', id);
        if (u.error) { setNote(slot, nice(u.error), 'err'); busy(btn, false, 'I posted it 🎉'); return; }
        route();
      } },
        h('h3', {}, '🎉 Approved! Post it, then paste the link'),
        h('p', { class: 'muted' }, 'Post as a Collab with @glutea.app, use the paid partnership label, and keep it live for at least 30 days.'),
        field('Link to your post', h('input', { name: 'pl', type: 'url', required: true, maxlength: 600, placeholder: 'https://www.instagram.com/reel/…' })),
        h('button', { class: 'btn', type: 'submit' }, 'I posted it 🎉'));
      action = h('div', { class: 'panel' }, f2, slot);
    } else if (s.status === 'posted') {
      var f3 = h('form', { onsubmit: async function (ev) {
        ev.preventDefault(); var btn = f3.querySelector('button.btn'); busy(btn, true, 'Saving…'); setNote(slot, '');
        var v = f3.vw.value === '' ? null : Math.max(0, parseInt(f3.vw.value, 10) || 0);
        var link = clean(f3.ins.value, 600) || null;
        if (link && !/^https?:\/\//i.test(link)) { setNote(slot, 'The insights link must start with https://', 'err'); busy(btn, false, 'Save numbers'); return; }
        var u = await sb.from('submissions').update({ views: v, insights_url: link }).eq('id', id);
        if (u.error) { setNote(slot, nice(u.error), 'err'); busy(btn, false, 'Save numbers'); return; }
        setNote(slot, '💗 Saved. Thank you!', 'ok'); busy(btn, false, 'Save numbers');
      } },
        h('h3', {}, '📈 Your numbers'),
        h('p', { class: 'muted' }, 'At day 30, add your view count and a link to a screenshot of your Instagram insights (upload it to iCloud, Drive or Dropbox and share the link). We use it to pay any view bonus.'),
        h('div', { class: 'row' }, field('Views at day 30', h('input', { name: 'vw', type: 'number', min: '0', value: s.views === null ? '' : s.views })), field('Insights screenshot link', h('input', { name: 'ins', type: 'url', maxlength: 600, value: s.insights_url || '' }))),
        h('button', { class: 'btn', type: 'submit' }, 'Save numbers'));
      action = h('div', { class: 'panel' }, h('p', {}, 'Your post: ', ext(s.posted_url)), f3, slot);
    }

    var reply = h('form', { onsubmit: async function (ev) {
      ev.preventDefault(); var t = clean(reply.msg.value, 2000); if (!t) return;
      var btn = reply.querySelector('button.btn'); busy(btn, true, 'Sending…');
      var m = await sb.from('submission_messages').insert({ submission_id: id, author_id: user.id, from_admin: false, body: t });
      if (m.error) { setNote(slot, nice(m.error), 'err'); busy(btn, false, 'Send message'); return; }
      notify('message', id);
      route();
    } }, field('Message to Glutea', h('textarea', { name: 'msg', maxlength: 2000, required: true })), h('button', { class: 'btn alt', type: 'submit' }, 'Send message'));

    render(h('header', { class: 'page page-head' }, h('h1', {}, '🎬 ', h('em', {}, vidName(s))), h('p', {}, pill(s.status), ' ', h('span', { class: 'muted' }, 'Video ' + s.number + ' · ' + (s.platform === 'tiktok' ? 'TikTok' : 'Instagram Reel') + ' · ' + sentLine(s)))),
      h('div', { class: 'panel' }, h('dl', { class: 'kv' }, h('dt', {}, 'Your draft'), h('dd', {}, ext(s.draft_url)), s.draft_note ? [h('dt', {}, 'Your note'), h('dd', {}, s.draft_note)] : null),
        ms.length ? thread(ms, false) : h('p', { class: 'muted' }, '💬 No messages yet. We will answer here and by email.'), reply),
      action, h('p', {}, h('a', { href: '#/hub/videos' }, '← Back to my videos')));
  }

  // ---------- owner ----------
  function genCode() {
    var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', out = '', buf = new Uint32Array(8);
    crypto.getRandomValues(buf);
    for (var i = 0; i < 8; i++) out += chars[buf[i] % chars.length];
    return out;
  }
  function adminCampaign() { return campaigns.filter(function (x) { return x.id === adminCampId; })[0] || campaigns[0] || null; }
  function campaignPicker() {
    var cur = adminCampaign();
    if (campaigns.length < 2) return null;
    return h('p', {}, campaigns.map(function (x) {
      return h('button', { class: 'pill-btn' + (cur && x.id === cur.id ? ' on' : ''), type: 'button', onclick: function () { adminCampId = x.id; route(); } }, x.name);
    }));
  }

  // ---------- my profile (photo, bio, handles, public Glutea Creators page) ----------
  var AVATAR_BASE = SUPABASE_URL + '/storage/v1/object/public/creator-avatars/';
  function avatarUrl(path) { return path ? AVATAR_BASE + encodeURI(path) : ''; }
  function cleanHandle(x) {
    x = (x || '').trim().replace(/^https?:\/\/(www\.)?(instagram\.com|tiktok\.com)\/(@)?/i, '').replace(/^@/, '').replace(/[\/?#].*$/, '');
    return /^[A-Za-z0-9._]{1,40}$/.test(x) ? x : '';
  }
  function squarePhoto(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () {
        var S = 480, c = document.createElement('canvas'); c.width = S; c.height = S;
        var side = Math.min(img.width, img.height), sx = (img.width - side) / 2, sy = (img.height - side) / 2;
        c.getContext('2d').drawImage(img, sx, sy, side, side, 0, 0, S, S);
        URL.revokeObjectURL(url);
        c.toBlob(function (b) { if (b) resolve(b); else reject(new Error('blob')); }, 'image/jpeg', 0.85);
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('decode')); };
      img.src = url;
    });
  }
  async function viewProfile(msg) {
    var fresh = (await sb.from('creator_profiles').select('*').eq('user_id', user.id).maybeSingle()).data;
    if (fresh) profile = fresh;
    var p = profile || {};
    var slot = h('div', {});
    var pending = null;
    var pic = h('div', { class: 'avatar-lg' });
    function showPic(src) { pic.textContent = ''; pic.appendChild(src ? h('img', { src: src, alt: 'Your photo' }) : h('span', {}, '🙋‍♀️')); }
    showPic(avatarUrl(p.avatar_path));
    var photoLabel = h('span', {}, p.avatar_path ? '📷 Change photo' : '📷 Add photo');
    var file = h('input', { type: 'file', accept: 'image/*', onchange: async function () {
      var fl = file.files && file.files[0]; if (!fl) return;
      try { pending = await squarePhoto(fl); showPic(URL.createObjectURL(pending)); photoLabel.textContent = '📷 Change photo'; setNote(slot, ''); }
      catch (e) { pending = null; setNote(slot, 'We could not read that photo. Please try a different one.', 'err'); }
    } });
    var status = p.show_public ? (p.approved ? '✅ You are showing on the Glutea Creators page.' : '⏳ Thank you! Glutea will look over your profile and approve it soon.') : 'Your profile is private right now. Only Glutea can see it.';
    var f = h('form', { onsubmit: async function (ev) {
      ev.preventDefault();
      var btn = f.querySelector('button.btn'); busy(btn, true, 'Saving…'); setNote(slot, '');
      function stop(text) { setNote(slot, text, 'err'); busy(btn, false, 'Save my profile 💗'); }
      var name = clean(f.nm.value, 80); if (!name) return stop('Please add your name.');
      var ig = f.ig.value.trim() ? cleanHandle(f.ig.value) : null, tt = f.tt.value.trim() ? cleanHandle(f.tt.value) : null;
      if ((f.ig.value.trim() && !ig) || (f.tt.value.trim() && !tt)) return stop('Handles can only use letters, numbers, dots and underscores, for example @yourname.');
      var path = p.avatar_path || null;
      if (pending) {
        var np = user.id + '/' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8) + '.jpg';
        var up = await sb.storage.from('creator-avatars').upload(np, pending, { contentType: 'image/jpeg', cacheControl: '31536000' });
        if (up.error) return stop('We could not upload that photo. Please try again.');
        path = np;
      }
      var u = await sb.from('creator_profiles').update({ display_name: name, bio: clean(f.bio.value, 200) || null, instagram: ig ? '@' + ig : null, tiktok: tt ? '@' + tt : null, avatar_path: path, show_public: f.share.checked }).eq('user_id', user.id).select().maybeSingle();
      if (u.error || !u.data) return stop('We could not save that. Please try again, or email support@glutea.app.');
      if (pending && p.avatar_path && p.avatar_path !== path) { try { await sb.storage.from('creator-avatars').remove([p.avatar_path]); } catch (e) { /* best effort */ } }
      profile = u.data;
      viewProfile('Saved! ' + (u.data.show_public ? 'Glutea will look over your profile and approve it before it shows.' : 'Your profile stays private.'));
    } },
      h('div', { class: 'profile-top' }, pic, h('label', { class: 'photo-btn' }, photoLabel, file), h('small', {}, 'A clear photo of you works best. It is cropped to a square.')),
      field('Your name', h('input', { name: 'nm', required: true, maxlength: 80, value: p.display_name || '' })),
      field('Short bio', h('textarea', { name: 'bio', maxlength: 200, rows: 3, placeholder: 'For example: Houston, glute training, gym girl and coffee lover.' }, p.bio || ''), 'Up to 200 characters.'),
      h('div', { class: 'row' }, field('📸 Instagram', h('input', { name: 'ig', maxlength: 80, placeholder: '@yourname', value: p.instagram || '' })), field('🎵 TikTok', h('input', { name: 'tt', maxlength: 80, placeholder: '@yourname (optional)', value: p.tiktok || '' }))),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'share', checked: !!p.show_public }),
        h('span', {}, 'I agree that Glutea may show my photo, name, bio and social handles on the public Glutea Creators page (glutea.app/glutea-creators), and may link to or show the Reels I post for Glutea there, along with their view counts. I can turn this off here at any time and it will come down. This is in addition to my creator agreement.')),
      h('button', { class: 'btn', type: 'submit' }, 'Save my profile 💗'));
    render(pageHead('🙋‍♀️ My ', 'profile', 'Add a photo and a short bio, and choose whether to be featured on the Glutea Creators page.'),
      msg ? note(msg, 'ok') : null,
      h('div', { class: 'panel pink' }, h('b', {}, status), p.show_public && p.approved ? h('span', {}, ' ', h('a', { href: '/glutea-creators/', target: '_blank', rel: 'noopener' }, 'See the page ↗')) : null),
      h('div', { class: 'panel' }, slot, f));
  }

  async function viewAdmin(tab, arg) {
    if (tab === 'video' && arg) return viewAdminVideo(arg);
    if (tab === 'creator' && arg) return viewAdminCreator(arg);
    if (tab === 'chat' && arg) return viewAdminChat(arg);
    var tabsDef = [['review', '🔍 Review'], ['messages', '💬 Messages'], ['apps', '📝 Applications'], ['people', '👯 Creators'], ['campaign', '🎯 Campaign'], ['showcase', '🌟 Creators page']];
    var tabs = h('div', { class: 'tabs' }, tabsDef.map(function (t) { return h('a', { class: 'pill-btn' + (tab === t[0] ? ' on' : ''), href: '#/admin/' + t[0] }, t[1], (t[0] === 'review' && attn.waiting) ? h('span', { class: 'dot' }, String(attn.waiting)) : (t[0] === 'messages' && attn.dmAdmin) ? h('span', { class: 'dot' }, String(attn.dmAdmin)) : null); }));
    var head = pageHead('👑 Owner ', 'screen');
    var c = adminCampaign();
    var slot = h('div', {});

    if (tab === 'messages') {
      var rs2 = await Promise.all([
        sb.rpc('admin_creators'),
        sb.from('creator_dm').select('creator_id, from_admin, body, created_at').order('created_at', { ascending: false }).limit(1000),
      ]);
      var people = rs2[0].data || [], last = {}, seen2 = seenMap();
      (rs2[1].data || []).forEach(function (m) { if (!last[m.creator_id]) last[m.creator_id] = m; });
      people.sort(function (a, b) {
        var la = last[a.user_id], lb = last[b.user_id];
        if (la && lb) return la.created_at < lb.created_at ? 1 : -1;
        if (la) return -1; if (lb) return 1;
        return a.created_at < b.created_at ? 1 : -1;
      });
      return render(head, tabs, h('p', { class: 'muted' }, 'Write to any creator one-on-one. They get an email and a notification in the portal.'),
        people.length ? broadcastPanel(people) : null,
        people.length ? h('div', { class: 'list' }, people.map(function (c2) {
          var l = last[c2.user_id], k = 'dm:' + c2.user_id;
          var unread = !!l && !l.from_admin && (!seen2[k] || new Date(l.created_at) > new Date(seen2[k]));
          var snippet = l ? (l.from_admin ? 'You: ' : '') + l.body.slice(0, 90) : 'No messages yet';
          return h('a', { class: 'item', href: '#/admin/chat/' + c2.user_id },
            h('span', {}, h('b', {}, c2.display_name || c2.email), h('span', { class: 'sub' }, c2.email, h('br'), statusLine(c2), h('br'), snippet)),
            h('span', { class: 'right' }, unread ? h('span', { class: 'dot' }, '!') : null, l ? h('span', { class: 'small' }, fmtDate(l.created_at)) : null));
        })) : empty('👯', 'No creator accounts yet.'));
    }

    if (tab === 'showcase') {
      var sp = (await sb.from('creator_profiles').select('*').eq('show_public', true).order('consent_at', { ascending: true })).data || [];
      var sslot = h('div', {});
      return render(head, tabs,
        h('p', { class: 'muted' }, 'Creators who ticked the box to appear on the public Glutea Creators page. Nothing shows until you approve it. If a creator changes their photo, name, bio or handles, it goes back to waiting.'),
        h('p', {}, h('a', { href: '/glutea-creators/', target: '_blank', rel: 'noopener' }, 'Open the public page ↗')),
        sslot,
        sp.length ? h('div', { class: 'list' }, sp.map(function (c3) {
          var btn = h('button', { class: 'pill-btn' + (c3.approved ? '' : ' on'), type: 'button', onclick: async function () {
            busy(btn, true);
            var r = await sb.rpc('admin_set_creator_approved', { p_user: c3.user_id, p_approved: !c3.approved });
            if (r.error) { busy(btn, false); setNote(sslot, nice(r.error), 'err'); return; }
            route();
          } }, c3.approved ? 'Hide from page' : 'Approve and show');
          return h('div', { class: 'item' },
            h('div', { class: 'avatar-sm' }, c3.avatar_path ? h('img', { src: avatarUrl(c3.avatar_path), alt: '' }) : h('span', {}, '🙋‍♀️')),
            h('span', { style: 'flex:1' }, h('b', {}, c3.display_name), h('span', { class: 'sub' }, (c3.instagram || '') + (c3.tiktok ? ' · ' + c3.tiktok : '')), h('span', { class: 'sub' }, c3.bio || 'No bio yet'),
              h('span', { class: 'sub' }, c3.approved ? '✅ Showing on the page' : '⏳ Waiting for your approval')),
            h('span', { class: 'right' }, btn));
        })) : empty('🌟', 'Nobody has opted in yet.'));
    }

    if (tab === 'apps') {
      var ap = (await sb.from('creator_applications').select('*').order('created_at', { ascending: false })).data || [];
      var list = ap.map(function (a) {
        var sel = h('select', { onchange: async function () { var u = await sb.from('creator_applications').update({ status: sel.value }).eq('id', a.id); setNote(slot, u.error ? nice(u.error) : 'Saved.', u.error ? 'err' : 'ok'); } },
          ['new', 'accepted', 'waitlist', 'declined'].map(function (o) { return h('option', { value: o, selected: o === a.status }, o); }));
        var notes = h('textarea', { maxlength: 2000, placeholder: 'Your notes' }); notes.value = a.admin_notes || '';
        return h('div', { class: 'panel' },
          h('h3', {}, a.name, ' ', h('span', { class: 'small' }, fmtDate(a.created_at))),
          reachOut(a),
          h('dl', { class: 'kv' }, h('dt', {}, 'Email'), h('dd', {}, a.email), h('dt', {}, 'Instagram'), h('dd', {}, socialLink(a.instagram, 'https://www.instagram.com/')), h('dt', {}, 'TikTok'), h('dd', {}, socialLink(a.tiktok, 'https://www.tiktok.com/@')),
            h('dt', {}, 'Followers'), h('dd', {}, a.followers || '-'), h('dt', {}, 'Location'), h('dd', {}, a.location || '-'), h('dt', {}, 'About'), h('dd', {}, a.about || '-')),
          h('div', { class: 'row' }, field('Status', sel), field('Notes', notes)),
          h('p', {}, h('button', { class: 'pill-btn', type: 'button', onclick: async function () { var u = await sb.from('creator_applications').update({ admin_notes: clean(notes.value, 2000) || null }).eq('id', a.id); setNote(slot, u.error ? nice(u.error) : 'Notes saved.', u.error ? 'err' : 'ok'); } }, 'Save notes')));
      });
      return render(head, tabs, slot, list.length ? list : empty('📭', 'No applications yet.'));
    }

    if (tab === 'people') {
      if (!c) return render(head, tabs, empty('🎯', 'No campaign yet.'));
      var mem = (await sb.rpc('admin_members', { p_campaign: c.id })).data || [];
      return render(head, tabs, campaignPicker(), slot, h('p', { class: 'muted' }, c.name + ': ' + mem.filter(function (m) { return m.status === 'active'; }).length + ' active'),
        mem.length ? h('div', { class: 'list' }, mem.map(function (m) {
          var b = h('button', { class: 'pill-btn', type: 'button', onclick: async function () {
            var u = await sb.from('campaign_members').update({ status: m.status === 'active' ? 'removed' : 'active' }).eq('campaign_id', c.id).eq('user_id', m.user_id);
            if (u.error) setNote(slot, nice(u.error), 'err'); else route();
          } }, m.status === 'active' ? 'Remove' : 'Restore');
          return h('div', { class: 'item' }, h('span', {}, h('b', {}, m.display_name || m.email), h('span', { class: 'sub' }, m.email + (m.instagram ? ' · ' + m.instagram : '') + ' · joined ' + fmtDate(m.joined_at))), b);
        })) : empty('👯', 'Nobody has joined yet.'));
    }

    if (tab === 'campaign') {
      var nf = h('form', { onsubmit: async function (ev) {
        ev.preventDefault(); var nb = nf.querySelector('button.btn'); busy(nb, true, 'Creating…');
        var name = clean(nf.cn.value, 120);
        if (!name) { busy(nb, false, 'Create campaign'); return; }
        var ins = await sb.from('campaigns').insert({ name: name, code: genCode(), summary: null, suggested_length: 'About 15 to 30 seconds works well for most Reels. This is only a suggestion.', due_note: 'Post within 30 days after we tell you the app is live.', brief: null }).select().maybeSingle();
        if (ins.error || !ins.data) { setNote(slot, nice(ins.error), 'err'); busy(nb, false, 'Create campaign'); return; }
        await refreshCampaigns(); adminCampId = ins.data.id; go('#/admin/campaign');
      } }, field('New campaign name', h('input', { name: 'cn', required: true, maxlength: 120, placeholder: 'GLUTEA Campaign 2' })), h('button', { class: 'btn', type: 'submit' }, 'Create campaign'));
      var newPanel = h('div', { class: 'panel' }, h('h3', {}, '🆕 Start a new campaign'), h('p', { class: 'small' }, 'It gets its own code. The guide and rules are shared by every campaign; you edit this campaign\'s brief below.'), nf);
      if (!c) return render(head, tabs, slot, newPanel);
      var f = h('form', { onsubmit: async function (ev) {
        ev.preventDefault(); var btn = f.querySelector('button.btn'); busy(btn, true, 'Saving…');
        var u = await sb.from('campaigns').update({ name: clean(f.nm.value, 120), summary: clean(f.su.value, 1000) || null, suggested_length: clean(f.sl.value, 200) || null, due_note: clean(f.dn.value, 400) || null, brief: clean(f.br.value, 6000) || null, active: f.ac.checked }).eq('id', c.id);
        if (!u.error) await refreshCampaigns();
        busy(btn, false, 'Save campaign'); setNote(slot, u.error ? nice(u.error) : '💗 Saved.', u.error ? 'err' : 'ok');
      } },
        field('Name', h('input', { name: 'nm', value: c.name, required: true, maxlength: 120 })),
        field('Summary', h('textarea', { name: 'su', maxlength: 1000 })),
        field('Suggested length', h('input', { name: 'sl', value: c.suggested_length || '', maxlength: 200 })),
        field('Timing note', h('input', { name: 'dn', value: c.due_note || '', maxlength: 400 })),
        field('Brief', h('textarea', { name: 'br', maxlength: 6000, style: 'min-height:200px' }), 'Blank line between paragraphs. Start lines with "- " for bullets.'),
        h('label', {}, h('span', {}, h('input', { name: 'ac', type: 'checkbox', checked: c.active, style: 'width:auto;margin-right:8px' }), 'Active (people can join with the code)')),
        h('button', { class: 'btn', type: 'submit' }, 'Save campaign'));
      f.su.value = c.summary || ''; f.br.value = c.brief || '';
      return render(head, tabs, campaignPicker(), h('div', { class: 'panel' }, h('h3', {}, '🔑 Campaign code'), h('p', {}, h('span', { class: 'copy' }, c.code), ' ',
        h('button', { class: 'pill-btn', type: 'button', onclick: function () { if (navigator.clipboard) navigator.clipboard.writeText(c.code).then(function () { setNote(slot, 'Code copied.', 'ok'); }, function () {}); } }, 'Copy'), ' ',
        h('button', { class: 'pill-btn', type: 'button', onclick: async function () {
          var u = await sb.from('campaigns').update({ code: genCode() }).eq('id', c.id);
          if (u.error) setNote(slot, nice(u.error), 'err'); else { await refreshCampaigns(); route(); }
        } }, 'Make a new code')),
        h('p', { class: 'small' }, 'Give this code only to creators who signed the agreement. They enter it after creating an account. A new code stops the old one from working for new people; creators already in the campaign stay in.')), h('div', { class: 'panel' }, f, slot), newPanel);
    }

    // review queue
    var rr = await Promise.all([
      sb.from('submissions').select('*').order('updated_at', { ascending: false }),
      sb.from('creator_profiles').select('user_id, display_name, instagram'),
    ]);
    var subs = rr[0].data || [], names = {};
    (rr[1].data || []).forEach(function (p) { names[p.user_id] = p; });
    var groups = {}, list = [];
    subs.forEach(function (s) { if (s.superseded) return; if (!groups[s.user_id]) { groups[s.user_id] = { uid: s.user_id, vids: [] }; list.push(groups[s.user_id]); } groups[s.user_id].vids.push(s); });
    list.forEach(function (g) {
      g.waiting = g.vids.filter(function (v) { return v.status === 'submitted'; }).length;
      g.changes = g.vids.filter(function (v) { return v.status === 'changes_requested'; }).length;
      g.approved = g.vids.filter(function (v) { return v.status === 'approved'; }).length;
      g.posted = g.vids.filter(function (v) { return v.status === 'posted'; }).length;
      g.latest = g.vids.reduce(function (m, v) { return v.updated_at > m ? v.updated_at : m; }, '');
    });
    list.sort(function (a, b) { return (b.waiting > 0) - (a.waiting > 0) || (b.changes > 0) - (a.changes > 0) || (a.latest < b.latest ? 1 : -1); });
    var waiting = subs.filter(function (s) { return s.status === 'submitted' && !s.superseded; }).length;
    render(head, tabs, h('p', { class: 'muted' }, waiting ? '⏳ ' + waiting + ' waiting for your review' : '✅ Nothing waiting for review.'),
      list.length ? h('div', { class: 'list' }, list.map(function (g) {
        var p = names[g.uid] || {};
        var bits = [];
        if (g.waiting) bits.push(g.waiting + ' waiting');
        if (g.changes) bits.push(g.changes + ' changes requested');
        if (g.approved) bits.push(g.approved + ' approved');
        if (g.posted) bits.push(g.posted + ' posted');
        return h('a', { class: 'item', href: '#/admin/creator/' + g.uid }, h('span', {}, h('b', {}, (p.display_name || 'Creator') + (p.instagram ? ' · ' + p.instagram : '')), h('span', { class: 'sub' }, g.vids.length + ' video' + (g.vids.length === 1 ? '' : 's') + ' · ' + bits.join(' · ') + ' · ' + fmtDate(g.latest))),
          h('span', { class: 'right' }, g.waiting ? h('span', { class: 'dot' }, String(g.waiting)) : null, g.waiting ? pill('submitted') : g.changes ? pill('changes_requested') : g.approved ? pill('approved') : pill('posted')));
      })) : empty('🎥', 'No videos yet.'));
  }

  // One message to many creators at once. Each creator gets it in their own private thread (and an email), so replies stay one-on-one.
  function broadcastPanel(people) {
    var boxes = {}, status = h('div', {}), count = h('span', { class: 'small' }, '0 selected'), armed = false;
    function chosen() { return people.filter(function (p) { return boxes[p.user_id].checked; }); }
    function refresh() { var n = chosen().length; count.textContent = n + ' selected'; armed = false; send.textContent = n ? 'Send to ' + n + ' creator' + (n === 1 ? '' : 's') : 'Send'; send.disabled = !n; }
    function setAll(fn) { people.forEach(function (p) { boxes[p.user_id].checked = fn(p); }); refresh(); }
    var rows = people.map(function (p) {
      var cb = h('input', { type: 'checkbox', style: 'width:auto;margin-right:8px', onchange: refresh }); boxes[p.user_id] = cb;
      return h('label', { class: 'item', style: 'cursor:pointer' }, h('span', {}, cb, h('b', {}, p.display_name || p.email), h('span', { class: 'sub' }, p.email + ' · ' + statusLine(p))));
    });
    var ta = h('textarea', { maxlength: 2000, style: 'min-height:130px', placeholder: 'Hi {name}, ...' });
    var send = h('button', { class: 'btn', type: 'button', disabled: true, onclick: async function () {
      var t = clean(ta.value, 2000), sel = chosen();
      if (!t) { setNote(status, 'Write a message first.', 'err'); return; }
      if (!sel.length) return;
      if (!armed) { armed = true; send.textContent = 'Tap again to confirm: send to ' + sel.length; setNote(status, 'Check the message and the names. Nothing is sent until you tap again.'); return; }
      busy(send, true, 'Sending…'); setNote(status, '');
      var okIds = [], failed = 0;
      for (var i = 0; i < sel.length; i++) {
        var first = ((sel[i].display_name || '').trim().split(/\s+/)[0]) || 'there';
        var body = t.replace(/\{name\}/gi, first).slice(0, 2000);
        var ins = await sb.from('creator_dm').insert({ creator_id: sel[i].user_id, from_admin: true, body: body });
        if (ins.error) { failed++; continue; }
        okIds.push(sel[i].user_id);
        await notifyDm(sel[i].user_id);
      }
      busy(send, false); refresh();
      if (okIds.length) { ta.value = ''; setAll(function () { return false; }); }
      setNote(status, 'Sent to ' + okIds.length + ' creator' + (okIds.length === 1 ? '' : 's') + (failed ? '. ' + failed + ' failed, try those again.' : '. Each one also gets an email.'), failed ? 'err' : 'ok');
    } }, 'Send');
    return h('div', { class: 'panel' },
      h('h3', {}, '📣 Send one message to several creators'),
      h('p', { class: 'small' }, 'Pick who gets it. Each creator receives it in her own private thread, so replies stay one-on-one. Type {name} to start with her first name.'),
      h('p', {}, h('button', { class: 'pill-btn', type: 'button', onclick: function () { setAll(function () { return true; }); } }, 'Select all'), ' ',
        h('button', { class: 'pill-btn', type: 'button', onclick: function () { setAll(function (p) { return p.in_campaign; }); } }, 'In campaign only'), ' ',
        h('button', { class: 'pill-btn', type: 'button', onclick: function () { setAll(function () { return false; }); } }, 'Clear'), ' ', count),
      h('div', { class: 'list' }, rows),
      field('Message', ta), send, status);
  }

  async function viewAdminChat(uid) {
    if (!/^[0-9a-f-]{36}$/i.test(uid)) return go('#/admin/messages');
    var rs = await Promise.all([
      sb.from('creator_profiles').select('*').eq('user_id', uid).maybeSingle(),
      sb.from('creator_dm').select('*').eq('creator_id', uid).order('created_at', { ascending: true }),
    ]);
    var p = rs[0].data;
    if (!p) return render(note('Creator not found.', 'err'), h('p', {}, h('a', { href: '#/admin/messages' }, '← Back')));
    var ms = rs[1].data || [];
    markSeen('dm:' + uid);
    var slot = h('div', {});
    var f = h('form', { onsubmit: async function (ev) {
      ev.preventDefault(); var t = clean(f.msg.value, 2000); if (!t) return;
      var btn = f.querySelector('button.btn'); busy(btn, true, 'Sending…'); setNote(slot, '');
      var m = await sb.from('creator_dm').insert({ creator_id: uid, from_admin: true, body: t });
      if (m.error) { setNote(slot, nice(m.error), 'err'); busy(btn, false, 'Send message'); return; }
      notifyDm(uid); route();
    } }, field('Message', h('textarea', { name: 'msg', maxlength: 2000, required: true, style: 'min-height:130px', placeholder: 'Write to her one-on-one.' })), h('button', { class: 'btn', type: 'submit' }, 'Send message'));
    render(h('header', { class: 'page page-head' }, h('h1', {}, '💬 ', h('em', {}, p.display_name || 'Creator')), p.instagram ? h('p', { class: 'muted' }, p.instagram) : null),
      h('div', { class: 'panel' }, ms.length ? thread(ms, true) : h('p', { class: 'muted' }, 'No messages yet. Say hello below.'), f, slot,
        h('p', { class: 'small' }, '📧 She gets an email and a notification in the portal.')),
      h('p', {}, h('a', { href: '#/admin/messages' }, '← Back to messages')));
  }

  var keepOpen = null;

  // One video: its links, the conversation, and the review buttons. Used on the creator page and on the single-video page.
  function adminVideoPanel(s, ms, p) {
    var old = !!s.superseded;
    var id = s.id;
    var slot = h('div', {});
    var msg = h('textarea', { maxlength: 2000, placeholder: 'Feedback for the creator. Be specific: what to change and why.', style: 'min-height:130px' });
    async function act(newStatus, btn) {
      var text = clean(msg.value, 2000);
      if (newStatus === 'changes_requested' && !text) { setNote(slot, 'Please write what needs to change.', 'err'); return; }
      if (btn) busy(btn, true);
      if (text) {
        var m = await sb.from('submission_messages').insert({ submission_id: id, author_id: user.id, from_admin: true, body: text });
        if (m.error) { setNote(slot, nice(m.error), 'err'); if (btn) busy(btn, false); return; }
      }
      if (newStatus) {
        var u = await sb.from('submissions').update({ status: newStatus }).eq('id', id);
        if (u.error) { setNote(slot, nice(u.error), 'err'); if (btn) busy(btn, false); return; }
      }
      if (text || newStatus) notify('feedback', id);
      keepOpen = id;
      route();
    }
    var vw = h('input', { type: 'number', min: '0', value: s.views === null ? '' : s.views });
    var bChanges = h('button', { class: 'btn warn', type: 'button' }, '✏️ Request changes');
    var bApprove = h('button', { class: 'btn', type: 'button' }, '✅ Approve');
    var bMsg = h('button', { class: 'btn alt', type: 'button' }, '💬 Just send a message');
    bChanges.addEventListener('click', function () { act('changes_requested', bChanges); });
    bApprove.addEventListener('click', function () { act('approved', bApprove); });
    bMsg.addEventListener('click', function () { act(null, bMsg); });
    return h('div', {},
      h('div', { class: 'panel' }, h('dl', { class: 'kv' },
        h('dt', {}, 'Creator'), h('dd', {}, (p.display_name || '-') + (p.instagram ? ' · ' + p.instagram : '') + (p.tiktok ? ' · ' + p.tiktok : '')),
        h('dt', {}, 'Sent'), h('dd', {}, sentLine(s).replace(/^Sent /, '')), h('dt', {}, 'Draft'), h('dd', {}, ext(s.draft_url)), s.draft_note ? [h('dt', {}, 'Her note'), h('dd', {}, s.draft_note)] : null,
        s.posted_url ? [h('dt', {}, 'Posted'), h('dd', {}, ext(s.posted_url))] : null,
        s.insights_url ? [h('dt', {}, 'Insights'), h('dd', {}, ext(s.insights_url))] : null,
        s.views !== null ? [h('dt', {}, 'Views'), h('dd', {}, String(s.views))] : null)),
      h('div', { class: 'panel' }, h('h3', {}, old ? '💬 Feedback you gave on this version' : '💬 Feedback on this version'), ms.length ? thread(ms, true) : h('p', { class: 'muted' }, 'No messages yet.'),
        old ? h('p', { class: 'small' }, '📁 She sent a newer version, so feedback goes on the newest one above.') : [msg, slot,
        h('p', {}, bChanges, ' ', bApprove, ' ', bMsg),
        h('p', { class: 'small' }, '📧 She gets an email and a notification in the portal when you send feedback.')]),
      (!old && (s.status === 'approved' || (s.status === 'posted' && !s.posted_url))) ? (function () {
        var approvedNow = s.status === 'approved';
        var pl = h('input', { type: 'url', maxlength: 600, placeholder: 'https://www.instagram.com/reel/… (optional)' });
        var pb = h('button', { class: 'btn', type: 'button' }, approvedNow ? '🎉 Mark as posted' : 'Save link');
        pb.addEventListener('click', async function () {
          var link = (pl.value || '').trim();
          if (link && !/^https?:\/\//i.test(link)) { setNote(slot, 'Please paste the full link, starting with https://', 'err'); return; }
          if (!approvedNow && !link) { setNote(slot, 'Paste the link first.', 'err'); return; }
          busy(pb, true);
          var patch = { status: 'posted' };
          if (link) patch.posted_url = link;
          var u = await sb.from('submissions').update(patch).eq('id', id);
          if (u.error) { setNote(slot, nice(u.error), 'err'); busy(pb, false, approvedNow ? '🎉 Mark as posted' : 'Save link'); return; }
          keepOpen = id;
          route();
        });
        return h('div', { class: 'panel' }, h('h3', {}, approvedNow ? '🎉 Has she posted it?' : '🔗 Add her post link'),
          h('p', { class: 'small' }, approvedNow ? 'Tap this once her post is live. The video moves from "Approved, ready to post" to "Posted". You can paste the link too if you have it.' : 'Optional. Paste the link to her post.'),
          field('Link to her post', pl), h('p', {}, pb));
      })() : null,
      s.status === 'posted' || s.views !== null ? h('div', { class: 'panel' }, h('h3', {}, '📈 Record views'), field('Views at day 30', vw),
        h('p', {}, h('button', { class: 'pill-btn', type: 'button', onclick: async function () { var u = await sb.from('submissions').update({ views: vw.value === '' ? null : parseInt(vw.value, 10) }).eq('id', id); setNote(slot, u.error ? nice(u.error) : 'Views saved.', u.error ? 'err' : 'ok'); } }, 'Save views'))) : null);
  }

  // One creator, all her videos together, each with its own review buttons.
  async function viewAdminCreator(uid) {
    if (!/^[0-9a-f-]{36}$/i.test(uid)) return go('#/admin/review');
    var rs = await Promise.all([
      sb.from('creator_profiles').select('*').eq('user_id', uid).maybeSingle(),
      sb.from('submissions').select('*').eq('user_id', uid),
    ]);
    var p = rs[0].data || {}, subs = rs[1].data || [];
    if (!subs.length) return render(note('No videos from this creator yet.', 'err'), h('p', {}, h('a', { href: '#/admin/review' }, '← Back')));
    subs.sort(function (a, b) { return (a.draft_sent_at || a.created_at) < (b.draft_sent_at || b.created_at) ? 1 : -1; });
    var ids = subs.map(function (x) { return x.id; });
    var mr = await sb.from('submission_messages').select('*').in('submission_id', ids).order('created_at', { ascending: true });
    var byVid = {};
    (mr.data || []).forEach(function (m) { (byVid[m.submission_id] = byVid[m.submission_id] || []).push(m); });
    var allSubs = subs.slice();
    subs.forEach(function (x) { markSeen('v:' + x.id); });
    var open = keepOpen; keepOpen = null;
    var anyOpen = open || subs.some(function (x) { return x.status === 'submitted' && !x.superseded; });
    var sections = subs.map(function (v, i) {
      var isOpen = open ? v.id === open : (!v.superseded && (v.status === 'submitted' || (!anyOpen && i === 0)));
      var d = h('details', { class: 'sec', open: isOpen },
        h('summary', {}, h('span', { class: 'ic' }, v.platform === 'tiktok' ? '🎵' : '📸'), h('span', {}, vidName(v) + ' · version ' + versionOf(v, allSubs), h('small', { style: 'display:block;font-weight:400;color:var(--muted);font-size:13px' }, 'Video ' + v.number + ' · ' + sentLine(v))), v.superseded ? h('span', { class: 'status' }, '📁 Older version') : pill(v.status), (v.status === 'submitted' && !v.superseded) ? h('span', { class: 'dot' }, '!') : null),
        adminVideoPanel(v, byVid[v.id] || [], p));
      return d;
    });
    var waiting = subs.filter(function (x) { return x.status === 'submitted' && !x.superseded; }).length;
    render(h('header', { class: 'page page-head' }, h('h1', {}, '🎬 ', h('em', {}, p.display_name || 'Creator')), h('p', { class: 'muted' }, (p.instagram || '') + (p.tiktok ? ' · ' + p.tiktok : '') + ' · ' + subs.length + ' video' + (subs.length === 1 ? '' : 's') + (waiting ? ' · ' + waiting + ' waiting for you' : ''))),
      h('p', {}, h('a', { class: 'pill-btn', href: '#/admin/chat/' + uid }, '💬 Message her (not about a video)')),
      sections,
      h('p', {}, h('a', { href: '#/admin/review' }, '← Back to the review list')));
  }

  async function viewAdminVideo(id) {
    var rs = await Promise.all([
      sb.from('submissions').select('*').eq('id', id).maybeSingle(),
      sb.from('submission_messages').select('*').eq('submission_id', id).order('created_at', { ascending: true }),
    ]);
    var s = rs[0].data;
    if (!s) return render(note('Video not found.', 'err'), h('p', {}, h('a', { href: '#/admin/review' }, '← Back')));
    var ms = rs[1].data || [];
    var p = (await sb.from('creator_profiles').select('*').eq('user_id', s.user_id).maybeSingle()).data || {};
    markSeen('v:' + id);
    render(h('header', { class: 'page page-head' }, h('h1', {}, (p.display_name || 'Creator') + ' · ', h('em', {}, vidName(s))), h('p', {}, pill(s.status), ' ', h('span', { class: 'muted' }, 'Video ' + s.number + ' · ' + (s.platform === 'tiktok' ? 'TikTok' : 'Instagram Reel') + ' · ' + sentLine(s)))),
      adminVideoPanel(s, ms, p),
      h('p', {}, h('a', { href: '#/admin/creator/' + s.user_id }, '← All of her videos'), ' · ', h('a', { href: '#/admin/review' }, 'Review list')));
  }

  window.addEventListener('hashchange', route);
  sb.auth.onAuthStateChange(function (evt) { if (evt === 'PASSWORD_RECOVERY') { pendingVerify = null; recovering = true; setTimeout(route, 0); } });
  route();
})();
