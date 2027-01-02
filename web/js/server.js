/*
 * Les Hijau — penghubung aplikasi dengan server (Apps Script).
 * Dimuat SETELAH skrip utama. Mengganti bagian yang di versi mockup
 * memakai database Claude: masuk/keluar, akun, profil, password,
 * status sinkron, dan tampilan bukti dari Google Drive.
 */
(function () {
  'use strict';
  if (!window.LH) return;
  var SV = window.SV = { needSetup: false, checked: false };

  function checkSetup() {
    if (LH.conn()) return;
    LH.serverStatus().then(function (r) { SV.checked = true; SV.needSetup = !!(r && r.needSetup); whoSig = ''; toolsFor = null; render(); })
      .catch(function () { SV.checked = true; render(); });
  }

  /* ---------- sesi & peran ---------- */
  sessGet = function () { var m = LH.me(); return LH.conn() && m ? { u: m.username } : null; };
  sessSet = function () {};
  myAcc = function () {
    var m = LH.me(); if (!m || !LH.conn()) return null;
    var a = S.akun.get('u_' + m.username) || Object.assign({ kind: 'login' }, m);
    return Object.assign({}, a, { id: 'u_' + m.username });
  };
  baseRole = function () {
    var a = myAcc();
    if (!a) return { role: SV.needSetup ? 'setup' : 'login' };
    if (a.status === 'nonaktif') return { role: 'off' };
    if (a.role === 'owner') return { role: 'owner', guruId: '' };
    return { role: a.admin ? 'admin' : 'guru', guruId: a.guruId || '' };
  };

  /* ---------- form setup: tambah kode setup ---------- */
  var masukBody = VW.masuk.body;
  VW.masuk.body = function () {
    var h = masukBody.call(this), r = baseRole().role;
    if (r === 'setup' && h.indexOf('s_code') < 0)
      h = h.replace('<p class="aerr" id="aerr"></p>', fld('Kode setup', 's_code', '<input id="s_code" autocomplete="off" placeholder="OWNER_TOKEN dari Script Properties">') + '<p class="small mut" style="margin:0">Kode setup hanya dipakai sekali, saat membuat akun Owner pertama.</p><p class="aerr" id="aerr"></p>');
    if (r === 'login' && !SV.checked) setTimeout(checkSetup, 0);
    return h;
  };

  authAct = async function (act, btn) {
    if (act === 'logout') { await LH.logout(); whoSig = ''; S.view = 'masuk'; location.hash = ''; toolsFor = null; render(); toast('Anda sudah keluar.'); return; }
    if (act === 'login') {
      var u = val('l_user').trim().toLowerCase(), pw = ($('#l_pw') || {}).value || '';
      if (!u || !pw) { aerr('Isi username dan password.'); return; }
      if (!navigator.onLine) { aerr('Butuh internet untuk masuk pertama kali.'); return; }
      btn.disabled = true; var t0 = btn.textContent; btn.textContent = 'Memeriksa…';
      try { var user = await LH.login(u, pw); whoSig = ''; S.view = null; location.hash = ''; toolsFor = null; render(); toast('Selamat datang, ' + (user.nama || u) + '.'); }
      catch (e) { aerr(e.message || 'Gagal masuk.'); var p = $('#l_pw'); if (p) { p.value = ''; p.focus(); } }
      finally { btn.disabled = false; btn.textContent = t0; }
      return;
    }
    if (act === 'setupowner') {
      var nama = val('s_nama').trim(), un = val('s_user').trim().toLowerCase(), p1 = ($('#s_pw') || {}).value || '', p2 = ($('#s_pw2') || {}).value || '', code = val('s_code');
      if (!nama) return aerr('Isi nama.');
      if (!UNAME.test(un)) return aerr('Username 3–24 karakter: huruf kecil, angka, titik, atau garis bawah.');
      if (p1.length < 6) return aerr('Password minimal 6 karakter.');
      if (p1 !== p2) return aerr('Ulangi password belum sama.');
      if (!code) return aerr('Isi kode setup (OWNER_TOKEN).');
      btn.disabled = true;
      try { await LH.setup({ code: code, nama: nama, username: un, password: p1 }); SV.needSetup = false; whoSig = ''; S.view = null; toolsFor = null; render(); toast('Akun Owner dibuat.'); }
      catch (e) { aerr(e.message); }
      finally { btn.disabled = false; }
    }
  };

  /* ---------- akun ---------- */
  mkAkun = async function (btn) {
    var nama = val('n_nama').trim(), u = val('n_user').trim().toLowerCase(), g = val('n_guru'), ad = chk('n_admin');
    if (!nama) return aerr('Isi nama.', 'nerr');
    if (!UNAME.test(u)) return aerr('Username 3–24 karakter: huruf kecil, angka, titik, atau garis bawah.', 'nerr');
    if (S.akun.has('u_' + u)) return aerr('Username sudah dipakai.', 'nerr');
    if (!g) return aerr('Pilih data guru yang ditautkan.', 'nerr');
    btn.disabled = true;
    try {
      var r = await LH.accounts('create', { username: u, nama: nama, jk: val('n_jk') || ((S.guru.get(g) || {}).jk || ''), guruId: g, admin: ad });
      S.akNew = 0; toolsFor = null; render();
      copyText('Akun ' + (cfg().nama || 'Les Hijau') + '\nAlamat: ' + location.href.split('#')[0] + '\nUsername: ' + u + '\nPassword awal: ' + r.password + '\nMasuk dengan akun ini, lalu buat password baru.');
      toast('Akun dibuat. Pesan berisi username & password disalin.');
    } catch (e) { aerr(e.message, 'nerr'); }
    finally { btn.disabled = false; }
  };
  document.addEventListener('click', async function (e) {
    var a = e.target.closest && e.target.closest('[data-act]');
    if (!a) return;
    var act = a.dataset.act;
    if (['saveakun', 'rstakun', 'delakun'].indexOf(act) < 0) return;
    e.preventDefault(); e.stopImmediatePropagation();
    var i = +a.dataset.i, x = S.aList && S.aList[i];
    if (!x) return;
    if (act !== 'saveakun' && !a.dataset.armed) { a.dataset.armed = 1; a.textContent = act === 'rstakun' ? 'Klik lagi untuk reset' : 'Klik lagi untuk hapus'; return; }
    a.disabled = true;
    try {
      if (act === 'saveakun') {
        var g = val('ag_' + i);
        if (x.role !== 'owner' && !g) { toast('Pilih data guru yang ditautkan.'); return; }
        await LH.accounts('update', { username: x.username, jk: val('ajk_' + i), admin: chk('ar_' + i), guruId: g, status: val('as_' + i) || 'aktif' });
        toast('Akun disimpan.');
      }
      if (act === 'rstakun') {
        var r = await LH.accounts('reset', { username: x.username });
        copyText('Password akun ' + x.username + ' direset ke ' + r.password + '. Masuk lalu buat password baru.');
        toast('Password ' + (x.nama || x.username) + ' direset ke ' + r.password + '.');
      }
      if (act === 'delakun') { await LH.accounts('delete', { username: x.username }); S.akx = null; toast('Akun dihapus.'); }
      a.blur(); toolsFor = null; render();
    } catch (err) { toast(err.message || 'Gagal.'); }
    finally { a.disabled = false; }
  }, true);

  /* ---------- profil & password ---------- */
  savePw = async function () {
    var a = val('p_pw1'), b = val('p_pw2');
    if (a.length < 6) { toast('Password minimal 6 karakter.'); return; }
    if (a !== b) { toast('Ulangi password belum sama.'); return; }
    try { await LH.password(a); ['p_pw1', 'p_pw2'].forEach(function (i) { var e = document.getElementById(i); if (e) e.value = ''; }); toast('Password diganti.'); whoSig = null; if (document.activeElement) document.activeElement.blur(); render(); }
    catch (e) { toast(e.message); }
  };
  saveProf = async function () {
    var me = myAcc(); if (!me) return;
    var nama = val('p_nama').trim(); if (!nama) { toast('Nama wajib diisi.'); return; }
    var fo = await resolveFoto('p_foto', me, nama);
    try { await LH.profile(Object.assign({ nama: nama, jk: val('p_jk'), hp: val('p_hp').trim(), alamat: val('p_alamat').trim() }, fo)); whoSig = null; toast('Profil disimpan.'); if (document.activeElement) document.activeElement.blur(); render(); }
    catch (e) { toast(e.message); }
  };

  /* ---------- bukti dari Google Drive: dibuka lewat server ---------- */
  var showBukti0 = showBukti;
  showBukti = async function (b) {
    if (!b || b.storage !== 'drive') return showBukti0(b);
    openModal('file'); var box = $('#fileview'); if (!box) return;
    box.innerHTML = '<p class="small mut">Memuat bukti…</p>';
    try {
      var f = await LH.openFile(b.id), u = URL.createObjectURL(f.blob);
      box.innerHTML = (/^image\//.test(f.mime) ? '<img src="' + u + '" alt="Bukti pembayaran" style="max-width:100%;border-radius:12px;display:block;margin-bottom:10px">' : '<iframe src="' + u + '" title="Bukti" style="width:100%;height:60vh;border:0;border-radius:10px;margin-bottom:10px"></iframe>') +
        '<p class="small mut" style="margin:0 0 10px">' + esc(f.name) + '</p><a class="btn sec" href="' + u + '" download="' + esc(f.name) + '">Unduh file</a>';
    } catch (e) { box.innerHTML = '<p>Gagal memuat bukti: ' + esc(e.message || e) + '</p>'; }
  };

  /* ---------- status sinkron dari server ---------- */
  wBegin = function () { return 1; };
  wEnd = function () {};
  syncNow = function (reason) { if (!LH.conn()) { toast('Masuk dulu untuk sinkron.'); return; } LH.sync({ reason: reason || 'manual', full: reason === 'manual' }); };
  LH.onStatus(function (st) {
    SY.pending = st.pending || 0;
    if (st.state === 'sync') { SY.state = 'sync'; SY.step = st.step === 'pull' ? 'pull' : 'send'; SY.reason = st.reason || 'auto'; SY.done = 0; }
    else if (st.state === 'offline') { SY.state = 'offline'; }
    else if (st.state === 'error') { SY.state = 'error'; SY.message = st.message || 'Server tidak bisa dihubungi'; }
    else if (st.state === 'login') { SY.state = 'idle'; }
    else { SY.state = 'idle'; SY.last = st.last || SY.last; SY.sent = st.sent || 0; SY.got = st.got || 0; SY.err = 0; SY.done = 1; SY.message = st.message || ''; }
    try { sbar(); } catch (e) {}
  });
  window.addEventListener('lh:user', function () { whoSig = ''; toolsFor = null; try { render(); } catch (e) {} });

  // mode lokal tidak dipakai di versi terpasang
  try { local = false; } catch (e) {}
  if (!LH.conn()) setTimeout(checkSetup, 300);

  /* ---------- tombol kembali di HP ----------
   * Kembali menutup jendela/pop-up yang terbuka, lalu mundur ke halaman
   * sebelumnya. Di halaman paling awal muncul pesan; tekan sekali lagi
   * dalam 2 detik untuk keluar. */
  (function () {
    var MSG = 'Tekan tombol kembali sekali lagi untuk keluar', lastRoot = 0, rearm = null;
    function closeInner(dry) {
      var cd = document.getElementById('cropdlg');
      if (cd && cd.open) { if (!dry) { var cb = cd.querySelector('[data-cp="no"]'); if (cb) cb.click(); else cd.close(); } return true; }
      var od = document.querySelector('dialog[open]:not(#dlg):not(#cropdlg)');
      if (od) { if (!dry) od.close(); return true; }
      var md = document.getElementById('dlg');
      if (md && md.open) { if (!dry) closeModal(); return true; }
      var um = document.getElementById('umenu');
      if (um && !um.hidden) { if (!dry) um.hidden = true; return true; }
      if (S.rgo || S.fdd) { if (!dry) { S.rgo = false; S.rgA = null; S.fdd = null; render(); } return true; }
      if (S.view === 'pengaturan' && S.setSec && !setWide()) { if (!dry) { S.setSec = null; toolsFor = null; render(); window.scrollTo(0, 0); } return true; }
      return false;
    }
    // Pindah halaman hanya bila alamat benar-benar berubah
    removeEventListener('hashchange', route);
    addEventListener('hashchange', function () { if (location.hash.slice(1) === S.view) return; route(); });
    // Tombol Kembali di halaman profil mundur lewat riwayat
    document.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('[data-act="profback"]');
      if (!a || !S.profBack || S.profBack === 'profil' || (history.state && history.state.lh)) return;
      e.preventDefault(); e.stopPropagation(); history.back();
    }, true);

    var C = window.Capacitor, App = C && C.isNativePlatform && C.isNativePlatform() && C.Plugins && C.Plugins.App;
    if (App) {
      // Aplikasi Android (APK)
      App.addListener('backButton', function (ev) {
        if (closeInner()) return;
        if (ev && ev.canGoBack) { history.back(); return; }
        var now = Date.now();
        if (now - lastRoot < 2000) { App.exitApp(); return; }
        lastRoot = now; toast(MSG);
      });
      return;
    }
    // Web / aplikasi yang dipasang dari browser
    try { history.replaceState({ lh: 'base' }, ''); history.pushState({ lh: 'guard' }, ''); } catch (e) { return; }
    addEventListener('popstate', function (e) {
      var st = e.state || {};
      // Tutup pop-up dulu; alamat dikembalikan sebelum tampilan digambar ulang
      if (closeInner(true)) { history.pushState(st.lh === 'base' ? { lh: 'guard' } : null, '', '#' + S.view); closeInner(); return; }
      if (st.lh !== 'base') return;
      // Halaman paling awal: sekali lagi dalam 2 detik untuk keluar
      toast(MSG); clearTimeout(rearm);
      rearm = setTimeout(function () { if (history.state && history.state.lh === 'base') history.pushState({ lh: 'guard' }, ''); }, 2000);
    });
  })();
})();
