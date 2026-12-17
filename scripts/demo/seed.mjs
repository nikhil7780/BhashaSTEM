#!/usr/bin/env node
/**
 * Seeds a complete, realistic BhashaSTEM demo into the app's Firebase project:
 * teachers, students, alumni, courses, narrated lesson videos (uploaded to
 * Cloudinary) with transcripts, quizzes and results, Bytes, streaks, leagues,
 * squads, events and hackathon teams, mentors with office hours, Ask a Senior,
 * a newsletter, feed posts and follows.
 *
 * Every demo account uses the same password (DEMO_PASSWORD below). Every demo
 * document id starts with "demo-" (or belongs to a demo account), so re-running
 * the script updates the demo in place instead of duplicating it.
 *
 * Usage:
 *   node scripts/demo/seed.mjs VIDEO_DIR      (VIDEO_DIR = output of make_videos.py)
 * Needs .env: NEXT_PUBLIC_CLOUDINARY_*, and GEMINI_API_KEY for transcript translations.
 */
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
require('dotenv').config({ path: path.join(ROOT, '.env') });

const { initializeApp } = require('firebase/app');
const { getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword, updateProfile } = require('firebase/auth');
const { getFirestore, doc, setDoc, deleteDoc, getDocs, collection, query, where, Timestamp } = require('firebase/firestore');

export const DEMO_PASSWORD = 'Demo@2026';
const EMAIL_DOMAIN = '@bhashastem.app';
const VIDEO_DIR = process.argv[2];
if (!VIDEO_DIR) {
  console.error('usage: node scripts/demo/seed.mjs VIDEO_DIR');
  process.exit(2);
}
const CACHE = path.join(VIDEO_DIR, 'seed-cache.json');
const cache = fs.existsSync(CACHE) ? JSON.parse(fs.readFileSync(CACHE, 'utf8')) : { uploads: {}, translations: {}, analogies: {} };
cache.voices ||= {};
const saveCache = () => fs.writeFileSync(CACHE, JSON.stringify(cache, null, 1));

// ---------- Firebase (client SDK, same as the app) ----------
const cfgSrc = fs.readFileSync(path.join(ROOT, 'src/firebase/config.ts'), 'utf8');
const firebaseConfig = JSON.parse(cfgSrc.slice(cfgSrc.indexOf('{'), cfgSrc.lastIndexOf('}') + 1));
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

const content = JSON.parse(fs.readFileSync(path.join(HERE, 'content.json'), 'utf8'));
const lessons = JSON.parse(fs.readFileSync(path.join(HERE, 'lessons.json'), 'utf8'));

// ---------- helpers ----------
const log = (...a) => console.log('•', ...a);
const pad = n => String(n).padStart(2, '0');
const now = new Date();
const today0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
const dayKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const ts = d => Timestamp.fromDate(d);
const hoursAgo = h => new Date(now.getTime() - h * 3600_000);
function weekKey(d) {
  const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  return `${date.getUTCFullYear()}-W${pad(Math.ceil(((date - yearStart) / 86_400_000 + 1) / 7))}`;
}
const TODAY = dayKey(today0);
const YESTERDAY = dayKey(addDays(today0, -1));
const THIS_WEEK = weekKey(today0);
const LAST_WEEK = weekKey(addDays(today0, -7));
function rng(seedStr) {
  let h = 1779033703 ^ seedStr.length;
  for (let i = 0; i < seedStr.length; i++) h = Math.imul(h ^ seedStr.charCodeAt(i), 3432918353), (h = (h << 13) | (h >>> 19));
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}
const fnv = s => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) (h ^= s.charCodeAt(i)), (h = Math.imul(h, 16777619));
  return (h >>> 0).toString(36);
};
const analogyKey = (concept, interest, language) =>
  `a2_${fnv(concept.trim().toLowerCase().replace(/\s+/g, ' '))}_${fnv(interest.toLowerCase())}_${fnv(language.toLowerCase())}`;
const parseClock = t => t.split(':').map(Number).reduce((a, p) => a * 60 + p, 0);
const wait = ms => new Promise(r => setTimeout(r, ms));

// ---------- accounts ----------
const people = {}; // username -> { uid, name, role, ...profile }
for (const t of content.teachers) people[t.username] = { ...t, role: 'teacher' };
for (const s of content.students) people[s.username] = { ...s, role: 'student' };
for (const a of content.alumni) people[a.username] = { ...a, role: 'alumni' };
let currentUser = null;

async function asUser(username) {
  if (currentUser === username) return people[username].uid;
  const email = `${username}${EMAIL_DOMAIN}`;
  let cred;
  try {
    cred = await signInWithEmailAndPassword(auth, email, DEMO_PASSWORD);
  } catch (e) {
    if (e.code === 'auth/invalid-credential' || e.code === 'auth/user-not-found') {
      try {
        cred = await createUserWithEmailAndPassword(auth, email, DEMO_PASSWORD);
      } catch (e2) {
        if (e2.code === 'auth/email-already-in-use') {
          throw new Error(`Username "${username}" already exists with a different password. Rename it in content.json.`);
        }
        throw e2;
      }
    } else throw e;
  }
  if (cred.user.displayName !== people[username].name) await updateProfile(cred.user, { displayName: people[username].name });
  people[username].uid = cred.user.uid;
  currentUser = username;
  return cred.user.uid;
}
const uid = u => {
  if (!people[u]?.uid) throw new Error(`uid not ready for ${u}`);
  return people[u].uid;
};
const put = (p, data) => setDoc(doc(db, ...p.split('/')), data);

// ---------- Cloudinary uploads ----------
async function uploadVideo(lessonId) {
  if (cache.uploads[lessonId]) return cache.uploads[lessonId];
  const cloud = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
  const preset = process.env.NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET;
  const form = new FormData();
  form.append('file', new Blob([fs.readFileSync(path.join(VIDEO_DIR, `${lessonId}.mp4`))], { type: 'video/mp4' }), `${lessonId}.mp4`);
  form.append('upload_preset', preset);
  form.append('folder', 'resources/demo');
  const res = await fetch(`https://api.cloudinary.com/v1_1/${cloud}/video/upload`, { method: 'POST', body: form });
  const j = await res.json();
  if (!res.ok) throw new Error(`Cloudinary upload failed for ${lessonId}: ${j.error?.message}`);
  cache.uploads[lessonId] = j.secure_url;
  saveCache();
  return j.secure_url;
}

// ---------- Gemini (free tier) for translations and a pre-cached analogy ----------
async function gemini(prompt, schema) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY not set');
  const models = ['gemini-flash-lite-latest', 'gemini-3-flash-preview', 'gemini-3.5-flash-lite'];
  for (let attempt = 1; ; attempt++) {
    const model = models[(attempt - 1) % models.length];
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(90_000),
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json', responseSchema: schema, temperature: 0.3, ...(/lite/.test(model) ? {} : { thinkingConfig: { thinkingBudget: 0 } }) },
      }),
    }).catch(e => ({ ok: false, status: 0, json: async () => ({ error: { message: e.message } }) }));
    const j = await res.json();
    if (res.ok) return JSON.parse(j.candidates[0].content.parts[0].text);
    const busy = [0, 429, 500, 503].includes(res.status);
    if (!busy || attempt >= 9) throw new Error(`Gemini ${res.status}: ${j.error?.message?.slice(0, 200)}`);
    await wait(attempt % 3 === 0 ? 4000 : 500);
  }
}

async function translateSegments(lessonId, segments, language) {
  const k = `${lessonId}:${language}`;
  if (cache.translations[k]) return cache.translations[k];
  const out = await gemini(
    `Translate each line of this STEM lesson transcript into ${language} for Indian college students, the way a friendly ${language}-speaking teacher would naturally say it in class: simple everyday ${language}, short clear sentences. Keep the technical English words students actually use (force, voltage, DNA...) but write them in the ${language} script, never in brackets. Use the native script of ${language}, not romanised letters. Return exactly ${segments.length} lines in the same order.\n\n` +
      segments.map((s, i) => `${i + 1}. ${s.text}`).join('\n'),
    { type: 'OBJECT', properties: { lines: { type: 'ARRAY', items: { type: 'STRING' } } }, required: ['lines'] }
  );
  if (!Array.isArray(out.lines) || out.lines.length !== segments.length) throw new Error(`translation line count mismatch for ${k}`);
  const translated = segments.map((s, i) => ({ start: s.start, end: s.end, text: out.lines[i] }));
  cache.translations[k] = translated;
  saveCache();
  return translated;
}

// ---------- natural voice tracks (Gemini TTS, free tier) ----------
async function voiceScript(lines, language) {
  const out = await gemini(
    `You are dubbing a short STEM lesson for Indian college students into ${language}. Rewrite each numbered line the way a friendly, experienced ${language}-speaking teacher would actually SAY it in class: natural everyday spoken ${language}, short sentences, warm tone; keep the technical English words students really use but write them in the ${language} script, never in brackets; write numbers and symbols as spoken words; native script only; same meaning and about the same length per line. Return exactly ${lines.length} lines in the same order.\n\n` +
      lines.map((l, i) => `${i + 1}. ${l}`).join('\n'),
    { type: 'OBJECT', properties: { lines: { type: 'ARRAY', items: { type: 'STRING' } } }, required: ['lines'] }
  );
  return lines.map((l, i) => out.lines?.[i] || l);
}

async function synthesizeVoice(script, language) {
  for (let attempt = 1; ; attempt++) {
    for (const model of ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts', 'gemini-2.5-flash-preview-tts']) {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST', headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(90_000),
        body: JSON.stringify({
          contents: [{ parts: [{ text: `Read this lesson aloud in natural ${language}, warmly and clearly, like a friendly Indian teacher in class, at a steady pace. Read only the lesson text:\n\n${script}` }] }],
          generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } } },
        }),
      }).catch(e => ({ ok: false, json: async () => ({ error: { message: e.message } }) }));
      const j = await res.json();
      const part = j?.candidates?.[0]?.content?.parts?.find(p => p.inlineData)?.inlineData;
      if (res.ok && part?.data) {
        let bytes = Buffer.from(part.data, 'base64');
        if (!/wav/i.test(part.mimeType || '')) {
          const rate = Number(/rate=(\d+)/.exec(part.mimeType || '')?.[1] || 24000);
          const h = Buffer.alloc(44);
          h.write('RIFF', 0); h.writeUInt32LE(36 + bytes.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
          h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24);
          h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(bytes.length, 40);
          bytes = Buffer.concat([h, bytes]);
        }
        return bytes;
      }
    }
    if (attempt >= 3) throw new Error('TTS unavailable');
    await wait(5000 * attempt);
  }
}

async function voiceTrack(lessonId, english, language) {
  const k = `${lessonId}:${language}`;
  if (cache.voices[k]) return cache.voices[k];
  const script = await voiceScript(english.map(s => s.text), language);
  const wav = await synthesizeVoice(script.join('\n'), language);
  const form = new FormData();
  form.append('file', new Blob([wav], { type: 'audio/wav' }), `${k}.wav`);
  form.append('upload_preset', process.env.NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET);
  form.append('folder', `voices/demo-${lessonId}`);
  const res = await fetch(`https://api.cloudinary.com/v1_1/${process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME}/video/upload`, { method: 'POST', body: form });
  const j = await res.json();
  if (!res.ok) throw new Error(`voice upload failed: ${j.error?.message}`);
  cache.voices[k] = { url: String(j.secure_url).replace(/\.wav$/i, '.mp3'), duration: Number(j.duration) || 0 };
  saveCache();
  return cache.voices[k];
}

// Natural voice tracks pre-made for the demo (others are created on demand in the app).
const VOICE_TRACKS = {
  'phy101-newton': ['Hindi', 'Tamil'], 'phy101-energy': ['Hindi'], 'che101-atom': ['Hindi', 'Bengali'],
  'phy201-ohm': ['Telugu', 'Hindi'], 'mat101-derivative': ['Kannada', 'Hindi'], 'bio110-dna': ['Kannada'], 'bio110-cell': ['Hindi'],
};

// ---------- derived data ----------
const courseByCode = Object.fromEntries(content.courses.map(c => [c.code, c]));
const courseId = code => `demo-${code.toLowerCase()}`;
const lessonCourse = Object.fromEntries(lessons.map(l => [l.id, l.course]));
const TOPIC_COURSE = {
  Inertia: 'PHY101', "Newton's second law": 'PHY101', "Ohm's law": 'PHY201', 'Electromagnetic induction': 'PHY201',
  Derivatives: 'MAT101', 'Power rule': 'MAT101', Limits: 'MAT101', Vectors: 'MAT205',
  'Atomic structure': 'CHE101', 'Chemical bonding': 'CHE101', Polarity: 'CHE101',
  'Cell organelles': 'BIO110', DNA: 'BIO110', 'Protein synthesis': 'BIO110',
};
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const byteId = b => `demo-byte-${slug(b.topic)}`;
const EXTRA_LANG = { 'phy101-newton': 'Tamil', 'phy201-ohm': 'Telugu', 'mat101-derivative': 'Kannada', 'che101-atom': 'Bengali', 'bio110-dna': 'Kannada', 'phy101-energy': 'Bengali' };

// XP targets shape the leagues: Bronze <200, Silver <600, Gold <1500, Platinum <3000, Diamond 3000+
const XP = {
  aarav_sharma: [720, 140], diya_menon: [650, 95], rohan_kulkarni: [520, 70], sneha_reddy: [1680, 260], vikram_singh: [1420, 210],
  priya_subramanian: [2150, 300], arjun_das: [610, 60], kavya_gowda: [880, 185], ishaan_patel: [3250, 240], meghna_bose: [430, 45],
  tanvi_joshi: [380, 0], nikhil_rao: [690, 150],
};
// Quizzes a student has NOT taken yet (left for the live demo).
const SKIP_QUIZ = { aarav_sharma: ['phy101-q2', 'mat101-q2'] };
// Spaced-review records: [byteTopic, attempts, correct, dueInDays]
const REVIEWS = {
  aarav_sharma: [['Inertia', 2, 2, 7], ["Newton's second law", 2, 1, 1], ['Derivatives', 3, 3, 0], ['Atomic structure', 1, 0, 0], ['Power rule', 1, 1, 3]],
  diya_menon: [['Inertia', 2, 2, 3], ['Derivatives', 2, 1, 1], ['Cell organelles', 2, 2, 5]],
  sneha_reddy: [["Ohm's law", 3, 3, 7], ['Vectors', 2, 2, 7], ['Chemical bonding', 2, 2, 3]],
  priya_subramanian: [["Ohm's law", 2, 2, 7], ['Electromagnetic induction', 2, 2, 7], ['Vectors', 3, 3, 7]],
  kavya_gowda: [['Cell organelles', 2, 2, 7], ['DNA', 2, 1, 1], ['Atomic structure', 2, 2, 3]],
};

async function main() {
  log(`Seeding demo for ${TODAY} (${THIS_WEEK}) into project ${firebaseConfig.projectId}`);

  // 1) Accounts
  for (const u of Object.keys(people)) await asUser(u);
  log(`${Object.keys(people).length} accounts ready`);

  // 1b) Reset: remove anything created while rehearsing, so live demo moments work again
  //     (forming HackBhasha teams, drafting this week's newsletter, today's goal, quizzes left to take).
  const del = async p => deleteDoc(doc(db, ...p.split('/'))).catch(() => {});
  let removed = 0;
  for (const t of content.teachers) {
    const me = await asUser(t.username);
    for (const d of (await getDocs(query(collection(db, 'bytes'), where('createdBy', '==', me)))).docs) {
      if (!d.id.startsWith('demo-')) (await del(`bytes/${d.id}`), removed++);
    }
    for (const ev of content.events.filter(e => e.organizer === t.username && !e.teams)) {
      for (const d of (await getDocs(collection(db, 'events', `demo-${ev.id}`, 'teams'))).docs) (await del(`events/demo-${ev.id}/teams/${d.id}`), removed++);
    }
  }
  await asUser('karthik_iyer');
  await del(`newsletters/${THIS_WEEK}`);
  for (const u of content.students.map(s => s.username)) {
    const me = await asUser(u);
    for (const sub of ['daily', 'reviews', 'studentQuizResults']) {
      for (const d of (await getDocs(collection(db, 'users', me, sub))).docs) {
        const keep = sub === 'studentQuizResults' ? d.id.startsWith('demo-') : sub === 'reviews' ? (REVIEWS[u] || []).some(([topic]) => byteId(content.bytes.find(b => b.topic === topic)) === d.id) : false;
        if (!keep) (await del(`users/${me}/${sub}/${d.id}`), removed++);
      }
    }
    for (const q of content.quizzes) {
      const subs = await getDocs(query(collection(db, `classSections/IS-B/quizzes/demo-${q.id}/submissions`), where('userId', '==', me)));
      for (const d of subs.docs) if (!d.id.startsWith('demo-')) (await del(`classSections/IS-B/quizzes/demo-${q.id}/submissions/${d.id}`), removed++);
    }
  }
  // Conversations: keep only the seeded ones (and only their seeded messages).
  const seededConvs = new Set((content.conversations || []).map(c => [people[c.a].uid, people[c.b].uid].sort().join('_')));
  for (const u of Object.keys(people)) {
    const me = await asUser(u);
    const mine = await getDocs(query(collection(db, 'conversations'), where('participants', 'array-contains', me)));
    for (const c of mine.docs) {
      const isDemoPair = c.data().participants.every(p => Object.values(people).some(x => x.uid === p));
      if (!isDemoPair) continue; // never touch chats involving non-demo (real) accounts
      const keep = seededConvs.has(c.id);
      for (const m of (await getDocs(collection(db, 'conversations', c.id, 'messages'))).docs) {
        if (!keep || !m.id.startsWith('demo-')) (await del(`conversations/${c.id}/messages/${m.id}`), removed++);
      }
      if (!keep) (await del(`conversations/${c.id}`), removed++);
    }
  }
  // Subtitles translated on demand while rehearsing are removed so they regenerate in the current style.
  await asUser(content.teachers[0].username);
  for (const l of lessons) {
    const keep = new Set(['English', 'Hindi', EXTRA_LANG[l.id]].filter(Boolean));
    for (const d of (await getDocs(collection(db, 'resources', `demo-${l.id}`, 'transcripts'))).docs) {
      if (!keep.has(d.id)) (await del(`resources/demo-${l.id}/transcripts/${d.id}`), removed++);
    }
  }
  log(`reset: removed ${removed} rehearsal leftovers`);

  // 2) Videos + transcripts (needs Cloudinary + Gemini)
  const lessonData = {};
  for (const l of lessons) {
    const url = await uploadVideo(l.id);
    const en = JSON.parse(fs.readFileSync(path.join(VIDEO_DIR, `${l.id}.en.json`), 'utf8'));
    const transcripts = { English: en };
    for (const lang of ['Hindi', EXTRA_LANG[l.id]].filter(Boolean)) {
      try {
        transcripts[lang] = await translateSegments(l.id, en, lang);
      } catch (e) {
        console.warn(`  ! ${l.id} ${lang} translation skipped: ${e.message}`);
      }
    }
    lessonData[l.id] = { url, transcripts };
  }
  log(`${lessons.length} lesson videos on Cloudinary with transcripts`);

  // 3) Teacher-owned content
  for (const t of content.teachers) {
    await asUser(t.username);
    const myCourses = content.courses.filter(c => c.teacher === t.username);
    for (const c of myCourses) {
      await put(`courses/${courseId(c.code)}`, {
        code: c.code, title: c.title, subject: c.subject, description: c.description, schedule: c.schedule,
        teacherId: uid(t.username), teacherName: t.name, studentIds: c.students.map(uid),
        joinCode: c.joinCode, createdAt: ts(addDays(today0, -110)), demo: true,
      });
      // Lessons
      const myLessons = lessons.filter(l => l.course === c.code);
      for (const [i, l] of myLessons.entries()) {
        const d = lessonData[l.id];
        const rid = `demo-${l.id}`;
        await put(`resources/${rid}`, {
          title: l.title, description: l.description, transcript: d.transcripts.English.map(s => s.text).join(' '),
          subject: l.subject, language: 'English', type: 'Video', fileUrl: d.url, uploaderId: uid(t.username),
          courseId: courseId(c.code), createdAt: ts(addDays(today0, -40 + i * 12 + myCourses.indexOf(c) * 3)), demo: true,
        });
        for (const [lang, segments] of Object.entries(d.transcripts)) {
          await put(`resources/${rid}/transcripts/${lang}`, { language: lang, segments, createdAt: ts(addDays(today0, -20)) });
        }
        for (const lang of VOICE_TRACKS[l.id] || []) {
          try {
            const v = await voiceTrack(l.id, d.transcripts.English, lang);
            await put(`resources/${rid}/voices/${lang}`, { language: lang, url: v.url, duration: v.duration, createdAt: ts(addDays(today0, -5)) });
          } catch (e) {
            console.warn(`  ! natural ${lang} voice for ${l.id} skipped: ${e.message}`);
          }
        }
      }
      // Quizzes
      for (const q of content.quizzes.filter(q => q.course === c.code)) {
        const qid = `demo-${q.id}`;
        await put(`classSections/IS-B/quizzes/${qid}`, {
          name: q.name, description: q.description, subject: q.subject, questionCount: q.questions.length,
          courseId: courseId(c.code), createdAt: ts(addDays(today0, -100)), demo: true,
        });
        for (const [qi, question] of q.questions.entries()) {
          const qRef = `classSections/IS-B/quizzes/${qid}/questions/q${qi + 1}`;
          await put(qRef, { text: question.text, correctAnswerId: `a${question.correct}`, createdAt: ts(new Date(addDays(today0, -100).getTime() + qi * 60_000)) });
          for (const [ai, ans] of question.answers.entries()) {
            await put(`${qRef}/answers/a${ai}`, { text: ans, isCorrect: ai === question.correct });
          }
        }
      }
    }
    // Bytes for this teacher's courses
    const myCodes = new Set(myCourses.map(c => c.code));
    for (const [i, b] of content.bytes.entries()) {
      const code = TOPIC_COURSE[b.topic];
      if (!myCodes.has(code)) continue;
      await put(`bytes/${byteId(b)}`, {
        type: 'cards', title: b.title, topic: b.topic, subject: b.subject, language: 'English', cards: b.cards, question: b.question,
        courseId: courseId(code), createdBy: uid(t.username), createdAt: ts(addDays(today0, -(i % 12) - 1)), demo: true,
      });
    }
    for (const cb of content.clipBytes) {
      const code = lessonCourse[cb.lesson];
      if (!myCodes.has(code)) continue;
      const segs = lessonData[cb.lesson].transcripts.English.slice(cb.fromSegment, cb.toSegment);
      await put(`bytes/demo-clip-${cb.lesson}`, {
        type: 'clip', title: cb.title, topic: cb.topic, subject: courseByCode[code].subject, language: 'English', question: cb.question,
        resourceId: `demo-${cb.lesson}`, videoUrl: lessonData[cb.lesson].url, start: parseClock(segs[0].start), end: parseClock(segs.at(-1).end),
        transcript: segs.map(s => s.text).join(' '), courseId: courseId(code), createdBy: uid(t.username), createdAt: ts(addDays(today0, -2)), demo: true,
      });
    }
    // Events organized by this teacher (+ suggested teams)
    for (const ev of content.events.filter(e => e.organizer === t.username)) {
      const start = addDays(today0, ev.startInDays);
      await put(`events/demo-${ev.id}`, {
        title: ev.title, description: ev.description, type: ev.type, startDate: dayKey(start), endDate: dayKey(addDays(start, ev.lengthDays)),
        deadline: dayKey(addDays(today0, ev.deadlineInDays)), venue: ev.venue, link: ev.link, teamSize: ev.teamSize,
        requiredSkills: ev.requiredSkills, tags: ev.tags, organizerId: uid(t.username), organizerName: t.name, status: ev.status,
        applicantCount: ev.applicants.length, resultsSummary: ev.resultsSummary || '', createdAt: ts(addDays(today0, Math.min(-3, ev.deadlineInDays - 14))), demo: true,
      });
      for (const [ti, team] of (ev.teams || []).entries()) {
        const skills = new Set(team.members.flatMap(m => people[m].skills.map(s => s.toLowerCase())));
        const covered = ev.requiredSkills.filter(s => skills.has(s.toLowerCase()));
        await put(`events/demo-${ev.id}/teams/team-${ti + 1}`, {
          memberIds: team.members.map(uid), memberNames: team.members.map(m => people[m].name), score: 0.9 - ti * 0.05,
          coverage: covered.length / ev.requiredSkills.length, coveredSkills: covered,
          missingSkills: ev.requiredSkills.filter(s => !covered.includes(s)), explanation: team.explanation,
          responses: Object.fromEntries(Object.entries(team.responses).map(([m, r]) => [uid(m), r])),
        });
      }
    }
  }
  log('courses, lessons, quizzes, Bytes and events written');

  // 4) Per-person data (each written while signed in as that person)
  const allQuizzes = content.quizzes;
  const postIds = content.posts.map((_, i) => `demo-post-${i + 1}`);
  const qaIds = content.qa.map((_, i) => `demo-qa-${i + 1}`);
  const usernames = Object.keys(people);

  for (const u of usernames) {
    const p = people[u];
    const me = await asUser(u);
    const r = rng(u);

    // Quiz history (students): 1-2 attempts per quiz across the last 5 months
    let quizXp = 0;
    if (p.role === 'student') {
      const level = 0.55 + r() * 0.4;
      const myQuizzes = allQuizzes.filter(q => courseByCode[q.course].students.includes(u) && !(SKIP_QUIZ[u] || []).includes(q.id));
      let n = 0;
      for (const [qi, q] of myQuizzes.entries()) {
        const attempts = r() < 0.4 ? 2 : 1;
        for (let a = 0; a < attempts; a++) {
          const total = q.questions.length;
          const score = Math.max(1, Math.min(total, Math.round(total * Math.min(1, level + a * 0.15 + (r() - 0.5) * 0.3))));
          const daysBack = Math.round(140 - ((qi * 2 + a) / Math.max(1, myQuizzes.length * 2)) * 135 - r() * 5);
          const when = new Date(addDays(today0, -Math.max(1, daysBack)).getTime() + (9 + Math.floor(r() * 11)) * 3600_000);
          const xpGained = score * 10;
          quizXp += xpGained;
          n++;
          const data = { userId: me, quizId: `demo-${q.id}`, score, totalQuestions: total, timeTaken: Math.round(90 + r() * 240), xpGained };
          await put(`users/${me}/studentQuizResults/demo-${q.id}-${a + 1}`, { ...data, submissionDateTime: ts(when), answers: {}, accuracy: ((score / total) * 100).toFixed(1) });
          await put(`classSections/IS-B/quizzes/demo-${q.id}/submissions/demo-${me}-${a + 1}`, { userId: me, userName: p.name, score, totalQuestions: total, submittedAt: ts(when), xpGained, timeTaken: data.timeTaken });
        }
      }
      // Spaced-review records (mastery map + due reviews)
      for (const [topic, attempts, correct, dueIn] of REVIEWS[u] || []) {
        const b = content.bytes.find(x => x.topic === topic);
        await put(`users/${me}/reviews/${byteId(b)}`, {
          byteId: byteId(b), subject: b.subject, topic: b.topic, stage: Math.min(2, correct), correctStreak: correct === attempts ? Math.min(1, correct) : 0,
          attempts, correct, dueAt: dayKey(addDays(today0, dueIn)), retired: false,
        });
      }
      // Today's activity for very active students (quests already in progress)
      if (['priya_subramanian', 'sneha_reddy', 'vikram_singh'].includes(u)) {
        await put(`users/${me}/daily/${TODAY}`, { counts: { byte: 4, review: 2, quiz: 1 }, xp: 70 });
      }
    }

    // Profile document
    const [targetXp, weekly] = XP[u] || [p.role === 'alumni' ? 900 : 0, 0];
    const squad = content.squads.find(s => s.members.includes(u));
    const profile = {
      id: me, name: p.name, username: u, email: `${u}${EMAIL_DOMAIN}`, userType: p.role, bio: p.bio,
      totalXp: Math.max(targetXp, quizXp), branch: p.branch || null, skills: p.skills || [], interests: p.interests || [],
      favourites: p.favourites || '', explanationStyle: p.style || 'real-world', learningLanguage: p.learningLanguage || 'English',
      goals: p.goals || '', showInterestsOnProfile: p.showInterests ?? true, profileCompletedAt: addDays(today0, -120).toISOString(),
      createdAt: addDays(today0, -130).toISOString(), demo: true,
    };
    if (p.role === 'student') {
      Object.assign(profile, {
        year: p.year, streak: p.streak, longestStreak: p.longestStreak,
        lastActiveDate: p.streak === 0 ? dayKey(addDays(today0, -4)) : ['priya_subramanian', 'sneha_reddy', 'vikram_singh'].includes(u) ? TODAY : YESTERDAY,
        streakFreezes: 1, freezeWeek: THIS_WEEK, weeklyXp: weekly, weekKey: THIS_WEEK, bestWeeklyXp: Math.max(weekly, Math.round(weekly * 1.3) + 40),
        squadId: squad ? `demo-${squad.id}` : null,
      });
    }
    await put(`users/${me}`, profile);

    // Squads they created
    for (const s of content.squads.filter(s => s.creator === u)) {
      await put(`squads/demo-${s.id}`, {
        name: s.name, code: s.code, memberIds: s.members.map(uid), weeklyGoal: s.weeklyGoal, createdBy: me,
        createdAt: ts(addDays(today0, -30)), progress: { [THIS_WEEK]: s.progress, [LAST_WEEK]: s.weeklyGoal + 4 }, demo: true,
      });
    }

    // Event applications
    for (const ev of content.events) {
      const app = ev.applicants.find(a => a[0] === u);
      if (!app) continue;
      await put(`events/demo-${ev.id}/applications/${me}`, {
        uid: me, name: p.name, skills: p.skills || [], year: p.year ?? null,
        availability: ['Weekday evenings', 'Weekends', 'Late nights'].filter(() => r() < 0.6),
        mode: app[1] === 'team' ? 'team' : app[1] === 'solo' ? 'solo' : 'match',
        teamName: app[2] || '', teammates: app[3] || '', note: '', createdAt: ts(addDays(today0, -2)),
        xpClaimed: (ev.xpClaimed || []).includes(u),
      });
    }

    // Mentor profile + office hours (alumni and seniors)
    const senior = content.seniorMentors[u];
    if (p.role === 'alumni' || senior) {
      const helped = { sanjana_kapoor: 14, rahul_menon: 9, aditi_verma: 6, karan_mehta: 4, vikram_singh: 5, priya_subramanian: 3, ishaan_patel: 7 }[u] || 0;
      await put(`mentors/${me}`, {
        uid: me, name: p.name, roleLabel: p.role === 'alumni' ? 'Alumni' : 'Senior', company: senior?.company ?? p.company,
        domain: senior?.domain ?? p.domain, bio: p.bio, openTo: senior?.openTo ?? p.openTo, skills: p.skills,
        studentsHelped: helped, active: true, updatedAt: ts(addDays(today0, -5)), demo: true,
      });
      for (const [i, [inDays, hh, mm, topic, bookedBy]] of (content.mentorSlots[u] || []).entries()) {
        const at = addDays(today0, inDays);
        at.setHours(hh, mm, 0, 0);
        await put(`mentors/${me}/slots/demo-slot-${i + 1}`, {
          startsAt: at.toISOString(), durationMin: 20, link: 'https://meet.google.com/demo-bhasha-stem', topic,
          bookedBy: bookedBy ? uid(bookedBy) : null, bookedByName: bookedBy ? people[bookedBy].name : null, createdAt: ts(addDays(today0, -3)),
        });
      }
    }

    // Ask a Senior: questions asked and answers written by this person
    for (const [qi, q] of content.qa.entries()) {
      if (q.by === u) {
        await put(`qa/${qaIds[qi]}`, {
          question: q.question, details: q.details, topic: q.topic, askedBy: me, askedByName: p.name,
          answerCount: q.answers.length, createdAt: ts(addDays(now, -q.daysAgo)), demo: true,
        });
      }
      for (const [ai, [author, body, upvotes]] of q.answers.entries()) {
        if (author !== u) continue;
        const voters = usernames.filter(x => x !== u && people[x].uid).slice(0, upvotes).map(uid);
        await put(`qa/${qaIds[qi]}/answers/demo-ans-${ai + 1}`, {
          body, authorId: me, authorName: p.name, authorRole: p.role === 'alumni' ? 'Alumni' : (p.year ?? 0) >= 3 ? 'Senior' : p.role === 'teacher' ? 'Teacher' : 'Student',
          upvotes, voters, createdAt: ts(addDays(now, -q.daysAgo + 0.2 + ai * 0.1)),
        });
      }
    }

    // Feed: posts by this person, and their likes/comments on others' posts
    for (const [pi, post] of content.posts.entries()) {
      if (post.by === u) {
        await put(`posts/${postIds[pi]}`, {
          userId: me, content: post.content, imageUrl: null, createdAt: ts(hoursAgo(post.hoursAgo)),
          likeCount: post.likes.length, commentCount: post.comments.length, demo: true,
        });
      }
      if (post.likes.includes(u)) await put(`posts/${postIds[pi]}/likes/${me}`, { userId: me });
      for (const [ci, [author, text]] of post.comments.entries()) {
        if (author === u) await put(`posts/${postIds[pi]}/comments/demo-c${ci + 1}`, { userId: me, content: text, createdAt: ts(hoursAgo(post.hoursAgo - 0.5 - ci * 0.3)) });
      }
    }

    // Follows (written by the follower, as in the app)
    for (const [a, b] of content.follows.filter(f => f[0] === u)) {
      await put(`users/${me}/following/${uid(b)}`, { userId: uid(b), followedAt: ts(addDays(today0, -20)), name: people[b].name });
      await put(`users/${uid(b)}/followers/${me}`, { userId: me, followedAt: ts(addDays(today0, -20)), name: p.name });
    }
    process.stdout.write('.');
  }
  console.log();
  log('profiles, quiz history, reviews, squads, applications, mentors, Q&A, posts and follows written');

  // 4b) Direct messages (each message written by its sender)
  for (const conv of content.conversations || []) {
    const cid = [uid(conv.a), uid(conv.b)].sort().join('_');
    const last = conv.messages[conv.messages.length - 1];
    await asUser(conv.a);
    await put(`conversations/${cid}`, {
      participants: [uid(conv.a), uid(conv.b)].sort(),
      names: { [uid(conv.a)]: people[conv.a].name, [uid(conv.b)]: people[conv.b].name },
      context: conv.context, createdAt: ts(hoursAgo(conv.messages[0][1] + 1)),
      lastMessage: last[2].slice(0, 140), lastMessageAt: ts(hoursAgo(last[1])), lastSenderId: uid(last[0]),
      lastReadAt: Object.fromEntries([conv.a, conv.b].map(u => [uid(u), ts(hoursAgo(conv.unreadFor === u ? conv.messages[conv.messages.length - 2][1] : last[1] - 0.01))])),
      demo: true,
    });
    for (const [i, [sender, hrs, text]] of conv.messages.entries()) {
      await asUser(sender);
      await put(`conversations/${cid}/messages/demo-m${i + 1}`, { senderId: uid(sender), text, createdAt: ts(hoursAgo(hrs)) });
    }
  }
  log('direct messages written');

  // 5) Last week's published newsletter (staff)
  await asUser('karthik_iyer');
  const lastMonday = addDays(today0, -7 - ((today0.getDay() + 6) % 7));
  await put(`newsletters/${LAST_WEEK}`, {
    weekKey: LAST_WEEK,
    weekLabel: `Week of ${lastMonday.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}`,
    status: 'published', createdBy: uid('karthik_iyer'), publishedAt: ts(addDays(today0, -3)), translations: {}, demo: true,
    content: {
      headline: 'HackBhasha is coming, and Priya hits a 34-day streak 🔥',
      intro: 'Another big week on campus! Registrations opened for our flagship hackathon, alumni opened new office hours, and the CHE101 and BIO110 crews shipped fresh Bytes.',
      sections: [
        { title: 'Coming up', body: '- HackBhasha 2027: 24-hour hackathon, apply by next week (no team needed, we match you by skills)\n- Alumni Talk: Cracking Product-Company Interviews with Sanjana Kapoor (Google)\n- Workshop: Build an IoT Weather Station with ESP32' },
        { title: 'From the community', body: '- Ishaan Patel got placed at a product startup and is now mentoring juniors\n- Rohan\'s line-following robot finally works 🤖\n- Kavya turned the cell into a company in her BIO110 notes' },
        { title: 'Ask a Senior highlights', body: 'Q: How do I get an ML internship in 2nd year?\nA (Rahul Menon, Flipkart): Build two end-to-end projects, write a short blog for each, and cold-email startups with the links.' },
        { title: 'Learn in a minute', body: '- Why you lurch in a braking bus (PHY101)\n- Give or share? Ionic vs covalent (CHE101)\n- DNA\'s zip code: A–T, G–C (BIO110)' },
        { title: 'Leaderboard', body: 'Top weekly XP: Priya Subramanian (300), Sneha Reddy (260), Ishaan Patel (240). Squad of the week: ML Mavericks smashed their goal!' },
        { title: 'Mentor shout-outs', body: 'Thank you Sanjana Kapoor (14 students helped), Rahul Menon (9) and Ishaan Patel (7) for your office hours ❤️' },
      ],
      closing: 'Keep your streaks alive and see you at HackBhasha! – Team BhashaSTEM',
    },
  });

  // 6) Pre-cache one "Explain it my way" for the main demo student (instant first click)
  const aarav = people.aarav_sharma;
  const newton = lessons.find(l => l.id === 'phy101-newton');
  const concept = `${newton.title}: ${newton.description}`;
  const akey = analogyKey(concept, aarav.interests[0], aarav.learningLanguage);
  try {
    if (!cache.analogies[akey]) {
      cache.analogies[akey] = await gemini(
        `You are a brilliant STEM teacher for Indian college students. Explain the concept through the student's interest.\nConcept: ${concept}\nStudent's interest: ${aarav.interests[0]}\nTheir favourites (use one if it fits): ${aarav.favourites}\nPreferred style: ${aarav.style}\nWrite everything in: ${aarav.learningLanguage}, using its native script (Devanagari for Hindi), NOT romanised Latin letters. Keep standard technical terms in English in brackets.\nRules: the interest must carry the logic (map each part of the concept); give 2-5 mapping rows; say honestly where the analogy breaks; restate the concept formally; end with one 4-option question testing the concept.`,
        {
          type: 'OBJECT',
          properties: {
            title: { type: 'STRING' }, analogy: { type: 'STRING' },
            mapping: { type: 'ARRAY', items: { type: 'OBJECT', properties: { concept: { type: 'STRING' }, analogy: { type: 'STRING' } }, required: ['concept', 'analogy'] } },
            whereItBreaks: { type: 'STRING' }, formalRecap: { type: 'STRING' },
            checkQuestion: { type: 'OBJECT', properties: { question: { type: 'STRING' }, options: { type: 'ARRAY', items: { type: 'STRING' } }, correctIndex: { type: 'INTEGER' }, explanation: { type: 'STRING' } }, required: ['question', 'options', 'correctIndex', 'explanation'] },
          },
          required: ['title', 'analogy', 'mapping', 'whereItBreaks', 'formalRecap', 'checkQuestion'],
        }
      );
      saveCache();
    }
    await asUser('aarav_sharma');
    await put(`analogies/${akey}`, { concept: concept.slice(0, 300), interest: aarav.interests[0], language: aarav.learningLanguage, content: cache.analogies[akey], up: 3, down: 0, flagged: false, createdAt: ts(addDays(today0, -1)) });
    log('pre-cached an analogy for the main demo student');
  } catch (e) {
    console.warn('  ! analogy pre-cache skipped:', e.message);
  }

  // 7) Credentials sheet
  const lines = ['# BhashaSTEM demo accounts', '', `Password for every account: \`${DEMO_PASSWORD}\``, '', 'Log in with the **username** (not the email).', ''];
  for (const [title, role] of [['Teachers', 'teacher'], ['Students', 'student'], ['Alumni', 'alumni']]) {
    lines.push(`## ${title}`, '', '| Username | Name | Details |', '| --- | --- | --- |');
    for (const [u, p] of Object.entries(people).filter(([, p]) => p.role === role)) {
      const detail =
        role === 'teacher' ? content.courses.filter(c => c.teacher === u).map(c => `${c.code} ${c.title}`).join(', ')
        : role === 'student' ? `Year ${p.year} ${p.branch}, ${p.learningLanguage}; courses: ${content.courses.filter(c => c.students.includes(u)).map(c => c.code).join(', ')}${p.year >= 3 ? ' (Senior mentor)' : ''}`
        : `${p.domain} at ${p.company}`;
      lines.push(`| \`${u}\` | ${p.name} | ${detail} |`);
    }
    lines.push('');
  }
  fs.writeFileSync(path.join(VIDEO_DIR, 'DEMO_ACCOUNTS.md'), lines.join('\n'));
  log(`credentials sheet: ${path.join(VIDEO_DIR, 'DEMO_ACCOUNTS.md')}`);
  log('done ✅');
  process.exit(0);
}

main().catch(e => {
  console.error('\nSEED FAILED:', e.message);
  process.exit(1);
});
