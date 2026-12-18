#!/usr/bin/env node
/**
 * Seeds a randomized cohort into Firebase Auth, Firestore, and Cloudinary:
 *   - 5 teachers (skills from TEACHER_SKILL_OPTIONS)
 *   - 30 students across years 1-4, branches, and Indian learning languages
 *   - 8 STEM courses with randomized student enrollments
 *   - 16 assignment quizzes (5 MCQs each) + randomized student submissions & scores
 *   - Small MP4 videos uploaded to Cloudinary and attached to every course with transcripts
 *
 * Uses deterministic/idempotent `b26-*` document IDs so it never overwrites
 * existing user-created courses or demo-* data, and can be re-run safely.
 *
 * Usage:
 *   node scripts/seed-30-5.mjs
 */
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const VIDEO_DIR = path.join(HERE, 'demo', 'out');
require('dotenv').config({ path: path.join(ROOT, '.env') });

const { initializeApp } = require('firebase/app');
const { getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword, updateProfile } = require('firebase/auth');
const {
  initializeFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  writeBatch,
  Timestamp,
} = require('firebase/firestore');

const PASSWORD = process.env.SEED_DEFAULT_PASSWORD || 'Demo@2026';
const EMAIL_DOMAIN = '@bhashastem.app';
const PREFIX = 'b26';
const CACHE_PATH = path.join(VIDEO_DIR, 'batch26-cache.json');
const DEMO_CACHE_PATH = path.join(VIDEO_DIR, 'seed-cache.json');

const cache = fs.existsSync(CACHE_PATH) ? JSON.parse(fs.readFileSync(CACHE_PATH, 'utf8')) : { uploads: {} };
const demoCache = fs.existsSync(DEMO_CACHE_PATH) ? JSON.parse(fs.readFileSync(DEMO_CACHE_PATH, 'utf8')) : { translations: {} };
const saveCache = () => fs.writeFileSync(CACHE_PATH, JSON.stringify(cache, null, 2));

// ---------- Firebase setup (long-polling avoids Node WebChannel drops) ----------
const cfgSrc = fs.readFileSync(path.join(ROOT, 'src/firebase/config.ts'), 'utf8');
const firebaseConfig = JSON.parse(cfgSrc.slice(cfgSrc.indexOf('{'), cfgSrc.lastIndexOf('}') + 1));
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = initializeFirestore(app, { experimentalForceLongPolling: true });

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function withRetry(fn, retries = 4) {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      const code = e?.code || '';
      const transient = /unavailable|network|deadline|aborted|internal/i.test(`${code} ${e?.message}`);
      if (!transient || i >= retries) throw e;
      await sleep(1200 * (i + 1));
    }
  }
}

// ---------- Seeded deterministic-random helpers ----------
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261218);
const pick = arr => arr[Math.floor(rand() * arr.length)];
const pickN = (arr, n) => {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, n);
};
const pad = n => String(n).padStart(2, '0');
const now = new Date();
const today0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const dayKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const ts = d => Timestamp.fromDate(d);
function weekKey(d) {
  const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  return `${date.getUTCFullYear()}-W${pad(Math.ceil(((date - yearStart) / 86_400_000 + 1) / 7))}`;
}
const THIS_WEEK = weekKey(today0);

// ---------- Catalogs matching src/lib/engagement/profile.ts ----------
const BRANCHES = [
  'Computer Science', 'Information Science', 'AI & ML', 'Electronics & Communication',
  'Electrical', 'Mechanical', 'Civil', 'Biotechnology', 'Chemical',
];
const LANGUAGES = ['Hindi', 'Tamil', 'Telugu', 'Kannada', 'Bengali', 'Marathi', 'Gujarati', 'Malayalam', 'English'];
const INTERESTS = ['Cricket', 'Football', 'Badminton', 'Chess', 'Gaming', 'Music', 'Reading', 'Space', 'Startups', 'Photography', 'Travel', 'Bollywood'];
const STUDENT_SKILLS = ['Frontend', 'Backend', 'Mobile Apps', 'UI/UX Design', 'Machine Learning', 'Data Analysis', 'Embedded/IoT', 'Robotics', 'Electronics', 'CAD/Mechanical', 'Competitive Coding', 'Mathematics'];
const STYLES = ['story', 'real-world', 'step-by-step'];
const FAVOURITES = ['Virat Kohli, 3 Idiots', 'AR Rahman, Interstellar', 'ISRO, F1', 'Chess.com, Valorant', 'Sachin Tendulkar, Marvel', 'Coldplay, Rocketry'];

// ---------- 5 Teachers ----------
const TEACHERS = [
  {
    username: 'b26_prof_arvind',
    name: 'Dr. Arvind Bhat',
    branch: 'Physics',
    bio: 'Professor of Applied Physics. Bridging classroom mechanics & electromagnetism with everyday engineering.',
    skills: ['Physics', 'Concept Visualization', 'Lab & Practical Instruction', 'Vernacular / Bilingual Teaching'],
    interests: ['Space', 'Reading', 'Chess'],
  },
  {
    username: 'b26_dr_kavita',
    name: 'Dr. Kavita Joshi',
    branch: 'Mathematics',
    bio: 'Associate Professor of Mathematics focused on calculus, differential equations, and visual linear algebra.',
    skills: ['Mathematics', 'Curriculum Design', 'Problem Solving & Olympiad Prep', 'Assessment & Rubric Design'],
    interests: ['Chess', 'Music', 'Reading'],
  },
  {
    username: 'b26_prof_rohit',
    name: 'Prof. Rohit Verma',
    branch: 'Chemistry',
    bio: 'Assistant Professor of Chemistry. Atomic models, reaction mechanisms, and green chemical processes.',
    skills: ['Chemistry', 'Lab & Practical Instruction', 'Project-Based Learning', 'Research Mentoring'],
    interests: ['Photography', 'Travel', 'Badminton'],
  },
  {
    username: 'b26_dr_sunita',
    name: 'Dr. Sunita Pillai',
    branch: 'Biotechnology',
    bio: 'Professor of Molecular Biology & Genetics. Helping students visualize cellular machinery clearly.',
    skills: ['Biology & Biotechnology', 'Research Mentoring', 'Vernacular / Bilingual Teaching', 'Concept Visualization'],
    interests: ['Reading', 'Travel', 'Music'],
  },
  {
    username: 'b26_prof_deepak',
    name: 'Prof. Deepak Gupta',
    branch: 'Physics & Computing',
    bio: 'Interdisciplinary STEM faculty teaching computational physics, circuits, and quantitative modeling.',
    skills: ['Physics', 'Python & Programming', 'Electronics & Embedded/IoT', 'AI & Machine Learning'],
    interests: ['Startups', 'Cricket', 'Space'],
  },
];

// ---------- 30 Students ----------
const STUDENT_NAMES = [
  'Aaditya Deshmukh', 'Anjali Nair', 'Bhavesh Chauhan', 'Charvi Kulkarni', 'Devansh Agarwal',
  'Ekta Bansal', 'Faizan Siddiqui', 'Gauri Iyer', 'Harshvardhan Tiwari', 'Ishita Chatterjee',
  'Jatin Malhotra', 'Keerthana Rajan', 'Lakshya Saxena', 'Manasi Joshi', 'Nikhilesh Reddy',
  'Ojaswi Pandey', 'Pranav Shetty', 'Quratul Ain', 'Raghavendra Prasad', 'Saanvi Kapoor',
  'Tarun Venkatesh', 'Urvi Parekh', 'Varun Sengupta', 'Wafa Naaz', 'Yashwant Gowda',
  'Zoya Merchant', 'Abhinav Mishra', 'Bhavana Krishnan', 'Chirag Bhatia', 'Divya Hegde',
];

const STUDENTS = STUDENT_NAMES.map((name, idx) => {
  const num = pad(idx + 1);
  const first = name.split(' ')[0].toLowerCase().replace(/[^a-z]/g, '');
  const year = (idx % 4) + 1;
  const branch = BRANCHES[idx % BRANCHES.length];
  const lang = LANGUAGES[idx % LANGUAGES.length];
  const streak = Math.floor(rand() * 18);
  return {
    username: `${PREFIX}_${first}_${num}`,
    name,
    year,
    branch,
    learningLanguage: lang,
    interests: pickN(INTERESTS, 3),
    skills: pickN(STUDENT_SKILLS, 3),
    style: pick(STYLES),
    favourites: pick(FAVOURITES),
    goals: `Master ${branch} core concepts in ${lang} and score 85%+ in term assessments`,
    bio: `Year ${year} ${branch} student exploring STEM concepts in ${lang}.`,
    streak,
    longestStreak: Math.max(streak, streak + Math.floor(rand() * 7)),
    // Assign varied ability tiers so teacher analytics show a natural distribution.
    ability: idx % 5 === 0 ? 0.9 : idx % 5 === 1 ? 0.78 : idx % 5 === 2 ? 0.65 : idx % 5 === 3 ? 0.52 : 0.42,
  };
});

// ---------- 8 Courses across 5 Teachers + Small Video Mappings ----------
const COURSES = [
  {
    code: 'PHY105',
    title: 'Classical Mechanics & Motion',
    subject: 'Physics',
    teacher: 'b26_prof_arvind',
    description: 'Kinematics, Newton’s laws, work-energy theorem, and conservation principles with video labs.',
    schedule: 'Mon, Wed 9:30 AM · LH-101',
    joinCode: 'B26P15',
    videos: ['phy101-newton', 'phy101-energy'],
  },
  {
    code: 'PHY210',
    title: 'Circuits & Electromagnetism',
    subject: 'Physics',
    teacher: 'b26_prof_arvind',
    description: 'DC/AC circuits, Ohm’s law, magnetic flux, and Faraday’s induction.',
    schedule: 'Tue, Thu 11:00 AM · LH-204',
    joinCode: 'B26P20',
    videos: ['phy201-ohm', 'phy201-induction'],
  },
  {
    code: 'MAT108',
    title: 'Differential Calculus & Limits',
    subject: 'Math',
    teacher: 'b26_dr_kavita',
    description: 'Continuity, limits, derivatives, and rates of change for engineering applications.',
    schedule: 'Mon, Fri 10:30 AM · LH-105',
    joinCode: 'B26M18',
    videos: ['mat101-limits', 'mat101-derivative'],
  },
  {
    code: 'MAT212',
    title: 'Applied Linear Algebra',
    subject: 'Math',
    teacher: 'b26_dr_kavita',
    description: 'Vector spaces, transformations, and eigenvalues for data science and graphics.',
    schedule: 'Wed, Fri 2:00 PM · LH-302',
    joinCode: 'B26M22',
    videos: ['mat205-vectors'],
  },
  {
    code: 'CHE105',
    title: 'Atomic Structure & Bonding',
    subject: 'Chemistry',
    teacher: 'b26_prof_rohit',
    description: 'Quantum orbitals, periodic trends, ionic/covalent bonding, and molecular geometry.',
    schedule: 'Tue, Thu 9:00 AM · Chem LH-1',
    joinCode: 'B26C15',
    videos: ['che101-atom', 'che101-bonding'],
  },
  {
    code: 'CHE204',
    title: 'Physical & Analytical Chemistry',
    subject: 'Chemistry',
    teacher: 'b26_prof_rohit',
    description: 'Thermodynamics, chemical equilibrium, and spectroscopic structure analysis.',
    schedule: 'Mon, Wed 3:30 PM · Chem Lab-2',
    joinCode: 'B26C24',
    videos: ['che101-bonding'],
  },
  {
    code: 'BIO115',
    title: 'Cell Biology & Genetics',
    subject: 'Biology',
    teacher: 'b26_dr_sunita',
    description: 'Eukaryotic organelles, DNA replication, transcription, and modern biotechnology.',
    schedule: 'Tue, Fri 1:30 PM · Bio LH-3',
    joinCode: 'B26B15',
    videos: ['bio110-cell', 'bio110-dna'],
  },
  {
    code: 'PHY302',
    title: 'Computational Physics & Energy',
    subject: 'Physics',
    teacher: 'b26_prof_deepak',
    description: 'Energy modeling, electromechanical systems, and numerical motion simulation.',
    schedule: 'Thu, Fri 4:00 PM · Innovation Studio',
    joinCode: 'B26P32',
    videos: ['phy101-energy', 'phy201-ohm'],
  },
];

// ---------- Video metadata (uses existing small ~550 KB MP4s in scripts/demo/out) ----------
const VIDEO_META = {
  'phy101-newton': { subject: 'Physics', title: 'Newton’s Three Laws of Motion', description: 'Inertia, F = ma and action-reaction pairs in everyday life.' },
  'phy101-energy': { subject: 'Physics', title: 'Work, Energy and Power', description: 'Work-energy theorem, kinetic/potential energy and conservation.' },
  'phy201-ohm': { subject: 'Physics', title: 'Ohm’s Law and Electric Circuits', description: 'Voltage, current, resistance and series/parallel networks.' },
  'phy201-induction': { subject: 'Physics', title: 'Electromagnetic Induction', description: 'Faraday’s law, Lenz’s law and electric generators.' },
  'mat101-derivative': { subject: 'Math', title: 'What Is a Derivative?', description: 'Instantaneous rate of change, tangent slope and power rule.' },
  'mat101-limits': { subject: 'Math', title: 'Limits and Continuity', description: 'Left/right limits, asymptotes and continuous functions.' },
  'mat205-vectors': { subject: 'Math', title: 'Vectors and Linear Transformations', description: 'Dot products, projections and linear maps.' },
  'che101-atom': { subject: 'Chemistry', title: 'Inside the Atom', description: 'Protons, neutrons, electrons, shells and isotopes.' },
  'che101-bonding': { subject: 'Chemistry', title: 'Ionic & Covalent Bonding', description: 'Electron transfer, sharing and molecular polarity.' },
  'bio110-cell': { subject: 'Biology', title: 'Tour of the Living Cell', description: 'Nucleus, mitochondria, ribosomes and cell membranes.' },
  'bio110-dna': { subject: 'Biology', title: 'DNA and Protein Synthesis', description: 'Base pairing, transcription and translation.' },
};

// ---------- Subject question banks (5 real MCQs per assignment quiz) ----------
const QUESTION_BANK = {
  Physics: [
    ['Which physical quantity directly resists a change in an object’s state of motion?', ['Inertia (mass)', 'Momentum rate', 'Power', 'Potential'], 0],
    ['If a net force of 20 N acts on a 4 kg block, what is its acceleration?', ['5 m/s²', '80 m/s²', '16 m/s²', '0.2 m/s²'], 0],
    ['Doubling the speed of a moving object increases its kinetic energy by a factor of:', ['4', '2', '8', '0.5'], 0],
    ['In a parallel electric circuit, what remains identical across every branch?', ['Voltage', 'Resistance', 'Total charge', 'Power loss'], 0],
    ['According to Lenz’s law, an induced current always flows to:', ['Oppose the flux change that created it', 'Amplify applied voltage', 'Eliminate wire resistance', 'Freeze electron drift'], 0],
    ['What is 1 Watt equivalent to in SI base units?', ['1 Joule per second', '1 Newton per meter', '1 Coulomb per second', '1 Volt per ohm'], 0],
    ['If a 12 V source drives a 3 Ω resistor, the resulting current is:', ['4 A', '36 A', '0.25 A', '9 A'], 0],
    ['Why do passengers lurch forward when a bus brakes suddenly?', ['Their bodies retain forward inertia', 'Gravity temporarily reverses', 'Air pressure pulls them forward', 'Friction pushes forward'], 0],
  ],
  Math: [
    ['Geometrically, the derivative f′(x₀) represents:', ['The slope of the tangent line at x₀', 'The total area under f(x)', 'The y-intercept of f(x)', 'The midpoint of the curve'], 0],
    ['Using the power rule, what is d/dx (x⁴)?', ['4x³', 'x³', '4x⁴', '3x⁴'], 0],
    ['A function f(x) is continuous at x = a only if:', ['lim(x→a) f(x) = f(a)', 'f(a) = 0', 'f′(a) > 0', 'f(x) is linear'], 0],
    ['If position s(t) = 3t² meters, what is instantaneous velocity at t = 2 s?', ['12 m/s', '6 m/s', '3 m/s', '24 m/s'], 0],
    ['Two non-zero vectors are orthogonal (perpendicular) when their dot product equals:', ['0', '1', '-1', 'Product of their lengths'], 0],
    ['What is the magnitude of vector (3, 4)?', ['5', '7', '12', '25'], 0],
    ['Which property defines a linear transformation T?', ['T(u + v) = T(u) + T(v) and T(cu) = cT(u)', 'T(x) = x² + 1', 'det(T) = 0 always', 'T maps everything to zero'], 0],
    ['If left-hand limit ≠ right-hand limit at x = c, then at x = c the limit:', ['Does not exist', 'Equals their average', 'Is always infinite', 'Equals f(c)'], 0],
  ],
  Chemistry: [
    ['Which subatomic particle defines the atomic number and identity of an element?', ['Proton', 'Neutron', 'Valence electron', 'Photon'], 0],
    ['Isotopes of the same element differ in their number of:', ['Neutrons', 'Protons', 'Electrons in neutral atoms', 'Valence shells'], 0],
    ['An ionic bond primarily forms via:', ['Electron transfer between metal and non-metal', 'Equal sharing between two identical non-metals', 'Magnetic attraction between neutrons', 'Proton sharing'], 0],
    ['A covalent bond is characterized by:', ['Sharing of electron pairs between atoms', 'Complete loss of protons', 'Formation of metallic lattices', 'Zero electronegativity'], 0],
    ['Why is a water (H₂O) molecule polar?', ['Unequal sharing & bent shape create net dipole', 'Hydrogen has higher mass than oxygen', 'It has no lone pairs', 'Its bonds are purely ionic'], 0],
    ['The maximum electrons held in the second shell (n = 2) is:', ['8', '2', '18', '32'], 0],
    ['During oxidation in a redox reaction, a species:', ['Loses electrons', 'Gains electrons', 'Loses protons', 'Gains neutrons'], 0],
    ['Which bond type generally produces high melting point crystalline salts?', ['Ionic bonding', 'Weak dispersion forces', 'Hydrogen gas bonding', 'Non-polar covalent'], 0],
  ],
  Biology: [
    ['Which organelle serves as the primary ATP (energy) powerhouse of eukaryotic cells?', ['Mitochondrion', 'Golgi apparatus', 'Lysosome', 'Peroxisome'], 0],
    ['Where does protein synthesis directly occur inside the cell?', ['Ribosome', 'Centriole', 'Vacuole', 'Nuclear pore'], 0],
    ['In DNA base pairing, Adenine (A) always pairs with:', ['Thymine (T)', 'Cytosine (C)', 'Guanine (G)', 'Uracil (U)'], 0],
    ['Which enzyme synthesizes mRNA from a DNA template during transcription?', ['RNA polymerase', 'DNA ligase', 'Amylase', 'Catalase'], 0],
    ['What describes the semi-permeable phospholipid bilayer surrounding a cell?', ['Cell membrane', 'Nucleolus', 'Spindle fiber', 'Ribosomal subunit'], 0],
    ['During translation, mRNA codons are decoded into a chain of:', ['Amino acids (polypeptide)', 'Fatty acids', 'Monosaccharides', 'Nucleotides'], 0],
    ['Which structure houses genomic DNA in eukaryotic cells?', ['Nucleus', 'Smooth ER', 'Lysosome', 'Cytoplasmic vesicle'], 0],
    ['DNA replication is described as semi-conservative because each new helix keeps:', ['One original strand and one new strand', 'Two original strands', 'Only RNA primers', 'Four broken fragments'], 0],
  ],
};

function buildQuestions(subject, quizIndex) {
  const bank = QUESTION_BANK[subject] || QUESTION_BANK.Physics;
  const shifted = bank.map((_, i) => bank[(i + quizIndex * 3) % bank.length]).slice(0, 5);
  return shifted.map(([text, opts, correctIdx], qi) => {
    // Rotate answer positions deterministically so correct answer isn't always A.
    const rot = (qi + quizIndex) % opts.length;
    const answers = opts.map((_, k) => opts[(k - rot + opts.length) % opts.length]);
    const correct = (correctIdx + rot) % opts.length;
    return { text, answers, correct };
  });
}

// ---------- Auth & Cloudinary helpers ----------
const uidMap = {}; // username -> uid
let signedInAs = null;

async function ensureUser(username, displayName) {
  if (signedInAs === username && uidMap[username]) return uidMap[username];
  const email = `${username.toLowerCase()}${EMAIL_DOMAIN}`;
  const cred = await withRetry(async () => {
    try {
      return await signInWithEmailAndPassword(auth, email, PASSWORD);
    } catch (e) {
      if (e.code === 'auth/invalid-credential' || e.code === 'auth/user-not-found') {
        return await createUserWithEmailAndPassword(auth, email, PASSWORD);
      }
      throw e;
    }
  });
  if (cred.user.displayName !== displayName) {
    await withRetry(() => updateProfile(cred.user, { displayName }));
  }
  uidMap[username] = cred.user.uid;
  signedInAs = username;
  return cred.user.uid;
}

/** Writes user profile respecting Firestore rules: totalXp=0 on create, <=300 per update. */
async function writeProfileWithXp(uid, baseProfile, targetTotalXp, targetWeeklyXp) {
  const ref = doc(db, 'users', uid);
  const existing = await withRetry(() => getDoc(ref));
  let curTotal = existing.exists() ? Number(existing.data().totalXp || 0) : 0;
  let curWeekly = existing.exists() && existing.data().weekKey === THIS_WEEK ? Number(existing.data().weeklyXp || 0) : 0;

  if (!existing.exists()) {
    await withRetry(() => setDoc(ref, { ...baseProfile, totalXp: 0, weeklyXp: 0 }));
  } else {
    const patch = { ...baseProfile };
    delete patch.userType; // userType is immutable per Firestore rules
    delete patch.totalXp;
    delete patch.weeklyXp;
    await withRetry(() => updateDoc(ref, patch));
  }

  while (curTotal < targetTotalXp || curWeekly < targetWeeklyXp) {
    const nextTotal = Math.min(targetTotalXp, curTotal + 250);
    const nextWeekly = Math.min(targetWeeklyXp, curWeekly + 250);
    await withRetry(() =>
      updateDoc(ref, {
        totalXp: nextTotal,
        weeklyXp: nextWeekly,
        weekKey: THIS_WEEK,
      })
    );
    curTotal = nextTotal;
    curWeekly = nextWeekly;
  }
}

async function uploadSmallVideo(videoId) {
  if (cache.uploads[videoId]) return cache.uploads[videoId];
  const cloud = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
  const preset = process.env.NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET;
  const filePath = path.join(VIDEO_DIR, `${videoId}.mp4`);
  if (!cloud || !preset) throw new Error('Cloudinary env vars missing in .env');
  if (!fs.existsSync(filePath)) throw new Error(`Missing local small video: ${filePath}`);

  const form = new FormData();
  form.append('file', new Blob([fs.readFileSync(filePath)], { type: 'video/mp4' }), `${videoId}.mp4`);
  form.append('upload_preset', preset);
  form.append('folder', `resources/${PREFIX}`);

  const res = await fetch(`https://api.cloudinary.com/v1_1/${cloud}/video/upload`, { method: 'POST', body: form });
  const j = await res.json();
  if (!res.ok) throw new Error(`Cloudinary upload failed for ${videoId}: ${j.error?.message ?? res.status}`);
  cache.uploads[videoId] = j.secure_url;
  saveCache();
  return j.secure_url;
}

const put = (docPath, data) => setDoc(doc(db, ...docPath.split('/')), data);

async function main() {
  console.log(`Seeding 5 teachers, 30 students, 8 courses, 16 assignment quizzes & small videos -> ${firebaseConfig.projectId}`);

  // 1) Create/sign in all 5 teachers & write their profiles first (so isStaff() passes in Firestore rules)
  for (const t of TEACHERS) {
    const uid = await ensureUser(t.username, t.name);
    await writeProfileWithXp(
      uid,
      {
        id: uid,
        name: t.name,
        username: t.username,
        email: `${t.username}${EMAIL_DOMAIN}`,
        userType: 'teacher',
        bio: t.bio,
        branch: t.branch,
        skills: t.skills,
        interests: t.interests,
        profileCompletedAt: addDays(today0, -90).toISOString(),
        createdAt: addDays(today0, -95).toISOString(),
        seedBatch: PREFIX,
      },
      0,
      0
    );
  }
  console.log(`• ${TEACHERS.length} teacher profiles ready`);

  // 2) Create/sign in all 30 students (writing base profiles first so UIDs exist before course enrollments)
  for (const s of STUDENTS) {
    const uid = await ensureUser(s.username, s.name);
    await writeProfileWithXp(
      uid,
      {
        id: uid,
        name: s.name,
        username: s.username,
        email: `${s.username}${EMAIL_DOMAIN}`,
        userType: 'student',
        bio: s.bio,
        year: s.year,
        branch: s.branch,
        learningLanguage: s.learningLanguage,
        interests: s.interests,
        skills: s.skills,
        favourites: s.favourites,
        explanationStyle: s.style,
        goals: s.goals,
        showInterestsOnProfile: true,
        streak: s.streak,
        longestStreak: s.longestStreak,
        lastActiveDate: s.streak > 0 ? dayKey(addDays(today0, rand() < 0.4 ? 0 : -1)) : dayKey(addDays(today0, -5)),
        streakFreezes: 1,
        freezeWeek: THIS_WEEK,
        profileCompletedAt: addDays(today0, -60).toISOString(),
        createdAt: addDays(today0, -65).toISOString(),
        seedBatch: PREFIX,
      },
      0,
      0
    );
  }
  console.log(`• ${STUDENTS.length} student profiles ready`);

  // 3) Build randomized student enrollments per course (each student gets 3-4 courses)
  const courseEnrollments = new Map(COURSES.map(c => [c.code, new Set()]));
  for (const s of STUDENTS) {
    const count = 3 + (rand() < 0.45 ? 1 : 0);
    for (const c of pickN(COURSES, count)) {
      courseEnrollments.get(c.code).add(s.username);
    }
  }

  // 4) Upload small videos once to Cloudinary
  const uniqueVideos = Array.from(new Set(COURSES.flatMap(c => c.videos)));
  const videoUrls = {};
  for (const vid of uniqueVideos) {
    videoUrls[vid] = await uploadSmallVideo(vid);
  }
  console.log(`• ${uniqueVideos.length} small MP4 videos ready on Cloudinary (${process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME})`);

const refOf = docPath => doc(db, ...docPath.split('/'));

  // 5) Teachers create courses, video resources (+ transcripts), and 2 assignment quizzes per course (batched)
  const createdQuizzes = []; // { quizId, courseCode, total }
  for (const c of COURSES) {
    const t = TEACHERS.find(x => x.username === c.teacher);
    const teacherUid = await ensureUser(t.username, t.name);
    const cid = `${PREFIX}-${c.code.toLowerCase()}`;
    const enrolledUsernames = Array.from(courseEnrollments.get(c.code));
    const batch = writeBatch(db);

    batch.set(refOf(`courses/${cid}`), {
      code: c.code,
      title: c.title,
      subject: c.subject,
      description: c.description,
      schedule: c.schedule,
      teacherId: teacherUid,
      teacherName: t.name,
      studentIds: enrolledUsernames.map(u => uidMap[u]),
      joinCode: c.joinCode,
      createdAt: ts(addDays(today0, -45)),
      seedBatch: PREFIX,
    });

    // Attach 1-2 small MP4 videos + transcripts to each course
    for (const [vi, vid] of c.videos.entries()) {
      const meta = VIDEO_META[vid];
      const rid = `${PREFIX}-${c.code.toLowerCase()}-${vid}`;
      const enPath = path.join(VIDEO_DIR, `${vid}.en.json`);
      const enSegments = fs.existsSync(enPath) ? JSON.parse(fs.readFileSync(enPath, 'utf8')) : [];
      batch.set(refOf(`resources/${rid}`), {
        title: meta.title,
        description: meta.description,
        transcript: enSegments.map(s => s.text).join(' '),
        subject: c.subject,
        language: 'English',
        type: 'Video',
        fileUrl: videoUrls[vid],
        uploaderId: teacherUid,
        courseId: cid,
        createdAt: ts(addDays(today0, -30 + vi * 5)),
        seedBatch: PREFIX,
      });
      if (enSegments.length) {
        batch.set(refOf(`resources/${rid}/transcripts/English`), {
          language: 'English',
          segments: enSegments,
          createdAt: ts(addDays(today0, -25)),
        });
      }
      const hiSegments = demoCache.translations?.[`${vid}:Hindi`];
      if (Array.isArray(hiSegments) && hiSegments.length) {
        batch.set(refOf(`resources/${rid}/transcripts/Hindi`), {
          language: 'Hindi',
          segments: hiSegments,
          createdAt: ts(addDays(today0, -24)),
        });
      }
    }

    // Create 2 assignment quizzes per course (16 total), 5 questions each
    for (const qi of [1, 2]) {
      const qid = `${PREFIX}-${c.code.toLowerCase()}-aq${qi}`;
      const quizName = `${c.code} Assignment Quiz ${qi}: ${qi === 1 ? 'Core Concepts' : 'Problem Solving'}`;
      const questions = buildQuestions(c.subject, qi);
      batch.set(refOf(`classSections/IS-B/quizzes/${qid}`), {
        name: quizName,
        description: `Course assignment quiz ${qi} for ${c.title} (${c.code}).`,
        subject: c.subject,
        questionCount: questions.length,
        courseId: cid,
        createdAt: ts(addDays(today0, -35 + qi * 10)),
        seedBatch: PREFIX,
      });
      for (const [k, q] of questions.entries()) {
        const qPath = `classSections/IS-B/quizzes/${qid}/questions/q${k + 1}`;
        batch.set(refOf(qPath), {
          text: q.text,
          correctAnswerId: `a${q.correct}`,
          createdAt: ts(new Date(addDays(today0, -35 + qi * 10).getTime() + k * 60_000)),
        });
        for (const [ai, ans] of q.answers.entries()) {
          batch.set(refOf(`${qPath}/answers/a${ai}`), { text: ans, isCorrect: ai === q.correct });
        }
      }
      createdQuizzes.push({ quizId: qid, courseCode: c.code, total: questions.length });
    }
    await withRetry(() => batch.commit());
  }
  console.log(`• ${COURSES.length} courses, ${createdQuizzes.length} assignment quizzes, and course videos seeded`);

  // 6) Students submit randomized quiz attempts + update XP/weeklyXp cleanly (batched per student)
  let totalSubmissions = 0;
  for (const s of STUDENTS) {
    const suid = await ensureUser(s.username, s.name);
    const existingResults = new Set(
      (await withRetry(() => getDocs(collection(db, 'users', suid, 'studentQuizResults')))).docs.map(d => d.id)
    );
    const myCourses = COURSES.filter(c => courseEnrollments.get(c.code).has(s.username));
    const myQuizzes = createdQuizzes.filter(q => myCourses.some(c => c.code === q.courseCode));
    const batch = writeBatch(db);
    let hasBatchOps = false;
    let quizXp = 0;

    for (const [idx, q] of myQuizzes.entries()) {
      // Leave ~20% unattempted for natural dashboard completion & "Not started" variety.
      if (rand() < 0.2) continue;
      const attempts = rand() < 0.3 ? 2 : 1;
      for (let a = 1; a <= attempts; a++) {
        const resId = `${q.quizId}-${a}`;
        const score = Math.max(1, Math.min(q.total, Math.round(q.total * Math.min(1, s.ability + (a - 1) * 0.14 + (rand() - 0.5) * 0.28))));
        const xpGained = score * 10;
        quizXp += xpGained;
        totalSubmissions++;
        if (existingResults.has(resId)) continue;

        const when = new Date(addDays(today0, -Math.max(1, 28 - idx * 3 - a)).getTime() + (9 + Math.floor(rand() * 11)) * 3600_000);
        const timeTaken = Math.round(80 + rand() * 210);
        batch.set(doc(db, 'users', suid, 'studentQuizResults', resId), {
          userId: suid,
          quizId: q.quizId,
          score,
          totalQuestions: q.total,
          timeTaken,
          xpGained,
          submissionDateTime: ts(when),
          answers: {},
          accuracy: ((score / q.total) * 100).toFixed(1),
        });
        batch.set(doc(db, 'classSections', 'IS-B', 'quizzes', q.quizId, 'submissions', `${PREFIX}-${suid}-${a}`), {
          userId: suid,
          userName: s.name,
          score,
          totalQuestions: q.total,
          submittedAt: ts(when),
          xpGained,
          timeTaken,
        });
        hasBatchOps = true;
      }
    }

    if (hasBatchOps) await withRetry(() => batch.commit());

    const totalXp = Math.max(120, quizXp + s.streak * 15);
    const weeklyXp = s.streak > 0 ? Math.min(totalXp, 40 + Math.floor(rand() * 210)) : 0;
    await writeProfileWithXp(
      suid,
      { id: suid, name: s.name, username: s.username, email: `${s.username}${EMAIL_DOMAIN}`, userType: 'student' },
      totalXp,
      weeklyXp
    );
    process.stdout.write('.');
  }
  console.log();
  console.log(`• ${totalSubmissions} randomized quiz submissions written`);

  // 7) Write credentials summary file for easy login testing
  const md = [
    '# Seeded Batch Accounts (5 Teachers & 30 Students)',
    '',
    `Password for all accounts: \`${PASSWORD}\` (log in using the **username**)`,
    '',
    '## Teachers (5)',
    '',
    '| Username | Name | Courses | Join Codes |',
    '| --- | --- | --- | --- |',
    ...TEACHERS.map(t => {
      const tc = COURSES.filter(c => c.teacher === t.username);
      return `| \`${t.username}\` | ${t.name} | ${tc.map(c => `${c.code} (${courseEnrollments.get(c.code).size} students)`).join(', ')} | ${tc.map(c => `\`${c.joinCode}\``).join(', ')} |`;
    }),
    '',
    '## Students (30)',
    '',
    '| Username | Name | Year & Branch | Language | Enrolled Courses |',
    '| --- | --- | --- | --- | --- |',
    ...STUDENTS.map(s => {
      const sc = COURSES.filter(c => courseEnrollments.get(c.code).has(s.username)).map(c => c.code);
      return `| \`${s.username}\` | ${s.name} | Year ${s.year} ${s.branch} | ${s.learningLanguage} | ${sc.join(', ')} |`;
    }),
    '',
  ];
  const outDoc = path.join(VIDEO_DIR, 'SEEDED_ACCOUNTS.md');
  fs.writeFileSync(outDoc, md.join('\n'));
  console.log(`• Credentials written to ${outDoc}`);
  process.exit(0);
}

main().catch(err => {
  console.error('SEED FAILED:', err);
  process.exit(1);
});
