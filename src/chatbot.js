// v1: draf cepat implementasi UC-03 (FAQ) dan UC-04 (tautan dokumen)
export function processMessage(db, text, token) {
  // sesi
  let s = db.prepare('SELECT id FROM sesi_chat WHERE session_token = ?').get(token);
  if (!s) {
    db.prepare('INSERT INTO sesi_chat (session_token, mulai_at) VALUES (?, ?)').run(token, new Date().toISOString());
    s = db.prepare('SELECT id FROM sesi_chat WHERE session_token = ?').get(token);
  }

  // ekstraksi kata kunci
  let t = text.toLowerCase();
  t = t.replace(/[^a-z0-9 ]/g, ' ');
  let w = t.split(' ');
  let sw = db.prepare('SELECT kata FROM stop_word').all().map((r) => r.kata);
  let kw = [];
  for (let i = 0; i < w.length; i++) {
    if (w[i] != '' && !sw.includes(w[i])) kw.push(w[i]);
  }

  // simpan pesan pengguna
  db.exec("INSERT INTO pesan_chat (sesi_id, pengirim, isi, waktu) VALUES (" + s.id + ", 'user', '" + text + "', '" + new Date().toISOString() + "')");
  let pid = db.prepare('SELECT MAX(id) AS id FROM pesan_chat').get().id;

  if (kw.length == 0) {
    db.prepare("UPDATE pesan_chat SET jenis_respons = 'fallback' WHERE id = ?").run(pid);
    db.prepare('INSERT INTO log_fallback (pesan_id, kata_kunci_terekstrak, created_at) VALUES (?, ?, ?)').run(pid, '', new Date().toISOString());
    db.prepare("INSERT INTO pesan_chat (sesi_id, pengirim, isi, jenis_respons, waktu) VALUES (?, 'bot', ?, 'fallback', ?)").run(s.id, 'Maaf, saya belum memahami pertanyaan Anda. Silakan pilih menu atau hubungi staf TU melalui WhatsApp.', new Date().toISOString());
    return { type: 'fallback', reply: 'Maaf, saya belum memahami pertanyaan Anda. Silakan pilih menu atau hubungi staf TU melalui WhatsApp.', documents: [] };
  }

  // operasi siakad
  let ops = db.prepare("SELECT kata FROM kata_kunci WHERE jenis = 'operasi_siakad'").all().map((r) => r.kata);
  for (let i = 0; i < kw.length; i++) {
    if (ops.includes(kw[i])) {
      db.prepare("UPDATE pesan_chat SET jenis_respons = 'tolak_siakad' WHERE id = ?").run(pid);
      db.prepare("INSERT INTO pesan_chat (sesi_id, pengirim, isi, jenis_respons, waktu) VALUES (?, 'bot', ?, 'tolak_siakad', ?)").run(s.id, 'Chatbot tidak dapat mengubah data akademik. Silakan lakukan langsung melalui SIAKAD.', new Date().toISOString());
      return { type: 'refuseSiakad', reply: 'Chatbot tidak dapat mengubah data akademik. Silakan lakukan langsung melalui SIAKAD.', documents: [] };
    }
  }

  // cari faq
  let faqs = db.prepare('SELECT id, jawaban FROM faq WHERE status_aktif = 1').all();
  let best = null;
  let bestScore = 0;
  for (let i = 0; i < faqs.length; i++) {
    let rows = db.prepare('SELECT k.kata, f.bobot FROM faq_kata_kunci f JOIN kata_kunci k ON k.id = f.kata_kunci_id WHERE f.faq_id = ?').all(faqs[i].id);
    let total = 0;
    let match = 0;
    for (let j = 0; j < rows.length; j++) {
      total += rows[j].bobot;
      if (kw.includes(rows[j].kata)) match += rows[j].bobot;
    }
    let sc = match / total;
    if (sc > bestScore) { bestScore = sc; best = faqs[i]; }
  }

  if (best == null || bestScore < 0.5) {
    db.prepare("UPDATE pesan_chat SET jenis_respons = 'fallback' WHERE id = ?").run(pid);
    db.prepare('INSERT INTO log_fallback (pesan_id, kata_kunci_terekstrak, created_at) VALUES (?, ?, ?)').run(pid, kw.join(','), new Date().toISOString());
    db.prepare("INSERT INTO pesan_chat (sesi_id, pengirim, isi, jenis_respons, waktu) VALUES (?, 'bot', ?, 'fallback', ?)").run(s.id, 'Maaf, saya belum memahami pertanyaan Anda. Silakan pilih menu atau hubungi staf TU melalui WhatsApp.', new Date().toISOString());
    return { type: 'fallback', reply: 'Maaf, saya belum memahami pertanyaan Anda. Silakan pilih menu atau hubungi staf TU melalui WhatsApp.', documents: [] };
  }

  // tautan dokumen (UC-04)
  let docs = db.prepare('SELECT judul, url FROM dokumen WHERE status_aktif = 1 AND faq_id = ' + best.id).all();
  db.prepare("UPDATE pesan_chat SET jenis_respons = 'jawaban', faq_id = ? WHERE id = ?").run(best.id, pid);
  db.prepare("INSERT INTO pesan_chat (sesi_id, faq_id, pengirim, isi, jenis_respons, waktu) VALUES (?, ?, 'bot', ?, 'jawaban', ?)").run(s.id, best.id, best.jawaban, new Date().toISOString());
  return { type: 'answer', reply: best.jawaban, faqId: best.id, score: bestScore, documents: docs.map((d) => ({ title: d.judul, url: d.url })) };
}
